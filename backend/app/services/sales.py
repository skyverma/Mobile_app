import json
import re
from datetime import date

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import AuditLog, Customer, EmiPlan, Installment, Payment, Sale, StockUnit
from app.services.emi_schedule import EMI_GAPS, emi_plan, imei_is_valid, mobile_is_valid, schedule_rows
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


def clean_pan(value: object) -> str:
    return "".join(ch for ch in str(value or "").upper() if ch.isalnum())[:10]


def clean_aadhaar(value: object) -> str:
    return "".join(ch for ch in str(value or "") if ch.isdigit())[:12]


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
    pan = clean_pan(payload.get("pan"))
    aadhaar = clean_aadhaar(payload.get("aadhaar"))
    if pan and not re.fullmatch(r"[A-Z]{5}\d{4}[A-Z]", pan):
        errors.append({"field": "pan", "message": "PAN is 10 characters, like ABCDE1234F. Leave it blank if you do not have it."})
    if aadhaar and len(aadhaar) != 12:
        errors.append({"field": "aadhaar", "message": "Aadhaar is 12 digits. Leave it blank if you do not have it."})
    if payment_type == "emi":
        each = int(payload.get("emi_amount") or 0)
        if emi_plan(price - down, emi_count or None, each or None) is None:
            errors.append(
                {
                    "field": "emi_count",
                    "message": "Enter the months, the amount each month, or both. The down payment cannot pass the price.",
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
            pan=clean_pan(payload.get("pan")),
            aadhaar=clean_aadhaar(payload.get("aadhaar")),
            reminder_consent=1 if payload.get("reminder_consent", True) else 0,
        )
        db.add(customer)
        db.flush()
    else:
        if payload.get("address"):
            customer.address = payload["address"].strip()
        if clean_pan(payload.get("pan")):
            customer.pan = clean_pan(payload.get("pan"))
        if clean_aadhaar(payload.get("aadhaar")):
            customer.aadhaar = clean_aadhaar(payload.get("aadhaar"))
        customer.reminder_consent = 1 if payload.get("reminder_consent", True) else 0

    sale_date = payload.get("sale_date") or date.today()
    payment_type = payload["payment_type"]
    price = int(payload["sale_price"])
    chat_lines = []
    spoken = []
    for item in (payload.get("chat") or [])[:200]:
        text = str(item.get("text") or "").strip()[:2000]
        if not text:
            continue
        role = "you" if item.get("role") == "you" else "shop"
        chat_lines.append({"role": role, "text": text})
        if role == "you":
            spoken.append(text)
    voice_text = payload.get("voice_text", "").strip() or "\n".join(spoken)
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
        voice_text=voice_text,
        chat_log=json.dumps(chat_lines, ensure_ascii=False),
        notes=payload.get("notes", "").strip(),
    )
    db.add(sale)
    db.flush()

    if payment_type == "emi":
        down = int(payload.get("down_payment") or 0)
        emi_count = int(payload.get("emi_count") or 0)
        emi_amount = int(payload.get("emi_amount") or 0)
        frequency = payload.get("emi_frequency") or "monthly"
        if frequency not in EMI_GAPS:
            frequency = "monthly"
        rows = schedule_rows(sale_date, price, down, emi_count, emi_amount, frequency)
        emi_rows = [row for row in rows if row["number"] > 0]
        plan = EmiPlan(
            sale_id=sale.id,
            total_price=price,
            down_payment=down,
            emi_amount=emi_rows[0]["amount"],
            number_of_emis=len(emi_rows),
            frequency=frequency,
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

    imeis = [sale.imei1]
    if sale.imei2:
        imeis.append(sale.imei2)
    for unit in db.query(StockUnit).filter(
        StockUnit.status == "in_stock",
        or_(StockUnit.imei1.in_(imeis), StockUnit.imei2.in_(imeis)),
    ):
        unit.status = "sold"
        unit.sale_id = sale.id

    detail = f"{sale.brand} {sale.model} for {customer.name}"
    if payload.get("accept_printed_imei"):
        detail += f"; IMEI accepted as printed ({sale.imei1})"
    audit(db, user_id, "sale_created", "sale", sale.id, detail)
    refresh_statuses(db)
    db.commit()
    db.refresh(sale)
    return sale


def record_payment(
    db: Session,
    installment: Installment,
    amount: int,
    mode: str,
    user_id: int,
    *,
    proof_path: str,
    txn_ref: str = "",
    note: str = "",
) -> Payment:
    remaining = installment.amount - installment.paid_amount
    if amount <= 0 or amount > remaining:
        raise ValueError(f"Enter an amount up to ₹{remaining}.")
    if mode not in {"cash", "upi", "card"}:
        raise ValueError("Choose cash, UPI, or card.")
    if not proof_path:
        raise ValueError("Upload a payment screenshot or proof photo before recording.")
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
        proof_path=proof_path,
        txn_ref=(txn_ref or "").strip()[:80],
        note=(note or "").strip()[:500],
    )
    db.add(payment)
    audit(
        db,
        user_id,
        "payment_recorded",
        "installment",
        installment.id,
        f"₹{amount} via {mode}; proof={proof_path}; txn={payment.txn_ref or '-'}",
    )
    refresh_statuses(db)
    db.commit()
    db.refresh(payment)
    return payment


def payment_invoice_payload(payment: Payment) -> dict:
    sale = payment.sale
    customer = sale.customer
    installment = payment.installment
    plan = sale.plan
    received = sum(row.paid_amount for row in plan.installments) if plan else payment.amount
    balance = (plan.total_price - received) if plan else max(sale.sale_price - received, 0)
    return {
        "shop_name": "DeZora Mobile",
        "invoice_title": "Payment Receipt / Invoice",
        "receipt_no": payment.receipt_no,
        "received_on": payment.received_on.isoformat(),
        "amount": payment.amount,
        "mode": payment.mode,
        "txn_ref": payment.txn_ref,
        "note": payment.note,
        "proof_path": payment.proof_path,
        "proof_url": f"/uploads/{payment.proof_path}" if payment.proof_path else "",
        "customer": {
            "name": customer.name,
            "mobile": customer.mobile,
            "address": customer.address,
        },
        "sale": {
            "id": sale.id,
            "sale_date": sale.sale_date.isoformat(),
            "brand": sale.brand,
            "model": sale.model,
            "variant_color": sale.variant_color,
            "imei1": sale.imei1,
            "sale_price": sale.sale_price,
        },
        "installment": (
            {
                "number": installment.number,
                "due_date": installment.due_date.isoformat(),
                "amount": installment.amount,
                "paid_amount": installment.paid_amount,
                "label": "Down payment" if installment.number == 0 else f"EMI {installment.number}",
            }
            if installment
            else None
        ),
        "totals": {
            "sale_price": sale.sale_price,
            "received_till_now": received,
            "balance": balance,
        },
    }
