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
from app.services.emi_schedule import imei_is_valid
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
