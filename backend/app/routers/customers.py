import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import Customer, EmiPlan, Sale, User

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
    customers = query.order_by(Customer.name).limit(30).all()
    return [
        {
            "id": customer.id,
            "name": customer.name,
            "mobile": customer.mobile,
            "address": customer.address,
            "reminder_consent": bool(customer.reminder_consent),
        }
        for customer in customers
    ]


@router.get("/{customer_id}")
def detail(customer_id: int, db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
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
    return {
        "id": customer.id,
        "name": customer.name,
        "mobile": customer.mobile,
        "alternate_mobile": customer.alternate_mobile,
        "address": customer.address,
        "reminder_consent": bool(customer.reminder_consent),
        "sales": customer_sales(customer),
    }
