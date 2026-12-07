import base64
import json
import logging
import re

import httpx

from app.core.config import settings
from app.services.emi_schedule import imei_check
from app.services.voice_extract import clip_address, extract_sale_fields

logger = logging.getLogger(__name__)

HOSTINGER_MODELS = (
    {"id": "claude-haiku-4.5", "label": "Claude Haiku 4.5"},
    {"id": "claude-sonnet-5", "label": "Claude Sonnet 5"},
    {"id": "claude-sonnet-4.6", "label": "Claude Sonnet 4.6"},
    {"id": "deepseek-v4.1-flash", "label": "DeepSeek V4.1 Flash"},
    {"id": "gpt-5.2", "label": "GPT-5.2"},
)
HOSTINGER_MODEL_IDS = {item["id"] for item in HOSTINGER_MODELS}

SYSTEM = """You fill a mobile-phone shop sale form from one sentence.
The sentence may be English, Hindi in Devanagari, or Hinglish.
Return only a JSON object with these keys:
name, mobile, address, brand, model, variant_color, imei1, imei2,
sale_price, down_payment, emi_count, payment_type, notes

Rules:
- Understand both languages. "को" and "to" introduce the customer. "बेचा" and "sold" mean a sale.
- Write the customer name in Latin letters. Transliterate Devanagari names (रोहित कुमार -> Rohit Kumar).
- mobile is exactly 10 Indian digits, no +91. Empty string if it was not spoken.
- imei1 and imei2 are 15 digits, or empty. Never invent one.
- Money is an integer in rupees. पचास हजार, pachaas hazaar, and fifty thousand are 50000. बीस हजार is 20000. एक लाख is 100000. पाँच हजार is 5000.
- down_payment is the advance, एडवांस, अग्रिम, token, or booking amount. Use 0 when there is no advance.
- emi_count is how many EMIs or किस्त were spoken. Use 0 when the sale is not on EMI.
- payment_type is cash, upi, card, or emi. Use emi when an EMI count or the word EMI/किस्त is present.
- brand and model are separate. Samsung A35 means brand Samsung and model A35. Use the English brand name.
- variant_color is the colour, in English, or empty.
- address is only the place, such as a city or area. Stop before the next fact: brand, model, colour, price, EMI, or mobile. "address is mumbai and brand is iphone" means address Mumbai, not the rest of the sentence.
- A messy sentence still has separate fields. "customer is Venu", "custome is Venu", "brand is iphone 17 pro", "black color", "given at 1 lakh", and "12 months emi" are name, brand, model, colour, price, and EMI count.
- "1 lach", "1 lac", and "1 lakh" are 100000. A remainder ("50 lakh remain") is not the sale price when a price was already spoken.
- notes only for a leftover detail, otherwise empty.
- Do not invent a name, mobile, IMEI, or price that was not said.
- The owner may speak in several short turns. This sentence may contain only the missing part. Leave every field empty if it was not said in THIS sentence. Do not repeat older guesses.
- Never copy imei1 into imei2. imei2 stays empty unless a second, different 15-digit IMEI was spoken.
- A 4-digit year such as 2015 is not the phone model.
- Fix an obvious colour mishearing, such as greem to Green.
"""

IMAGE_SYSTEM = """You read photos for a mobile-phone shop sale form.
A photo may be a phone box, an IMEI sticker, a bill, or a handwritten note, in English or Hindi.
Return only a JSON object with these keys:
name, mobile, address, brand, model, variant_color, imei1, imei2,
sale_price, down_payment, emi_count, payment_type, notes

Rules:
- Copy only what is visible. Leave a field empty when it is not in the photos.
- Write the customer name in Latin letters.
- mobile is exactly 10 Indian digits, or empty.
- Copy IMEI digits exactly as printed. If one digit is unreadable, leave that IMEI empty. Never invent a digit.
- imei2 stays empty unless a second, different 15-digit IMEI is printed.
- brand and model are separate. Use the English brand name. variant_color is the colour in English, or empty.
- Money is an integer in rupees. down_payment and emi_count are 0 when not shown.
- payment_type is cash, upi, card, or emi.
- The owner may also write a sentence with the photos. Use that sentence as well. It can add or correct a field that is not in the photos.
"""

COLOR_FIX = {
    "greem": "Green", "gren": "Green", "geen": "Green", "grren": "Green",
    "bleu": "Blue", "blu": "Blue", "blak": "Black", "wite": "White",
    "silvar": "Silver", "gld": "Gold",
}


