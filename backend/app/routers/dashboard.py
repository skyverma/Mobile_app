from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import settings
from app.core.db import get_db
from app.core.security import get_current_user
from app.models import EmiPlan, Installment, Sale
from app.services.reminders import reminder_message, whatsapp_url

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


def sale_card(sale: Sale) -> dict:
    received = sum(payment.amount for payment in sale.payments)
    return {
        "id": sale.id,
        "sale_date": sale.sale_date,
        "customer_name": sale.customer.name,
        "mobile": sale.customer.mobile,
        "brand": sale.brand,
        "model": sale.model,
        "variant_color": sale.variant_color,
        "imei1": sale.imei1,
        "sale_price": sale.sale_price,
        "payment_type": sale.payment_type,
        "received": received,
        "balance": sale.sale_price - received,
    }


def reminder_card(installment: Installment) -> dict:
    sale = installment.plan.sale
    customer = sale.customer
    message = reminder_message(installment)
    return {
        "installment_id": installment.id,
        "customer_name": customer.name,
        "mobile": customer.mobile,
        "model": f"{sale.brand} {sale.model}",
        "amount": installment.amount - installment.paid_amount,
        "due_date": installment.due_date,
        "status": installment.status,
        "number": installment.number,
        "emi_count": installment.plan.number_of_emis,
        "message": message,
        "wa_url": whatsapp_url(customer.mobile, message) if customer.reminder_consent else "",
        "consent": bool(customer.reminder_consent),
    }


@router.get("")
def dashboard(db: Session = Depends(get_db), _user=Depends(get_current_user)):
    today = date.today()
    sales = (
        db.query(Sale)
        .options(joinedload(Sale.customer), selectinload(Sale.payments))
        .all()
    )
    today_sales = [sale for sale in sales if sale.sale_date == today]
    latest = sorted(sales, key=lambda sale: (sale.sale_date, sale.id), reverse=True)[:8]
    installments = (
        db.query(Installment)
        .options(joinedload(Installment.plan).joinedload(EmiPlan.sale).joinedload(Sale.customer))
        .all()
    )
    open_rows = [
        row
        for row in installments
        if row.number > 0 and row.status in {"due", "overdue", "partial"}
    ]
    due_soon = [row for row in open_rows if row.status == "due"]
    overdue = [row for row in open_rows if row.status == "overdue"]
    return {
        "shop_name": settings.shop_name,
        "today": today,
        "today_sales_count": len(today_sales),
        "today_sales_amount": sum(sale.sale_price for sale in today_sales),
        "today_received": sum(
            payment.amount
            for sale in sales
            for payment in sale.payments
            if payment.received_on == today
        ),
        "due_soon_count": len(due_soon),
        "due_soon_amount": sum(row.amount - row.paid_amount for row in due_soon),
        "overdue_count": len(overdue),
        "overdue_amount": sum(row.amount - row.paid_amount for row in overdue),
        "latest_sales": [sale_card(sale) for sale in latest],
        "reminders": [reminder_card(row) for row in sorted(open_rows, key=lambda item: item.due_date)],
    }
