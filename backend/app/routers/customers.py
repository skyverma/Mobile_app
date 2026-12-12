import json
from io import BytesIO

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.db import get_db
from app.core.security import get_current_user
from app.models import Customer, EmiPlan, Installment, Notification, Payment, Sale, StockUnit, User
from app.services.sales import audit

router = APIRouter(prefix="/api/customers", tags=["customers"])


def stored_chat(raw: str) -> list[dict]:
    if not raw:
        return []
    try:
        loaded = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(loaded, list):
        return []
    turns = []
    for item in loaded:
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        turns.append({"role": "you" if item.get("role") == "you" else "shop", "text": text})
    return turns


def customer_sales(customer: Customer) -> list[dict]:
    cards = []
    for sale in sorted(customer.sales, key=lambda item: item.sale_date, reverse=True):
        received = sum(payment.amount for payment in sale.payments)
        plan = sale.plan
        cards.append(
            {
                "id": sale.id,
                "sale_date": sale.sale_date,
                "brand": sale.brand,
                "model": sale.model,
                "variant_color": sale.variant_color,
                "imei1": sale.imei1,
                "imei2": sale.imei2,
                "sale_price": sale.sale_price,
                "payment_type": sale.payment_type,
                "received": received,
                "balance": sale.sale_price - received,
                "emi_status": plan.status if plan else "paid",
                "frequency": plan.frequency if plan else "",
                "number_of_emis": plan.number_of_emis if plan else 0,
                "chat": stored_chat(getattr(sale, "chat_log", "") or ""),
                "installments": [
                    {
                        "number": row.number,
                        "due_date": row.due_date,
                        "amount": row.amount,
                        "paid_amount": row.paid_amount,
                        "status": row.status,
                    }
                    for row in sorted(plan.installments, key=lambda item: item.number)
                ]
                if plan
                else [],
            }
        )
    return cards


