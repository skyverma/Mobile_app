from datetime import date

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import AuditLog, Customer, EmiPlan, Installment, Payment, Sale
from app.services.emi_schedule import emi_amount_for, imei_is_valid, mobile_is_valid, schedule_rows
from app.services.reminders import refresh_statuses


def audit(db: Session, user_id: int | None, action: str, entity: str, entity_id: int | None, detail: str) -> None:
    db.add(
        AuditLog(
            user_id=user_id,
            action=action,
            entity=entity,
            entity_id=entity_id,
            detail=detail,
        )
    )


def next_receipt(db: Session) -> str:
    count = db.query(Payment).count() + 1
    return f"R-{count:04d}"


def check_imei(errors: list[dict], field: str, value: str, accept_printed: bool, required: bool) -> None:
    if not value and not required:
        return
    if len(value) != 15 or not value.isdigit():
        errors.append({"field": field, "message": "IMEI must be 15 digits."})
        return
    if not imei_is_valid(value) and not accept_printed:
        errors.append({"field": field, "message": "IMEI must be 15 digits and pass the check digit."})


def validate_sale(db: Session, payload: dict) -> list[dict]:
    errors = []
    name = payload["name"].strip()
    mobile = payload["mobile"].strip()
    brand = payload["brand"].strip()
    model = payload["model"].strip()
    imei1 = payload["imei1"].strip()
    imei2 = payload.get("imei2", "").strip()
    price = int(payload["sale_price"])
    payment_type = payload["payment_type"]
    down = int(payload.get("down_payment") or 0)
    emi_count = int(payload.get("emi_count") or 0)

    if len(name) < 2:
        errors.append({"field": "name", "message": "Enter the customer name."})
    if not mobile_is_valid(mobile):
        errors.append({"field": "mobile", "message": "Mobile number must be 10 digits."})
    if not brand:
        errors.append({"field": "brand", "message": "Enter the brand."})
    if not model:
        errors.append({"field": "model", "message": "Enter the model."})
    accept_printed = bool(payload.get("accept_printed_imei"))
    check_imei(errors, "imei1", imei1, accept_printed, required=True)
    if imei2:
        check_imei(errors, "imei2", imei2, accept_printed, required=False)
    if imei2 and imei2 == imei1:
        errors.append({"field": "imei2", "message": "The two IMEI numbers must be different."})
    if price <= 0:
        errors.append({"field": "sale_price", "message": "Enter a sale price."})
    if payment_type not in {"cash", "upi", "card", "emi"}:
        errors.append({"field": "payment_type", "message": "Choose cash, UPI, card, or EMI."})
    if payment_type == "emi":
        if emi_count < 1:
            errors.append({"field": "emi_count", "message": "Enter how many EMIs."})
        elif emi_amount_for(price, down, emi_count) is None:
            errors.append(
                {
                    "field": "emi_count",
                    "message": "Down payment plus all EMIs must equal the price, in whole rupees.",
                }
            )
    imeis = [imei1] if imei1 else []
    if imei2:
        imeis.append(imei2)
    if imeis:
        taken = db.query(Sale).filter(or_(Sale.imei1.in_(imeis), Sale.imei2.in_(imeis))).first()
        if taken:
            errors.append({"field": "imei1", "message": "This IMEI is already on a sale."})
    return errors


def create_sale(db: Session, payload: dict, user_id: int) -> Sale:
    mobile = payload["mobile"].strip()
    customer = db.query(Customer).filter(Customer.mobile == mobile).one_or_none()
    if customer is None:
        customer = Customer(
            name=payload["name"].strip(),
            mobile=mobile,
            address=payload.get("address", "").strip(),
            reminder_consent=1 if payload.get("reminder_consent", True) else 0,
        )
        db.add(customer)
        db.flush()
    else:
        if payload.get("address"):
            customer.address = payload["address"].strip()
        customer.reminder_consent = 1 if payload.get("reminder_consent", True) else 0

    sale_date = payload.get("sale_date") or date.today()
    payment_type = payload["payment_type"]
    price = int(payload["sale_price"])
    sale = Sale(
        customer_id=customer.id,
        sale_date=sale_date,
        brand=payload["brand"].strip(),
        model=payload["model"].strip(),
        variant_color=payload.get("variant_color", "").strip(),
        imei1=payload["imei1"].strip(),
        imei2=payload.get("imei2", "").strip(),
        sale_price=price,
        payment_type=payment_type,
        voice_text=payload.get("voice_text", "").strip(),
        notes=payload.get("notes", "").strip(),
    )
    db.add(sale)
    db.flush()

    if payment_type == "emi":
        down = int(payload.get("down_payment") or 0)
        emi_count = int(payload["emi_count"])
        rows = schedule_rows(sale_date, price, down, emi_count)
        plan = EmiPlan(
            sale_id=sale.id,
            total_price=price,
            down_payment=down,
            emi_amount=rows[-1]["amount"],
            number_of_emis=emi_count,
            first_due_date=rows[1]["due_date"] if down else rows[0]["due_date"],
            status="running",
        )
        db.add(plan)
        db.flush()
        for row in rows:
            installment = Installment(plan_id=plan.id, **row)
            db.add(installment)
            db.flush()
            if row["paid_amount"]:
                db.add(
                    Payment(
                        customer_id=customer.id,
                        sale_id=sale.id,
                        installment_id=installment.id,
                        amount=row["paid_amount"],
                        mode="cash",
                        received_on=sale_date,
                        receipt_no=next_receipt(db),
                    )
                )
    else:
        db.add(
            Payment(
                customer_id=customer.id,
                sale_id=sale.id,
                amount=price,
                mode=payment_type,
                received_on=sale_date,
                receipt_no=next_receipt(db),
            )
        )

    detail = f"{sale.brand} {sale.model} for {customer.name}"
    if payload.get("accept_printed_imei"):
        detail += f"; IMEI accepted as printed ({sale.imei1})"
    audit(db, user_id, "sale_created", "sale", sale.id, detail)
    refresh_statuses(db)
    db.commit()
    db.refresh(sale)
    return sale


def record_payment(db: Session, installment: Installment, amount: int, mode: str, user_id: int) -> Payment:
    remaining = installment.amount - installment.paid_amount
    if amount <= 0 or amount > remaining:
        raise ValueError(f"Enter an amount up to ₹{remaining}.")
    if mode not in {"cash", "upi", "card"}:
        raise ValueError("Choose cash, UPI, or card.")
    installment.paid_amount += amount
    today = date.today()
    if installment.paid_amount >= installment.amount:
        installment.status = "paid"
        installment.paid_on = today
    else:
        installment.status = "partial"
    payment = Payment(
        customer_id=installment.plan.sale.customer_id,
        sale_id=installment.plan.sale_id,
        installment_id=installment.id,
        amount=amount,
        mode=mode,
        received_on=today,
        receipt_no=next_receipt(db),
    )
    db.add(payment)
    audit(
        db,
        user_id,
        "payment_recorded",
        "installment",
        installment.id,
        f"₹{amount} via {mode}",
    )
    refresh_statuses(db)
    db.commit()
    db.refresh(payment)
    return payment