def _digits(value: object) -> str:
    return re.sub(r"\D", "", str(value or ""))


def mobile_from(value: object) -> str:
    digits = _digits(value)
    if len(digits) >= 10 and digits[-10] in "6789":
        return digits[-10:]
    return ""


def imei_from(value: object) -> str:
    digits = _digits(value)
    return digits[:15] if len(digits) >= 15 else ""


def as_int(value: object) -> int | None:
    if isinstance(value, bool) or value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return int(value)
    digits = _digits(value)
    return int(digits) if digits else None


def _tidy_model(value: object) -> str:
    text = str(value or "").strip()
    if text.lower() in {"and", "is", "a", "the", "of", "i", "s"}:
        return ""
    return " ".join(part.capitalize() if part.isalpha() and part.islower() else part for part in text.split())


def normalize_ai(data: dict) -> dict:
    payment = str(data.get("payment_type") or "").strip().lower()
    emi_count = as_int(data.get("emi_count")) or 0
    if payment not in {"cash", "upi", "card", "emi"}:
        payment = "emi" if emi_count else "cash"
    if emi_count:
        payment = "emi"
    return {
        "name": str(data.get("name") or "").strip(),
        "mobile": mobile_from(data.get("mobile")),
        "address": clip_address(data.get("address") or ""),
        "brand": str(data.get("brand") or "").strip(),
        "model": _tidy_model(data.get("model")),
        "variant_color": COLOR_FIX.get(str(data.get("variant_color") or "").strip().lower(), str(data.get("variant_color") or "").strip()),
        "imei1": imei_from(data.get("imei1")),
        "imei2": "" if imei_from(data.get("imei2")) == imei_from(data.get("imei1")) else imei_from(data.get("imei2")),
        "sale_price": as_int(data.get("sale_price")),
        "down_payment": as_int(data.get("down_payment")) or 0,
        "emi_count": emi_count,
        "payment_type": payment,
        "notes": str(data.get("notes") or "").strip(),
    }


def _text_field(ai: dict, rules: dict, key: str) -> str:
    value = str(ai.get(key) or "").strip()
    return value or str(rules.get(key) or "")


def _number_field(ai: dict, rules: dict, key: str) -> int | None:
    value = ai.get(key)
    if isinstance(value, int) and value > 0:
        return value
    rule_value = rules.get(key)
    return int(rule_value) if isinstance(rule_value, int) else None


def merge_fields(rules: dict, ai: dict) -> dict:
    emi_count = _number_field(ai, rules, "emi_count") or 0
    payment = ai.get("payment_type") if ai.get("payment_type") in {"cash", "upi", "card", "emi"} else rules.get("payment_type")
    if emi_count:
        payment = "emi"
    filled = {
        "name": _text_field(ai, rules, "name"),
        "mobile": _text_field(ai, rules, "mobile"),
        "address": _text_field(ai, rules, "address"),
        "brand": _text_field(ai, rules, "brand"),
        "model": _text_field(ai, rules, "model"),
        "variant_color": _text_field(ai, rules, "variant_color"),
        "imei1": _text_field(ai, rules, "imei1"),
        "imei2": _text_field(ai, rules, "imei2"),
        "sale_price": _number_field(ai, rules, "sale_price"),
        "down_payment": _number_field(ai, rules, "down_payment") or 0,
        "emi_count": emi_count,
        "emi_frequency": rules.get("emi_frequency") if rules.get("emi_frequency") in {"monthly", "quarterly", "half_yearly", "yearly"} else "monthly",
        "payment_type": payment or "cash",
        "notes": _text_field(ai, rules, "notes"),
        "source": "ai",
    }
    if filled["payment_type"] != "emi":
        filled["down_payment"] = 0
        filled["emi_count"] = 0
        filled["emi_frequency"] = "monthly"
    warnings = []
    if not filled["name"]:
        warnings.append("Customer name was not found. Type it before saving.")
    if not filled["mobile"]:
        warnings.append("Mobile number was not found.")
    if not filled["brand"] or not filled["model"]:
        warnings.append("Phone model was not found.")
    if not filled["imei1"]:
        warnings.append("IMEI was not found.")
    if not filled["sale_price"]:
        warnings.append("Price was not found.")
    filled["warnings"] = warnings
    return filled


