import csv
import io
import re

from openpyxl import load_workbook

from app.services.ai_extract import as_int, imei_from, mobile_from, normalize_ai
from app.services.emi_schedule import imei_is_valid, mobile_is_valid

HEADER_FIELDS = {
    "name": "name",
    "customer": "name",
    "customer name": "name",
    "naam": "name",
    "ग्राहक": "name",
    "mobile": "mobile",
    "phone": "mobile",
    "mobile number": "mobile",
    "phone number": "mobile",
    "मोबाइल": "mobile",
    "address": "address",
    "पता": "address",
    "brand": "brand",
    "company": "brand",
    "ब्रांड": "brand",
    "model": "model",
    "मॉडल": "model",
    "colour": "variant_color",
    "color": "variant_color",
    "रंग": "variant_color",
    "imei": "imei1",
    "imei1": "imei1",
    "imei 1": "imei1",
    "imei2": "imei2",
    "imei 2": "imei2",
    "price": "sale_price",
    "sale price": "sale_price",
    "amount": "sale_price",
    "कीमत": "sale_price",
    "rate": "sale_price",
    "down payment": "down_payment",
    "downpayment": "down_payment",
    "advance": "down_payment",
    "एडवांस": "down_payment",
    "emi": "emi_count",
    "emis": "emi_count",
    "emi count": "emi_count",
    "number of emis": "emi_count",
    "किस्त": "emi_count",
    "payment": "payment_type",
    "payment type": "payment_type",
    "notes": "notes",
    "note": "notes",
    "नोट": "notes",
}


def _header_field(label: object, used: set[str]) -> str | None:
    key = re.sub(r"\s+", " ", str(label or "").strip().lower())
    field = HEADER_FIELDS.get(key)
    if field is None and "imei" in key:
        field = "imei2" if "2" in key else "imei1"
    if field == "imei1" and "imei1" in used:
        field = "imei2"
    if field is None or field in used:
        return None
    used.add(field)
    return field


def _cell(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def rows_from_table(table: list[list[object]]) -> list[dict]:
    header_index = next((index for index, row in enumerate(table) if any(_cell(cell) for cell in row)), None)
    if header_index is None:
        raise ValueError("The file is empty.")
    used: set[str] = set()
    columns = [_header_field(cell, used) for cell in table[header_index]]
    if not any(columns):
        raise ValueError("Add a header row with columns such as Customer, Mobile, Brand, Model, IMEI, and Price.")
    parsed: list[dict] = []
    for raw in table[header_index + 1 :]:
        if not any(_cell(cell) for cell in raw):
            continue
        item = {field: _cell(raw[index]) for index, field in enumerate(columns) if field and index < len(raw)}
        fields = normalize_ai(
            {
                "name": item.get("name", ""),
                "mobile": mobile_from(item.get("mobile", "")) or item.get("mobile", ""),
                "address": item.get("address", ""),
                "brand": item.get("brand", ""),
                "model": item.get("model", ""),
                "variant_color": item.get("variant_color", ""),
                "imei1": imei_from(item.get("imei1", "")) or item.get("imei1", ""),
                "imei2": imei_from(item.get("imei2", "")) or item.get("imei2", ""),
                "sale_price": as_int(item.get("sale_price")),
                "down_payment": as_int(item.get("down_payment")) or 0,
                "emi_count": as_int(item.get("emi_count")) or 0,
                "payment_type": item.get("payment_type", ""),
                "notes": item.get("notes", ""),
            }
        )
        missing = []
        if len(fields["name"]) < 2:
            missing.append("name")
        if not mobile_is_valid(fields["mobile"]):
            missing.append("mobile")
        if not fields["brand"]:
            missing.append("brand")
        if not fields["model"]:
            missing.append("model")
        if not imei_is_valid(str(fields["imei1"])):
            missing.append("imei1")
        if not fields["sale_price"]:
            missing.append("sale_price")
        fields["missing"] = missing
        fields["ready"] = not missing
        parsed.append(fields)
        if len(parsed) >= 100:
            break
    if not parsed:
        raise ValueError("No sale rows were found under the header.")
    return parsed


def parse_csv(data: bytes) -> list[dict]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252")
    rows = [list(row) for row in csv.reader(io.StringIO(text))]
    return rows_from_table(rows)


def parse_xlsx(data: bytes) -> list[dict]:
    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        sheet = workbook.active
        table = [list(row) for row in sheet.iter_rows(max_row=120, values_only=True)]
    finally:
        workbook.close()
    return rows_from_table(table)


def image_format(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "webp"
    return None
