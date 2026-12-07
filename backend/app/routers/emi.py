from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import EmiPlan, Installment, Notification, Payment, Sale, User
from app.services.reminders import mark_reminder_sent, reminder_message, whatsapp_url
from app.services.sales import audit, payment_invoice_payload, record_payment

router = APIRouter(prefix="/api/emi", tags=["emi"])

UPLOAD_ROOT = Path(__file__).resolve().parents[2] / "uploads" / "proofs"
ALLOWED_PROOF = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".pdf"}


def _last_reminded(db: Session, installment_id: int) -> str | None:
    row = (
        db.query(Notification)
        .filter(
            Notification.installment_id == installment_id,
            Notification.channel == "wa.me",
            Notification.status == "sent",
        )
        .order_by(Notification.sent_at.desc())
        .first()
    )
    if row is None or row.sent_at is None:
        return None
    return row.sent_at.isoformat()


def plan_payload(plan: EmiPlan, db: Session) -> dict:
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
        "frequency": plan.frequency or "monthly",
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
                "last_reminded_at": _last_reminded(db, row.id),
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


def _invoice_html(payload: dict) -> str:
    installment = payload.get("installment") or {}
    proof = (
        f'<p><img src="{payload["proof_url"]}" alt="Payment proof" '
        f'style="max-width:280px;border:1px solid #ddd;border-radius:8px"/></p>'
        if payload.get("proof_url")
        else ""
    )
    return f"""<!doctype html>
<html><head><meta charset="utf-8"/><title>{payload['receipt_no']}</title>
<style>
body{{font-family:Segoe UI,Arial,sans-serif;margin:32px;color:#102a43}}
.card{{max-width:720px;margin:auto;border:1px solid #d9e2ec;border-radius:16px;padding:28px}}
h1{{margin:0 0 4px;font-size:28px}} .muted{{color:#627d98}} table{{width:100%;border-collapse:collapse;margin-top:16px}}
td,th{{padding:8px 0;border-bottom:1px solid #f0f4f8;text-align:left}} .right{{text-align:right}}
@media print{{button{{display:none}}}}
</style></head><body>
<div class="card">
  <button onclick="window.print()">Print / Save PDF</button>
  <h1>{payload['shop_name']}</h1>
  <p class="muted">{payload['invoice_title']}</p>
  <table>
    <tr><th>Receipt</th><td class="right">{payload['receipt_no']}</td></tr>
    <tr><th>Date</th><td class="right">{payload['received_on']}</td></tr>
    <tr><th>Customer</th><td class="right">{payload['customer']['name']} ({payload['customer']['mobile']})</td></tr>
    <tr><th>Phone</th><td class="right">{payload['sale']['brand']} {payload['sale']['model']} · IMEI {payload['sale']['imei1']}</td></tr>
    <tr><th>Installment</th><td class="right">{installment.get('label','—')}</td></tr>
    <tr><th>Mode</th><td class="right">{payload['mode'].upper()} {('· '+payload['txn_ref']) if payload.get('txn_ref') else ''}</td></tr>
    <tr><th>Amount received</th><td class="right"><strong>₹{payload['amount']:,}</strong></td></tr>
    <tr><th>Sale price</th><td class="right">₹{payload['totals']['sale_price']:,}</td></tr>
    <tr><th>Total received</th><td class="right">₹{payload['totals']['received_till_now']:,}</td></tr>
    <tr><th>Balance</th><td class="right">₹{payload['totals']['balance']:,}</td></tr>
  </table>
  <p class="muted">{payload.get('note') or ''}</p>
  {proof}
  <p class="muted">WhatsApp reminders do not mark payment. This receipt is issued only after proof was saved.</p>
</div></body></html>"""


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
    return [plan_payload(plan, db) for plan in plans]


@router.post("/installments/{installment_id}/pay")
async def pay(
    installment_id: int,
    amount: int = Form(...),
    mode: str = Form(...),
    txn_ref: str = Form(""),
    note: str = Form(""),
    proof: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    installment = (
        db.query(Installment)
        .options(
            joinedload(Installment.plan)
            .joinedload(EmiPlan.sale)
            .joinedload(Sale.customer),
            joinedload(Installment.plan).selectinload(EmiPlan.installments),
        )
        .filter(Installment.id == installment_id)
        .one_or_none()
    )
    if installment is None:
        raise HTTPException(status_code=404, detail="Installment not found.")

    filename = proof.filename or "proof.jpg"
    suffix = Path(filename).suffix.lower() or ".jpg"
    if suffix not in ALLOWED_PROOF:
        raise HTTPException(status_code=422, detail="Proof must be an image (jpg/png/webp) or PDF.")
    content = await proof.read()
    if not content:
        raise HTTPException(status_code=422, detail="Proof file is empty.")
    if len(content) > 8 * 1024 * 1024:
        raise HTTPException(status_code=422, detail="Proof file must be under 8 MB.")

    UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
    stored_name = f"{installment_id}_{uuid4().hex}{suffix}"
    dest = UPLOAD_ROOT / stored_name
    dest.write_bytes(content)
    relative = f"proofs/{stored_name}"

    try:
        payment = record_payment(
            db,
            installment,
            amount,
            mode,
            user.id,
            proof_path=relative,
            txn_ref=txn_ref,
            note=note,
        )
    except ValueError as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    invoice = payment_invoice_payload(payment)
    return {
        "receipt_no": payment.receipt_no,
        "amount": payment.amount,
        "invoice": invoice,
        "invoice_url": f"/api/emi/payments/{payment.receipt_no}/invoice",
    }


@router.get("/payments/{receipt_no}/invoice")
def invoice(
    receipt_no: str,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    payment = (
        db.query(Payment)
        .options(
            joinedload(Payment.sale).joinedload(Sale.customer),
            joinedload(Payment.sale).joinedload(Sale.plan).selectinload(EmiPlan.installments),
            joinedload(Payment.installment),
        )
        .filter(Payment.receipt_no == receipt_no)
        .one_or_none()
    )
    if payment is None:
        raise HTTPException(status_code=404, detail="Receipt not found.")
    return payment_invoice_payload(payment)


@router.get("/payments/{receipt_no}/invoice.html", response_class=HTMLResponse)
def invoice_html(
    receipt_no: str,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    payment = (
        db.query(Payment)
        .options(
            joinedload(Payment.sale).joinedload(Sale.customer),
            joinedload(Payment.sale).joinedload(Sale.plan).selectinload(EmiPlan.installments),
            joinedload(Payment.installment),
        )
        .filter(Payment.receipt_no == receipt_no)
        .one_or_none()
    )
    if payment is None:
        raise HTTPException(status_code=404, detail="Receipt not found.")
    return HTMLResponse(_invoice_html(payment_invoice_payload(payment)))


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
    # Reminder only — never marks money as received.
    row = mark_reminder_sent(db, installment)
    audit(db, user.id, "reminder_sent", "installment", installment.id, row.channel)
    db.commit()
    return {
        "ok": True,
        "recorded_payment": False,
        "wa_url": whatsapp_url(installment.plan.sale.customer.mobile, row.message),
        "note": "WhatsApp reminder sent. Payment stays unpaid until you record it with proof.",
    }