def _read_json(content: str) -> dict:
    text = content.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?", "", text).strip()
        text = re.sub(r"```$", "", text).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.S)
        if not match:
            raise
        parsed = json.loads(match.group(0))
    if not isinstance(parsed, dict):
        raise ValueError("AI response was not a form")
    return parsed


FOCUS_FIELDS = {"name", "mobile", "brand", "model", "imei1", "sale_price"}
FOCUS_LABELS = {
    "name": "customer name",
    "mobile": "10-digit mobile number",
    "brand": "phone brand",
    "model": "phone model",
    "imei1": "15-digit IMEI",
    "sale_price": "sale price in rupees",
}


def _user_prompt(text: str, language: str, current: dict | None = None, focus: str | None = None) -> str:
    language_name = "Hindi" if language == "hi" else "English"
    already = ""
    if current:
        kept = {key: value for key, value in current.items() if value not in ("", 0, None, False)}
        if kept:
            already = f"Already on the form, change only if this sentence corrects it:\n{json.dumps(kept, ensure_ascii=False)}\n"
    waiting = ""
    if focus in FOCUS_LABELS:
        waiting = (
            f"The form is waiting for the {FOCUS_LABELS[focus]}. "
            "If this sentence is only that answer, put it in that field. "
            "If it also mentions other fields, fill those as well.\n"
        )
    return f"Language: {language_name}\n{already}{waiting}New sentence:\n{text}"


def chosen_model(requested: str | None) -> str:
    if requested and requested in HOSTINGER_MODEL_IDS:
        return requested
    if settings.openai_model in HOSTINGER_MODEL_IDS:
        return settings.openai_model
    return "claude-haiku-4.5"


def _chat(messages: list[dict], timeout: float, model: str | None = None) -> str:
    if not settings.openai_api_key.strip():
        raise RuntimeError("AI needs the Hostinger key in backend/.env.")
    response = httpx.post(
        f"{settings.openai_base_url.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {settings.openai_api_key.strip()}"},
        json={
            "model": chosen_model(model),
            "temperature": 0,
            "max_tokens": 700,
            "messages": messages,
        },
        timeout=timeout,
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"]


def ask_openai(text: str, language: str, current: dict | None = None, focus: str | None = None, model: str | None = None) -> dict:
    content = _chat(
        [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": _user_prompt(text, language, current, focus)},
        ],
        timeout=25,
        model=model,
    )
    return normalize_ai(_read_json(content))


def _apply_spoken(fields: dict, prompt: str, focus: str | None) -> dict:
    spoken = apply_focus(prompt, extract_sale_fields(prompt), focus if focus in FOCUS_FIELDS else None)
    for key in ("name", "mobile", "address", "brand", "model", "variant_color", "imei1", "imei2", "notes"):
        if spoken.get(key):
            fields[key] = spoken[key]
    for key in ("sale_price", "down_payment", "emi_count"):
        if isinstance(spoken.get(key), int) and spoken[key] > 0:
            fields[key] = spoken[key]
    if spoken.get("emi_count"):
        fields["payment_type"] = "emi"
        fields["emi_count"] = spoken["emi_count"]
    elif spoken.get("payment_type") in {"cash", "upi", "card"} and re.search(r"cash|upi|card|नकद", prompt, flags=re.IGNORECASE):
        fields["payment_type"] = spoken["payment_type"]
    return fields


def fill_from_images(
    images: list[tuple[str, bytes]],
    language: str = "hi",
    current: dict | None = None,
    model: str | None = None,
    prompt: str = "",
    focus: str | None = None,
) -> dict:
    language_name = "Hindi" if language == "hi" else "English"
    already = ""
    if current:
        kept = {key: value for key, value in current.items() if value not in ("", 0, None, False)}
        if kept:
            already = f"Already on the form, change only if a photo or the sentence shows a correction:\n{json.dumps(kept, ensure_ascii=False)}\n"
    note = ""
    if prompt.strip():
        note += f"The owner also said:\n{prompt.strip()}\n"
    if focus in FOCUS_LABELS:
        note += f"The form is waiting for the {FOCUS_LABELS[focus]}. If the sentence is only that answer, put it in that field.\n"
    parts: list[dict] = [{"type": "text", "text": f"Language: {language_name}\n{already}{note}Read the photos and fill the sale form."}]
    for fmt, data in images:
        mime = "image/jpeg" if fmt == "jpeg" else f"image/{fmt}"
        encoded = base64.b64encode(data).decode("ascii")
        parts.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}})
    content = _chat(
        [
            {"role": "system", "content": IMAGE_SYSTEM},
            {"role": "user", "content": parts},
        ],
        timeout=45,
        model=model,
    )
    fields = with_imei_status(normalize_ai(_read_json(content)))
    if prompt.strip():
        fields = with_imei_status(_apply_spoken(fields, prompt, focus))
    fields["source"] = "image"
    fields["warnings"] = []
    return fields