@router.get("")
def search(q: str = "", db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
    query = db.query(Customer)
    term = q.strip()
    if term:
        like = f"%{term}%"
        query = query.filter(or_(Customer.name.ilike(like), Customer.mobile.ilike(like)))
    customers = (
        query.options(selectinload(Customer.sales).selectinload(Sale.payments))
        .order_by(Customer.name)
        .limit(50)
        .all()
    )
    cards = []
    for customer in customers:
        price = sum(sale.sale_price for sale in customer.sales)
        received = sum(payment.amount for sale in customer.sales for payment in sale.payments)
        cards.append(
            {
                "id": customer.id,
                "name": customer.name,
                "mobile": customer.mobile,
                "address": customer.address,
                "reminder_consent": bool(customer.reminder_consent),
                "phones": len(customer.sales),
                "balance": price - received,
            }
        )
    return cards


def load_customer(db: Session, customer_id: int) -> Customer:
    customer = (
        db.query(Customer)
        .options(
            selectinload(Customer.sales).selectinload(Sale.payments),
            selectinload(Customer.sales).selectinload(Sale.plan).selectinload(EmiPlan.installments),
        )
        .filter(Customer.id == customer_id)
        .one_or_none()
    )
    if customer is None:
        raise HTTPException(status_code=404, detail="Customer not found.")
    return customer


def customer_workbook(customer: Customer) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = "Customer"
    sheet["A1"] = settings.shop_name
    sheet["A1"].font = Font(bold=True, size=16, color="2C3E50")
    sheet["A2"] = customer.name
    sheet["A2"].font = Font(bold=True, size=14)
    rows = [
        ("Mobile", customer.mobile),
        ("Address", customer.address or ""),
        ("PAN", customer.pan or ""),
        ("Aadhaar", customer.aadhaar or ""),
        ("WhatsApp reminders", "Yes" if customer.reminder_consent else "No"),
    ]
    for offset, (label, value) in enumerate(rows):
        sheet.cell(4 + offset, 1, label).font = Font(bold=True)
        sheet.cell(4 + offset, 2, value)

    phones = book.create_sheet("Phones")
    emis = book.create_sheet("EMI")
    header_fill = PatternFill("solid", fgColor="FFBD59")
    phone_headers = ["Date", "Phone", "Colour", "IMEI", "IMEI 2", "Price", "Received", "Balance", "Status"]
    emi_headers = ["Phone", "Step", "Due", "Amount", "Paid", "Status"]
    for target, headers in ((phones, phone_headers), (emis, emi_headers)):
        for column, header in enumerate(headers, start=1):
            cell = target.cell(1, column, header)
            cell.font = Font(bold=True, color="333333")
            cell.fill = header_fill

    phone_row = 2
    emi_row = 2
    for sale in customer_sales(customer):
        phone = f"{sale['brand']} {sale['model']}".strip()
        phones.cell(phone_row, 1, str(sale["sale_date"]))
        phones.cell(phone_row, 2, phone)
        phones.cell(phone_row, 3, sale["variant_color"])
        phones.cell(phone_row, 4, sale["imei1"])
        phones.cell(phone_row, 5, sale["imei2"])
        phones.cell(phone_row, 6, sale["sale_price"])
        phones.cell(phone_row, 7, sale["received"])
        phones.cell(phone_row, 8, sale["balance"])
        phones.cell(phone_row, 9, sale["emi_status"])
        phone_row += 1
        for row in sale["installments"]:
            step = "Down payment" if row["number"] == 0 else f"EMI {row['number']}"
            emis.cell(emi_row, 1, phone)
            emis.cell(emi_row, 2, step)
            emis.cell(emi_row, 3, str(row["due_date"]))
            emis.cell(emi_row, 4, row["amount"])
            emis.cell(emi_row, 5, row["paid_amount"])
            emis.cell(emi_row, 6, row["status"])
            emi_row += 1
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def safe_filename(name: str) -> str:
    cleaned = "".join(ch if ch.isalnum() else "-" for ch in name.strip().lower()).strip("-")
    return cleaned or "customer"


@router.get("/{customer_id}/excel")
def excel(customer_id: int, db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
    customer = load_customer(db, customer_id)
    filename = f"{safe_filename(customer.name)}.xlsx"
    return Response(
        content=customer_workbook(customer),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.delete("/{customer_id}")
def remove(customer_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    customer = load_customer(db, customer_id)
    sale_ids = [sale.id for sale in customer.sales]
    plan_ids = [sale.plan.id for sale in customer.sales if sale.plan is not None]
    installment_ids = [row.id for sale in customer.sales if sale.plan for row in sale.plan.installments]
    if installment_ids:
        db.query(Notification).filter(Notification.installment_id.in_(installment_ids)).delete(synchronize_session=False)
    db.query(Notification).filter(Notification.customer_id == customer.id).delete(synchronize_session=False)
    db.query(Payment).filter(or_(Payment.customer_id == customer.id, Payment.sale_id.in_(sale_ids or [-1]))).delete(synchronize_session=False)
    if installment_ids:
        db.query(Installment).filter(Installment.id.in_(installment_ids)).delete(synchronize_session=False)
    if plan_ids:
        db.query(EmiPlan).filter(EmiPlan.id.in_(plan_ids)).delete(synchronize_session=False)
    if sale_ids:
        db.query(StockUnit).filter(StockUnit.sale_id.in_(sale_ids)).update(
            {StockUnit.sale_id: None},
            synchronize_session=False,
        )
        db.query(Sale).filter(Sale.id.in_(sale_ids)).delete(synchronize_session=False)
    for sale in list(customer.sales):
        if sale.plan is not None:
            for installment in list(sale.plan.installments):
                db.expunge(installment)
            db.expunge(sale.plan)
        for payment in list(sale.payments):
            db.expunge(payment)
        db.expunge(sale)
    label = f"{customer.name} · {customer.mobile}"
    customer_id_value = customer.id
    db.delete(customer)
    audit(db, user.id, "customer_deleted", "customer", customer_id_value, label)
    db.commit()
    return {"ok": True, "name": label.split(" · ")[0]}


@router.get("/{customer_id}")
def detail(customer_id: int, db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
    customer = load_customer(db, customer_id)
    return {
        "id": customer.id,
        "name": customer.name,
        "mobile": customer.mobile,
        "alternate_mobile": customer.alternate_mobile,
        "address": customer.address,
        "pan": customer.pan or "",
        "aadhaar": customer.aadhaar or "",
        "reminder_consent": bool(customer.reminder_consent),
        "sales": customer_sales(customer),
    }
