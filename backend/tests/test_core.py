import os
from pathlib import Path

os.environ["DATABASE_URL"] = "sqlite:///./test_dezora.db"
os.environ["SECRET_KEY"] = "test-secret"
os.environ["OWNER_USERNAME"] = "owner"
os.environ["OWNER_PASSWORD"] = "dezora123"

db_path = Path("test_dezora.db")
if db_path.exists():
    db_path.unlink()

from fastapi.testclient import TestClient

from app.main import app
from app.services.emi_schedule import emi_plan, imei_is_valid, schedule_rows
from app.services.ai_extract import apply_focus, fill_sale_fields, merge_fields, normalize_ai
from app.services.sheet_import import image_format, parse_csv, parse_xlsx
from app.services.voice_extract import extract_sale_fields


def test_voice_extracts_hinglish_sale():
    parsed = extract_sale_fields(
        "Rohit Kumar ko Samsung A35 becha, IMEI 356938035643809, pachaas hazaar, 5000 advance, 9 EMI"
    )
    assert parsed["name"] == "Rohit Kumar"
    assert parsed["brand"] == "Samsung"
    assert parsed["model"] == "A35"
    assert parsed["imei1"] == "356938035643809"
    assert parsed["sale_price"] == 50000
    assert parsed["down_payment"] == 5000
    assert parsed["emi_count"] == 9
    assert parsed["payment_type"] == "emi"
    assert imei_is_valid(parsed["imei1"])


def test_english_and_hindi_sentences():
    english = extract_sale_fields(
        "Sold Samsung A35 to Rohit Kumar, IMEI 356938035643809, mobile 9876543210, price fifty thousand, advance 5000, 9 EMI"
    )
    assert english["name"] == "Rohit Kumar"
    assert english["brand"] == "Samsung"
    assert english["model"] == "A35"
    assert english["sale_price"] == 50000
    assert english["down_payment"] == 5000
    assert english["emi_count"] == 9

    hindi = extract_sale_fields(
        "रोहित कुमार को सैमसंग ए35 बेचा, IMEI 356938035643809, मोबाइल 9876543210, पचास हजार, 5000 एडवांस, 9 ईएमआई"
    )
    assert hindi["name"] == "रोहित कुमार"
    assert hindi["brand"] == "Samsung"
    assert hindi["model"] == "ए35"
    assert hindi["mobile"] == "9876543210"
    assert hindi["sale_price"] == 50000
    assert hindi["emi_count"] == 9
    assert hindi["payment_type"] == "emi"


def test_messy_sentence_keeps_address_to_the_place():
    parsed = extract_sale_fields(
        "custome is venu and mobile 6454321243 and address is mumbai and brand i s iphone and 17 pro "
        "and black color and given at 1 lach and 50 lakhs remain for 12 months emi"
    )
    assert parsed["name"] == "Venu"
    assert parsed["mobile"] == "6454321243"
    assert parsed["address"] == "Mumbai"
    assert parsed["brand"] == "iPhone"
    assert parsed["model"] == "17 Pro"
    assert parsed["variant_color"] == "Black"
    assert parsed["sale_price"] == 100000
    assert parsed["emi_count"] == 12
    assert parsed["payment_type"] == "emi"
    assert "brand" not in parsed["address"].lower()


def test_emi_plan_accepts_months_amount_or_both():
    assert emi_plan(50000, 10, None) == [5000] * 10
    assert emi_plan(50000, None, 5000) == [5000] * 10
    uneven = emi_plan(50000, 12, None)
    assert uneven is not None and sum(uneven) == 50000 and len(uneven) == 12
    both_short = emi_plan(50000, 12, 4000)
    assert both_short == [4000] * 11 + [6000]
    both_long = emi_plan(50000, 12, 5000)
    assert both_long == [5000] * 10
    assert sum(both_long or []) == 50000
    from datetime import date

    quarterly = schedule_rows(date(2026, 12, 7), 100000, 0, 4, 0, "quarterly")
    assert [row["due_date"] for row in quarterly] == [
        date(2027, 3, 7),
        date(2027, 6, 7),
        date(2027, 9, 7),
        date(2027, 12, 7),
    ]
    half = schedule_rows(date(2026, 12, 7), 80000, 20000, 2, 30000, "half_yearly")
    assert [row["due_date"] for row in half] == [date(2026, 12, 7), date(2027, 6, 7), date(2027, 12, 7)]
    yearly = schedule_rows(date(2026, 1, 31), 20000, 0, 1, 0, "yearly")
    assert yearly[0]["due_date"] == date(2027, 1, 31)
    assert extract_sale_fields("emi quarterly")["emi_frequency"] == "quarterly"
    assert extract_sale_fields("12 months emi")["emi_frequency"] == "monthly"


