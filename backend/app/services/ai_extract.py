import json
import logging
import re

import httpx

from app.core.config import settings
from app.services.emi_schedule import imei_check
from app.services.voice_extract import extract_sale_fields

logger = logging.getLogger(__name__)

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
- address only if spoken, otherwise empty.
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
        "address": str(data.get("address") or "").strip(),
        "brand": str(data.get("brand") or "").strip(),
        "model": str(data.get("model") or "").strip(),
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
        "payment_type": payment or "cash",
        "notes": _text_field(ai, rules, "notes"),
        "source": "ai",
    }
    if filled["payment_type"] != "emi":
        filled["down_payment"] = 0
        filled["emi_count"] = 0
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


def _user_prompt(text: str, language: str, current: dict | None = None) -> str:
    language_name = "Hindi" if language == "hi" else "English"
    already = ""
    if current:
        kept = {key: value for key, value in current.items() if value not in ("", 0, None, False)}
        if kept:
            already = f"Already on the form, change only if this sentence corrects it:\n{json.dumps(kept, ensure_ascii=False)}\n"
    return f"Language: {language_name}\n{already}New sentence:\n{text}"


def ask_bedrock(text: str, language: str, current: dict | None = None) -> dict:
    client = _bedrock_client()
    response = client.converse(
        modelId=settings.aws_bedrock_model_id,
        system=[{"text": SYSTEM}],
        messages=[{"role": "user", "content": [{"text": _user_prompt(text, language, current)}]}],
        inferenceConfig={"maxTokens": 700, "temperature": 0},
    )
    content = response["output"]["message"]["content"][0]["text"]
    return normalize_ai(_read_json(content))


def ask_openai(text: str, language: str, current: dict | None = None) -> dict:
    response = httpx.post(
        f"{settings.openai_base_url.rstrip('/')}/chat/completions",
        headers={"Authorization": f"Bearer {settings.openai_api_key.strip()}"},
        json={
            "model": settings.openai_model,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": _user_prompt(text, language, current)},
            ],
        },
        timeout=25,
    )
    response.raise_for_status()
    content = response.json()["choices"][0]["message"]["content"]
    return normalize_ai(_read_json(content))


def _bedrock_client():
    import boto3

    if not settings.aws_bedrock_access_key_id.strip() or not settings.aws_bedrock_secret_access_key.strip():
        raise RuntimeError("Photo reading needs the Bedrock keys.")
    client_args = {
        "region_name": settings.aws_bedrock_region or "ap-south-1",
        "aws_access_key_id": settings.aws_bedrock_access_key_id.strip(),
        "aws_secret_access_key": settings.aws_bedrock_secret_access_key.strip(),
    }
    if settings.aws_bedrock_session_token.strip():
        client_args["aws_session_token"] = settings.aws_bedrock_session_token.strip()
    return boto3.client("bedrock-runtime", **client_args)


def fill_from_images(images: list[tuple[str, bytes]], language: str = "hi", current: dict | None = None) -> dict:
    language_name = "Hindi" if language == "hi" else "English"
    already = ""
    if current:
        kept = {key: value for key, value in current.items() if value not in ("", 0, None, False)}
        if kept:
            already = f"Already on the form, change only if a photo shows a correction:\n{json.dumps(kept, ensure_ascii=False)}\n"
    blocks: list[dict] = [{"image": {"format": fmt, "source": {"bytes": data}}} for fmt, data in images]
    blocks.append({"text": f"Language: {language_name}\n{already}Read the photos and fill the sale form."})
    client = _bedrock_client()
    response = client.converse(
        modelId=settings.aws_bedrock_model_id,
        system=[{"text": IMAGE_SYSTEM}],
        messages=[{"role": "user", "content": blocks}],
        inferenceConfig={"maxTokens": 700, "temperature": 0},
    )
    content = response["output"]["message"]["content"][0]["text"]
    fields = with_imei_status(normalize_ai(_read_json(content)))
    fields["source"] = "image"
    fields["warnings"] = []
    return fields


def ask_model(text: str, language: str, current: dict | None = None) -> dict | None:
    if settings.aws_bedrock_access_key_id.strip() and settings.aws_bedrock_secret_access_key.strip():
        return ask_bedrock(text, language, current)
    if settings.openai_api_key.strip():
        return ask_openai(text, language, current)
    return None


def with_imei_status(fields: dict) -> dict:
    if fields.get("imei2") and fields.get("imei2") == fields.get("imei1"):
        fields["imei2"] = ""
    fields["imei1_check"] = imei_check(str(fields.get("imei1") or ""))
    fields["imei2_check"] = imei_check(str(fields.get("imei2") or "")) if fields.get("imei2") else ""
    return fields


def fill_sale_fields(text: str, language: str = "hi", current: dict | None = None) -> dict:
    rules = extract_sale_fields(text)
    try:
        ai = ask_model(text, language, current)
    except Exception as exc:
        logger.warning("AI form fill failed: %s", exc)
        rules["source"] = "rules"
        rules["warnings"] = ["AI could not read this sentence. Check every blue field."] + rules["warnings"]
        return with_imei_status(rules)
    if ai is None:
        rules["source"] = "rules"
        rules["warnings"] = [
            "AI fill is off until the Bedrock keys are saved in backend/.env. This is only a best guess."
        ] + rules["warnings"]
        return with_imei_status(rules)
    return with_imei_status(merge_fields(rules, ai))
