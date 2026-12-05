from datetime import date, timedelta
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models import Payment, Sale


def period_bounds(period: str, anchor: date, start: date | None, end: date | None) -> tuple[date, date]:
    if period == "custom":
        if start is None or end is None:
            raise ValueError("Choose a start and end date.")
        if start > end:
            raise ValueError("Start date must be before the end date.")
        return start, end
    if period == "weekly":
        start = anchor - timedelta(days=anchor.weekday())
        return start, start + timedelta(days=6)
    if period == "monthly":
        start = anchor.replace(day=1)
        if anchor.month == 12:
            next_month = date(anchor.year + 1, 1, 1)
        else:
            next_month = date(anchor.year, anchor.month + 1, 1)
        return start, next_month - timedelta(days=1)
    return anchor, anchor


def statement_rows(db: Session, start: date, end: date) -> list[dict]:
    sales = (
        db.query(Sale)
        .options(
            joinedload(Sale.customer),
            joinedload(Sale.plan),
            selectinload(Sale.payments).joinedload(Payment.installment),
        )
        .all()
    )
    rows = []
    for sale in sales:
        payments = sorted(sale.payments, key=lambda item: (item.received_on, item.id))
        balance = sale.sale_price
        for payment in payments:
            balance -= payment.amount
            if not (start <= payment.received_on <= end):
                continue
            label = sale.brand + " " + sale.model
            if sale.imei1:
                label += f" / {sale.imei1}"
            if payment.installment is not None and payment.installment.number > 0:
                detail = f"EMI {payment.installment.number}/{sale.plan.number_of_emis}"
                amount = payment.amount
            elif payment.installment is not None and payment.installment.number == 0:
                detail = "Down payment"
                amount = sale.sale_price
            else:
                detail = "Sale"
                amount = sale.sale_price
            rows.append(
                {
                    "date": payment.received_on,
                    "customer": sale.customer.name,
                    "model_imei": label,
                    "detail": detail,
                    "amount": amount,
                    "received": payment.amount,
                    "balance": balance,
                    "receipt_no": payment.receipt_no,
                }
            )
    rows.sort(key=lambda item: (item["date"], item["receipt_no"]))
    running = 0
    for row in rows:
        running += row["received"]
        row["running_total"] = running
    return rows


def statement_workbook(rows: list[dict], shop_name: str, start: date, end: date) -> bytes:
    book = Workbook()
    sheet = book.active
    sheet.title = "Statement"
    sheet["A1"] = shop_name
    sheet["A1"].font = Font(bold=True, size=16, color="2C3E50")
    sheet["A2"] = f"Statement {start.isoformat()} to {end.isoformat()}"
    headers = ["Date", "Customer", "Model / IMEI", "Detail", "Amount", "Received", "Balance", "Running total"]
    header_fill = PatternFill("solid", fgColor="FFBD59")
    for column, header in enumerate(headers, start=1):
        cell = sheet.cell(4, column, header)
        cell.font = Font(bold=True, color="333333")
        cell.fill = header_fill
    for offset, row in enumerate(rows):
        values = [
            row["date"].isoformat(),
            row["customer"],
            row["model_imei"],
            row["detail"],
            row["amount"],
            row["received"],
            row["balance"],
            row["running_total"],
        ]
        for column, value in enumerate(values, start=1):
            sheet.cell(5 + offset, column, value)
    total_row = 5 + len(rows)
    sheet.cell(total_row, 1, "Total")
    sheet.cell(total_row, 6, sum(row["received"] for row in rows))
    sheet.cell(total_row, 1).font = Font(bold=True)
    sheet.cell(total_row, 6).font = Font(bold=True)
    for column, width in enumerate([14, 22, 36, 18, 14, 14, 14, 16], start=1):
        sheet.column_dimensions[chr(64 + column)].width = width
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()