def test_ai_fields_override_a_partial_guess():
    rules = extract_sale_fields("Rohit")
    merged = merge_fields(
        rules,
        normalize_ai(
            {
                "name": "रोहित कुमार",
                "mobile": "+91 9876543210",
                "brand": "Samsung",
                "model": "A35",
                "imei1": "3569 3803 5643 809",
                "sale_price": "50,000",
                "down_payment": 5000,
                "emi_count": 9,
                "payment_type": "emi",
                "address": "Abohar",
                "variant_color": "Black",
                "notes": "",
            }
        ),
    )
    assert merged["source"] == "ai"
    assert merged["name"] == "रोहित कुमार"
    assert merged["mobile"] == "9876543210"
    assert merged["imei1"] == "356938035643809"
    assert merged["sale_price"] == 50000
    assert merged["warnings"] == []
    cleaned = normalize_ai({"imei1": "202022020202020", "imei2": "202022020202020", "variant_color": "greem"})
    assert cleaned["imei2"] == ""
    assert cleaned["variant_color"] == "Green"
    from app.services.emi_schedule import imei_check

    assert imei_check("202022020202020") == "check"
    assert imei_check("356938035643809") == "ok"
    assert imei_check("12345") == "length"
    from app.core.config import settings

    saved_openai = settings.openai_api_key
    settings.openai_api_key = ""
    try:
        assert fill_sale_fields("hello", "en")["source"] == "rules"
    finally:
        settings.openai_api_key = saved_openai


def test_follow_up_answer_fills_the_waiting_field():
    named = apply_focus("Rohit Kumar", extract_sale_fields("Rohit Kumar"), "name")
    assert named["name"] == "Rohit Kumar"
    model = apply_focus("A35", extract_sale_fields("A35"), "model")
    assert model["model"] == "A35"
    mobile = apply_focus("98765 43210", extract_sale_fields("98765 43210"), "mobile")
    assert mobile["mobile"] == "9876543210"
    sale = apply_focus("Samsung A35", extract_sale_fields("Samsung A35"), "name")
    assert sale["name"] == ""
    assert sale["brand"] == "Samsung"
    assert sale["model"] == "A35"

    from app.core.config import settings

    saved_openai = settings.openai_api_key
    settings.openai_api_key = ""
    try:
        parsed = fill_sale_fields("Rohit Kumar", "en", focus="name")
    finally:
        settings.openai_api_key = saved_openai
    assert parsed["name"] == "Rohit Kumar"
    assert parsed["source"] == "rules"


def test_sheet_import_reads_csv_and_excel():
    csv_file = (
        "Customer,Mobile,Brand,Model,IMEI,Price,Colour\n"
        "Rohit Kumar,9876543210,Samsung,A35,356938035643809,50000,Black\n"
        "Aman,9812345670,Vivo,Y28,,20000,\n"
    ).encode()
    rows = parse_csv(csv_file)
    assert rows[0]["ready"] is True
    assert rows[0]["brand"] == "Samsung"
    assert rows[0]["imei1"] == "356938035643809"
    assert rows[0]["sale_price"] == 50000
    assert rows[1]["ready"] is False
    assert "imei1" in rows[1]["missing"]
    assert image_format(b"not-a-photo") is None

    from io import BytesIO
    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    sheet.append(["ग्राहक", "मोबाइल", "ब्रांड", "मॉडल", "IMEI", "कीमत"])
    sheet.append(["Rohit Kumar", "9876543210", "Samsung", "A35", "356938035643809", 20000])
    buffer = BytesIO()
    book.save(buffer)
    excel_rows = parse_xlsx(buffer.getvalue())
    assert excel_rows[0]["name"] == "Rohit Kumar"
    assert excel_rows[0]["ready"] is True


