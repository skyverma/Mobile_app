import re

NUMBER_WORDS = {
    "ek": 1, "do": 2, "doo": 2, "teen": 3, "tin": 3, "char": 4, "chaar": 4,
    "paanch": 5, "panch": 5, "paach": 5, "chhe": 6, "che": 6, "chhah": 6,
    "saat": 7, "sat": 7, "aath": 8, "ath": 8, "nau": 9,
    "das": 10, "gyarah": 11, "gyara": 11, "barah": 12, "bara": 12,
    "terah": 13, "tera": 13, "chaudah": 14, "chauda": 14,
    "pandrah": 15, "pandra": 15, "solah": 16, "sola": 16,
    "satrah": 17, "satra": 17, "atharah": 18, "athara": 18,
    "unnis": 19, "unnees": 19, "bees": 20, "bis": 20,
    "pachees": 25, "pachis": 25, "pachchees": 25, "tees": 30, "tis": 30,
    "chalis": 40, "pachaas": 50, "pachas": 50, "pachhas": 50,
    "saath": 60, "sath": 60, "sattar": 70, "assi": 80, "nabbe": 90,
    "sau": 100, "hazaar": 1000, "hazar": 1000, "hajaar": 1000, "hajar": 1000,
    "lakh": 100000, "lac": 100000,
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "twenty": 20, "thirty": 30, "forty": 40,
    "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
    "hundred": 100, "thousand": 1000,
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6,
    "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "बीस": 20, "तीस": 30, "चालीस": 40,
    "पच्चीस": 25, "पचास": 50, "साठ": 60, "सत्तर": 70, "अस्सी": 80, "नब्बे": 90,
    "सौ": 100, "हजार": 1000, "हज़ार": 1000, "लाख": 100000,
}

BRAND_ALIASES = {
    "samsung": "Samsung", "सैमसंग": "Samsung", "सैमसंग": "Samsung",
    "apple": "Apple", "ऐपल": "Apple", "iphone": "iPhone", "आईफोन": "iPhone",
    "xiaomi": "Xiaomi", "शाओमी": "Xiaomi", "redmi": "Redmi", "रेडमी": "Redmi",
    "vivo": "Vivo", "विवो": "Vivo", "oppo": "Oppo", "ओप्पो": "Oppo",
    "realme": "Realme", "रियलमी": "Realme", "oneplus": "OnePlus", "वनप्लस": "OnePlus",
    "nokia": "Nokia", "नोकिया": "Nokia", "motorola": "Motorola", "मोटोरोला": "Motorola",
    "google": "Google", "pixel": "Pixel", "nothing": "Nothing", "iqoo": "iQOO",
    "poco": "Poco", "पोको": "Poco", "infinix": "Infinix", "tecno": "Tecno",
    "lava": "Lava", "micromax": "Micromax",
}
COLOR_ALIASES = {
    "black": "Black", "काला": "Black", "white": "White", "सफेद": "White",
    "blue": "Blue", "नीला": "Blue", "green": "Green", "हरा": "Green",
    "gold": "Gold", "गोल्ड": "Gold", "silver": "Silver", "सिल्वर": "Silver",
    "purple": "Purple", "grey": "Grey", "gray": "Gray", "ग्रे": "Gray",
    "red": "Red", "लाल": "Red", "pink": "Pink", "yellow": "Yellow",
    "midnight": "Midnight", "graphite": "Graphite", "cream": "Cream", "violet": "Violet",
}
STOP_WORDS = {
    "becha", "bicha", "bech", "bechi", "sold", "sell", "ko", "को", "mein", "me",
    "ka", "ki", "ke", "का", "की", "के", "imei", "emi", "advance", "down", "payment",
    "mobile", "मोबाइल", "number", "phone", "address", "pata", "पता", "customer",
    "to", "for", "price", "कीमत", "रुपये", "रुपए", "बेचा", "बेची", "बेच",
    "एडवांस", "अग्रिम", "a", "an", "the",
}
EMI_MARKERS = {"emi", "emis", "kisht", "kist", "installment", "installments", "ईएमआई", "इएमआई", "किस्त", "किश्त"}
DOWN_MARKERS = {"advance", "down", "token", "booking", "deposit", "एडवांस", "अग्रिम", "ऐडवांस"}
NAME_STOPS = {"for", "at", "imei", "price", "mobile", "phone", "with", "and", "emi", "address", "pata", "कीमत", "मोबाइल"}


def _consume_number(tokens: list[str], index: int) -> tuple[int, int]:
    total = 0
    current = 0
    closed_group = False
    while index < len(tokens):
        token = tokens[index]
        is_digit = token.isdigit()
        if (not is_digit and token not in NUMBER_WORDS) or (is_digit and closed_group and current == 0):
            break
        value = int(token) if is_digit else NUMBER_WORDS[token]
        if value >= 100:
            current = (current or 1) * value
            if value >= 1000:
                total += current
                current = 0
                closed_group = True
        else:
            current += value
        index += 1
    return total + current, index