def ask_model(text: str, language: str, current: dict | None = None, focus: str | None = None, model: str | None = None) -> dict | None:
    if settings.openai_api_key.strip():
        return ask_openai(text, language, current, focus, model)
    return None


def _filled(value: object) -> bool:
    return value not in ("", 0, None)


def _direct_answer(text: str, focus: str) -> str | int | None:
    raw = " ".join(text.strip().split())
    if not raw:
        return None
    if focus == "mobile":
        return mobile_from(raw) or None
    if focus == "imei1":
        return imei_from(raw) or None
    if focus == "sale_price":
        guessed = extract_sale_fields(raw).get("sale_price")
        if isinstance(guessed, int) and guessed > 0:
            return guessed
        digits = _digits(raw)
        return int(digits) if digits else None
    if focus == "name":
        if re.search(r"\d", raw):
            return None
        words = raw.split()
        if not words or len(words) > 5:
            return None
        if re.search(r"\b(sold|becha|bechi|बेचा|बेची)\b", raw, flags=re.IGNORECASE):
            return None
        return " ".join(part.capitalize() if part.isascii() else part for part in words)
    if focus in {"brand", "model"}:
        if len(raw) > 40 or re.search(r"\d{10,}", raw):
            return None
        if re.search(r"\b(ko|to|sold|becha|bechi|बेचा|को)\b", raw, flags=re.IGNORECASE):
            return None
        return raw
    return None


def apply_focus(text: str, fields: dict, focus: str | None) -> dict:
    """Put a short follow-up answer into the field the form is waiting for."""
    if focus not in FOCUS_FIELDS or _filled(fields.get(focus)):
        return fields
    value = _direct_answer(text, focus)
    if not _filled(value):
        return fields
    if focus in {"name", "brand", "model"}:
        others = [
            key for key in ("name", "mobile", "brand", "model", "imei1", "sale_price", "variant_color", "address")
            if key != focus and _filled(fields.get(key))
        ]
        if others:
            return fields
    fields[focus] = value
    warnings = []
    if not fields.get("name"):
        warnings.append("Customer name was not found. Type it before saving.")
    if not fields.get("mobile"):
        warnings.append("Mobile number was not found.")
    if not fields.get("brand") or not fields.get("model"):
        warnings.append("Phone model was not found.")
    if not fields.get("imei1"):
        warnings.append("IMEI was not found.")
    if not fields.get("sale_price"):
        warnings.append("Price was not found.")
    fields["warnings"] = warnings
    return fields


def with_imei_status(fields: dict) -> dict:
    if fields.get("imei2") and fields.get("imei2") == fields.get("imei1"):
        fields["imei2"] = ""
    fields["imei1_check"] = imei_check(str(fields.get("imei1") or ""))
    fields["imei2_check"] = imei_check(str(fields.get("imei2") or "")) if fields.get("imei2") else ""
    return fields


def fill_sale_fields(text: str, language: str = "hi", current: dict | None = None, focus: str | None = None, model: str | None = None) -> dict:
    waiting = focus if focus in FOCUS_FIELDS else None
    rules = extract_sale_fields(text)
    try:
        ai = ask_model(text, language, current, waiting, model)
    except Exception as exc:
        logger.warning("AI form fill failed: %s", exc)
        rules["source"] = "rules"
        rules["warnings"] = ["AI could not read this sentence. Check every blue field."] + rules["warnings"]
        return with_imei_status(apply_focus(text, rules, waiting))
    if ai is None:
        rules["source"] = "rules"
        rules["warnings"] = [
            "AI fill is off until the Hostinger key is saved in backend/.env. This is only a best guess."
        ] + rules["warnings"]
        return with_imei_status(apply_focus(text, rules, waiting))
    return with_imei_status(apply_focus(text, merge_fields(rules, ai), waiting))