def test_owner_flow():
    with TestClient(app) as client:
        blocked = client.get("/api/dashboard")
        assert blocked.status_code == 401

        wrong = client.post("/api/auth/login", json={"username": "owner", "password": "nope"})
        assert wrong.status_code == 401

        login = client.post("/api/auth/login", json={"username": "owner", "password": "dezora123"})
        assert login.status_code == 200
        token = login.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        dashboard = client.get("/api/dashboard", headers=headers)
        assert dashboard.status_code == 200
        body = dashboard.json()
        assert body["shop_name"] == "DeZora Mobile"
        assert body["latest_sales"][0]["customer_name"] == "Rohit Kumar"
        assert body["latest_sales"][0]["balance"] == 45000
        assert body["collection"]["sale_price"] == 50000
        assert body["collection"]["received"] == 5000
        assert body["collection"]["balance"] == 45000
        assert body["collection"]["percent"] == 10
        assert body["devices"][0]["brand"] == "Samsung"
        assert body["devices"][0]["percent"] == 10
        assert body["in_stock_count"] == 0

        plans = client.get("/api/emi", headers=headers)
        assert plans.status_code == 200
        plan = plans.json()[0]
        assert plan["emi_amount"] == 5000
        assert plan["number_of_emis"] == 9
        assert plan["installments"][0]["status"] == "paid"
        assert len(plan["installments"]) == 10

        found = client.get("/api/customers", params={"q": "9876543210"}, headers=headers)
        assert found.json()[0]["name"] == "Rohit Kumar"
        detail = client.get(f"/api/customers/{found.json()[0]['id']}", headers=headers)
        assert detail.json()["sales"][0]["imei1"] == "356938035643809"

        report = client.get(
            "/api/reports",
            params={"period": "monthly", "anchor": "2026-12-04"},
            headers=headers,
        )
        assert report.status_code == 200
        assert report.json()["received_total"] == 5000
        assert report.json()["rows"][0]["running_total"] == 5000

        excel = client.get(
            "/api/reports/excel",
            params={"period": "monthly", "anchor": "2026-12-04"},
            headers=headers,
        )
        assert excel.status_code == 200
        assert excel.content[:2] == b"PK"

        bad = client.post(
            "/api/sales",
            headers=headers,
            json={
                "name": "Aman",
                "mobile": "123",
                "brand": "Vivo",
                "model": "Y28",
                "imei1": "123",
                "sale_price": 10000,
                "payment_type": "cash",
            },
        )
        assert bad.status_code == 422

        rejected = client.post(
            "/api/sales",
            headers=headers,
            json={
                "name": "Printed Imei",
                "mobile": "9811111111",
                "brand": "Vivo",
                "model": "Y28",
                "imei1": "213234985958495",
                "sale_price": 10000,
                "payment_type": "cash",
            },
        )
        assert rejected.status_code == 422

        accepted = client.post(
            "/api/sales",
            headers=headers,
            json={
                "name": "Printed Imei",
                "mobile": "9811111111",
                "brand": "Vivo",
                "model": "Y28",
                "imei1": "213234985958495",
                "sale_price": 10000,
                "payment_type": "cash",
                "accept_printed_imei": True,
                "chat": [
                    {"role": "you", "text": "Vivo Y28, IMEI as printed on the box"},
                    {"role": "shop", "text": "I filled what I could."},
                ],
            },
        )
        assert accepted.status_code == 200
        printed = client.get("/api/customers", params={"q": "9811111111"}, headers=headers)
        printed_detail = client.get(f"/api/customers/{printed.json()[0]['id']}", headers=headers)
        assert printed_detail.json()["sales"][0]["chat"][0]["text"] == "Vivo Y28, IMEI as printed on the box"

        unpaid = next(row for row in plan["installments"] if row["status"] != "paid")
        blocked = client.post(
            f"/api/emi/installments/{unpaid['id']}/pay",
            headers=headers,
            data={"amount": unpaid["amount"], "mode": "upi"},
        )
        assert blocked.status_code == 422

        paid = client.post(
            f"/api/emi/installments/{unpaid['id']}/pay",
            headers=headers,
            data={"amount": unpaid["amount"], "mode": "upi", "txn_ref": "UPI123"},
            files={"proof": ("shot.png", b"fake-image-bytes", "image/png")},
        )
        assert paid.status_code == 200
        assert paid.json()["receipt_no"].startswith("R-")
        assert paid.json()["invoice"]["amount"] == unpaid["amount"]
        assert paid.json()["invoice"]["proof_url"].startswith("/uploads/proofs/")

        invoice = client.get(f"/api/emi/payments/{paid.json()['receipt_no']}/invoice", headers=headers)
        assert invoice.status_code == 200
        assert invoice.json()["receipt_no"] == paid.json()["receipt_no"]

        next_unpaid = next(
            row
            for row in client.get("/api/emi", headers=headers).json()[0]["installments"]
            if row["status"] != "paid" and row["number"] > 0
        )
        before_status = next_unpaid["status"]
        reminded = client.post(f"/api/emi/installments/{next_unpaid['id']}/remind", headers=headers)
        assert reminded.status_code == 200
        assert reminded.json()["recorded_payment"] is False
        after = client.get("/api/emi", headers=headers).json()[0]
        still = next(row for row in after["installments"] if row["id"] == next_unpaid["id"])
        assert still["status"] == before_status
        assert still["paid_amount"] == next_unpaid["paid_amount"]
        assert still["last_reminded_at"]


