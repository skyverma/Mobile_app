from datetime import date, datetime, timedelta
from urllib.parse import quote

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import EmiPlan, Installment, Notification
from app.services.emi_schedule import classify_installment


def reminder_message(installment: Installment) -> str:
    plan = installment.plan
    sale = plan.sale
    customer = sale.customer
    first_name = customer.name.split()[0]
    due = installment.due_date.strftime("%d %b")
    if installment.number == 0:
        kind = "down payment"
        step = ""
    else:
        kind = "EMI"
        step = f" ({installment.number}/{plan.number_of_emis})"
    return (
        f"Namaste {first_name} ji, {settings.shop_name} se. "
        f"Aapki {sale.brand} {sale.model} ki {kind} ₹{installment.amount:,}{step} "
        f"{due} ko due hai. Kripya samay par jama karein. Dhanyavaad!"
    )


def whatsapp_url(mobile: str, message: str) -> str:
    digits = "".join(ch for ch in mobile if ch.isdigit())
    if len(digits) == 10:
        digits = f"91{digits}"
    return f"https://wa.me/{digits}?text={quote(message)}"


def refresh_statuses(db: Session, today: date | None = None) -> None:
    today = today or date.today()
    plans = db.query(EmiPlan).all()
    for plan in plans:
        for installment in plan.installments:
            installment.status = classify_installment(
                installment.amount, installment.paid_amount, installment.due_date, today
            )
            if installment.status == "paid" and installment.paid_on is None:
                installment.paid_on = today
            due_in_two = installment.due_date == today + timedelta(days=2)
            needs_reminder = installment.number > 0 and (
                due_in_two or installment.status == "overdue"
            )
            if not needs_reminder:
                continue
            scheduled = installment.due_date - timedelta(days=2)
            exists = (
                db.query(Notification)
                .filter(
                    Notification.installment_id == installment.id,
                    Notification.channel == "wa.me",
                    Notification.scheduled_for == scheduled,
                )
                .one_or_none()
            )
            if exists is None:
                db.add(
                    Notification(
                        installment_id=installment.id,
                        customer_id=plan.sale.customer_id,
                        channel="wa.me",
                        scheduled_for=scheduled,
                        status="pending",
                        message=reminder_message(installment),
                    )
                )
        unpaid = [row for row in plan.installments if row.status != "paid"]
        plan.status = "running" if unpaid else "closed"
    db.flush()


def mark_reminder_sent(db: Session, installment: Installment) -> Notification:
    scheduled = installment.due_date - timedelta(days=2)
    row = (
        db.query(Notification)
        .filter(
            Notification.installment_id == installment.id,
            Notification.channel == "wa.me",
            Notification.scheduled_for == scheduled,
        )
        .one_or_none()
    )
    if row is None:
        row = Notification(
            installment_id=installment.id,
            customer_id=installment.plan.sale.customer_id,
            channel="wa.me",
            scheduled_for=scheduled,
            message=reminder_message(installment),
        )
        db.add(row)
    row.status = "sent"
    row.sent_at = datetime.utcnow()
    row.message = reminder_message(installment)
    db.flush()
    return row
