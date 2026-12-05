from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import EmiPlan, Installment, Sale, User
from app.services.reminders import mark_reminder_sent, reminder_message, whatsapp_url
from app.services.sales import audit, record_payment

router = APIRouter(prefix="/api/emi", tags=["emi"])


class PayIn(BaseModel):
    amount: int
    mode: str


def plan_payload(plan: EmiPlan) -> dict:
    sale = plan.sale
    received = sum(row.paid_amount for row in plan.installments)
    installments = sorted(plan.installments, key=lambda row: row.number)
    return {
        "id": plan.id,
        "status": plan.status,
        "total_price": plan.total_price,
        "down_payment": plan.down_payment,
        "emi_amount": plan.emi_amount,
        "number_of_emis": plan.number_of_emis,
        "first_due_date": plan.first_due_date,
        "received": received,
        "balance": plan.total_price - received,
        "sale": {
            "id": sale.id,
            "sale_date": sale.sale_date,
            "brand": sale.brand,
            "model": sale.model,
            "variant_color": sale.variant_color,
            "imei1": sale.imei1,
            "customer_name": sale.customer.name,
            "mobile": sale.customer.mobile,
            "consent": bool(sale.customer.reminder_consent),
        },
        "installments": [
            {
                "id": row.id,
                "number": row.number,
                "due_date": row.due_date,
                "amount": row.amount,
                "paid_amount": row.paid_amount,
                "status": row.status,
                "paid_on": row.paid_on,
                "message": reminder_message(row) if row.number else "",
                "wa_url": (
                    whatsapp_url(sale.customer.mobile, reminder_message(row))
                    if row.number and sale.customer.reminder_consent
                    else ""
                ),
            }
            for row in installments
        ],
    }


@router.get("")
def list_plans(db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
    plans = (
        db.query(EmiPlan)
        .options(
            joinedload(EmiPlan.sale).joinedload(Sale.customer),
            selectinload(EmiPlan.installments),
        )
        .all()
    )
    plans.sort(key=lambda plan: plan.id, reverse=True)
    return [plan_payload(plan) for plan in plans]


@router.post("/installments/{installment_id}/pay")
def pay(installment_id: int, body: PayIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    installment = (
        db.query(Installment)
        .options(joinedload(Installment.plan).joinedload(EmiPlan.sale))
        .filter(Installment.id == installment_id)
        .one_or_none()
    )
    if installment is None:
        raise HTTPException(status_code=404, detail="Installment not found.")
    try:
        payment = record_payment(db, installment, body.amount, body.mode, user.id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"receipt_no": payment.receipt_no, "amount": payment.amount}


@router.post("/installments/{installment_id}/remind")
def remind(installment_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    installment = (
        db.query(Installment)
        .options(joinedload(Installment.plan).joinedload(EmiPlan.sale).joinedload(Sale.customer))
        .filter(Installment.id == installment_id)
        .one_or_none()
    )
    if installment is None or installment.number == 0:
        raise HTTPException(status_code=404, detail="Installment not found.")
    if not installment.plan.sale.customer.reminder_consent:
        raise HTTPException(status_code=422, detail="Customer has not agreed to reminders.")
    row = mark_reminder_sent(db, installment)
    audit(db, user.id, "reminder_sent", "installment", installment.id, row.channel)
    db.commit()
    return {"ok": True, "wa_url": whatsapp_url(installment.plan.sale.customer.mobile, row.message)}