def test_customer_sheet_and_delete_warning_path():
    with TestClient(app) as client:
        login = client.post("/api/auth/login", json={"username": "owner", "password": "dezora123"})
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        created = client.post(
            "/api/sales",
            headers=headers,
            json={
                "name": "Delete Me",
                "mobile": "9000000001",
                "address": "Test lane",
                "brand": "Nokia",
                "model": "3310",
                "imei1": "490154203237518",
                "sale_price": 10000,
                "down_payment": 2000,
                "emi_count": 4,
                "emi_amount": 2000,
                "payment_type": "emi",
            },
        )
        assert created.status_code == 200
        found = client.get("/api/customers", params={"q": "9000000001"}, headers=headers).json()[0]
        assert found["phones"] == 1
        assert found["balance"] == 8000
        customer_id = found["id"]
        sheet = client.get(f"/api/customers/{customer_id}/excel", headers=headers)
        assert sheet.status_code == 200
        assert sheet.content[:2] == b"PK"
        removed = client.delete(f"/api/customers/{customer_id}", headers=headers)
        assert removed.status_code == 200
        assert client.get(f"/api/customers/{customer_id}", headers=headers).status_code == 404
        assert client.get("/api/customers", params={"q": "9000000001"}, headers=headers).json() == []
        assert all(plan["sale"]["mobile"] != "9000000001" for plan in client.get("/api/emi", headers=headers).json())


def test_shop_stock_drops_when_a_phone_is_sold():
    with TestClient(app) as client:
        login = client.post("/api/auth/login", json={"username": "owner", "password": "dezora123"})
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
        created = client.post(
            "/api/inventory/orders",
            headers=headers,
            json={
                "supplier": "City mobiles",
                "units": [
                    {
                        "brand": "Samsung",
                        "model": "A55",
                        "variant_color": "Blue",
                        "imei1": "353918052345671",
                        "purchase_price": 18000,
                        "selling_price": 22000,
                    },
                    {
                        "brand": "Vivo",
                        "model": "Y28",
                        "imei1": "353918052345689",
                        "purchase_price": 12000,
                    },
                ],
            },
        )
        assert created.status_code == 200
        assert created.json()["phones"] == 2

        stock = client.get("/api/inventory", headers=headers).json()
        assert stock["in_stock"] == 2
        assert stock["units"][0]["brand"] in {"Samsung", "Vivo"}

        found = client.get("/api/inventory/lookup", params={"imei": "353918052345671"}, headers=headers)
        assert found.json()["found"] is True
        assert found.json()["model"] == "A55"
        assert found.json()["selling_price"] == 22000

        desk = client.get("/api/dashboard", headers=headers).json()
        assert desk["in_stock_count"] == 2

        sale = client.post(
            "/api/sales",
            headers=headers,
            json={
                "name": "Stock Buyer",
                "mobile": "9000000002",
                "brand": "Samsung",
                "model": "A55",
                "variant_color": "Blue",
                "imei1": "353918052345671",
                "sale_price": 22000,
                "payment_type": "cash",
            },
        )
        assert sale.status_code == 200
        after = client.get("/api/inventory", headers=headers).json()
        assert after["in_stock"] == 1
        assert after["sold"] == 1
        sold = next(unit for unit in after["units"] if unit["imei1"] == "353918052345671")
        assert sold["status"] == "sold"
        assert sold["customer_name"] == "Stock Buyer"
        assert client.get("/api/dashboard", headers=headers).json()["in_stock_count"] == 1

        buyer = client.get("/api/customers", params={"q": "9000000002"}, headers=headers).json()[0]
        assert client.delete(f"/api/customers/{buyer['id']}", headers=headers).status_code == 200
        for unit in client.get("/api/inventory", headers=headers).json()["units"]:
            if unit["status"] == "in_stock":
                assert client.delete(f"/api/inventory/units/{unit['id']}", headers=headers).status_code == 200
        assert client.get("/api/dashboard", headers=headers).json()["in_stock_count"] == 0