def extract_sale_fields(text: str) -> dict:
    raw = text.strip()
    raw = re.sub(r"\d{1,3}(?:,\d{2,3})+", lambda match: match.group(0).replace(",", ""), raw)
    cleaned = re.sub(r"[^\w\u0900-\u097F\s]", " ", raw)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    imeis = re.findall(r"(?<!\d)(\d{15})(?!\d)", cleaned)
    mobiles = [item for item in re.findall(r"(?<!\d)([6-9]\d{9})(?!\d)", cleaned) if item not in imeis]
    working = cleaned
    for token in imeis + mobiles:
        working = working.replace(token, " ")
    original_tokens = [part for part in working.split() if part]
    tokens = [part.lower() for part in original_tokens]

    amounts: list[tuple[int, int, int]] = []
    index = 0
    while index < len(tokens):
        if tokens[index].isdigit() or tokens[index] in NUMBER_WORDS:
            value, end = _consume_number(tokens, index)
            amounts.append((value, index, end))
            index = end
        else:
            index += 1

    emi_count = None
    down_payment = None
    money: list[int] = []
    for value, start, end in amounts:
        after_word = tokens[end] if end < len(tokens) else ""
        before_word = tokens[start - 1] if start else ""
        marker_introduces_amount = False
        if after_word in DOWN_MARKERS and end + 1 < len(tokens):
            nxt = tokens[end + 1]
            after_next = tokens[end + 2] if end + 2 < len(tokens) else ""
            marker_introduces_amount = (nxt.isdigit() or nxt in NUMBER_WORDS) and after_next not in EMI_MARKERS
        if value <= 60 and after_word in EMI_MARKERS:
            emi_count = value
        elif (after_word in DOWN_MARKERS or before_word in DOWN_MARKERS) and not marker_introduces_amount:
            down_payment = value
        elif value >= 100:
            money.append(value)

    sale_price = max(money) if money else None
    if down_payment is None and sale_price is not None and len(money) >= 2:
        smaller = [item for item in money if item != sale_price]
        if smaller and emi_count:
            down_payment = min(smaller)

    name = ""
    name_match = re.search(r"^(.+?)\s+(?:ko\b|को)", raw, flags=re.IGNORECASE)
    if name_match:
        name = name_match.group(1).strip(" ,.")
    else:
        named = re.search(r"(?:customer|name|ग्राहक)\s+([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F ]{1,40})", raw, flags=re.IGNORECASE)
        if not named:
            named = re.search(r"\bto\s+([A-Za-z][A-Za-z]+(?:\s+[A-Za-z]+){0,3})", raw, flags=re.IGNORECASE)
        if named:
            kept = []
            for word in named.group(1).replace(",", " ").split():
                if word.lower() in NAME_STOPS:
                    break
                kept.append(word)
            name = " ".join(kept[:4])
    name = " ".join(part.capitalize() if part.isascii() else part for part in name.split())

    brand = ""
    model = ""
    color = ""
    for position, token in enumerate(tokens):
        if token in BRAND_ALIASES:
            brand = BRAND_ALIASES[token]
            model_parts = []
            for follow in original_tokens[position + 1:position + 4]:
                lowered = follow.lower()
                if lowered in STOP_WORDS or lowered in NUMBER_WORDS or follow.isdigit():
                    break
                if lowered in COLOR_ALIASES:
                    color = COLOR_ALIASES[lowered]
                    continue
                model_parts.append(follow)
            model = " ".join(model_parts)
            break
    if not color:
        for token in original_tokens:
            if token.lower() in COLOR_ALIASES:
                color = COLOR_ALIASES[token.lower()]
                break

    address = ""
    address_match = re.search(r"(?:address|pata|पता)\s+(.+)$", raw, flags=re.IGNORECASE)
    if address_match:
        address = address_match.group(1).strip(" ,.")

    if emi_count:
        payment_type = "emi"
    elif "upi" in tokens:
        payment_type = "upi"
    elif "card" in tokens:
        payment_type = "card"
    else:
        payment_type = "cash"

    warnings = []
    if not name:
        warnings.append("Customer name was not found. Type it before saving.")
    if not mobiles:
        warnings.append("Mobile number was not found.")
    if not brand or not model:
        warnings.append("Phone model was not found.")
    if not imeis:
        warnings.append("IMEI was not found.")
    if sale_price is None:
        warnings.append("Price was not found.")

    return {
        "name": name,
        "mobile": mobiles[0] if mobiles else "",
        "address": address,
        "brand": brand,
        "model": model,
        "variant_color": color,
        "imei1": imeis[0] if imeis else "",
        "imei2": imeis[1] if len(imeis) > 1 else "",
        "sale_price": sale_price,
        "down_payment": down_payment if payment_type == "emi" else 0,
        "emi_count": emi_count if payment_type == "emi" else 0,
        "payment_type": payment_type,
        "warnings": warnings,
    }
