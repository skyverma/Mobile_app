import calendar
from datetime import date, timedelta


def add_months(start: date, months: int) -> date:
    month_index = start.month - 1 + months
    year = start.year + month_index // 12
    month = month_index % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def imei_is_valid(imei: str) -> bool:
    if len(imei) != 15 or not imei.isdigit():
        return False
    total = 0
    for index, digit in enumerate(reversed(imei)):
        value = int(digit)
        if index % 2 == 1:
            value *= 2
            if value > 9:
                value -= 9
        total += value
    return total % 10 == 0


def imei_check(imei: str) -> str:
    """Why an IMEI cannot be saved. Empty string means it passes."""
    digits = "".join(ch for ch in imei if ch.isdigit())
    if not digits:
        return "missing"
    if len(digits) != 15:
        return "length"
    if not imei_is_valid(digits):
        return "check"
    return "ok"


def mobile_is_valid(mobile: str) -> bool:
    return len(mobile) == 10 and mobile.isdigit() and mobile[0] in "6789"


def emi_amount_for(price: int, down_payment: int, emi_count: int) -> int | None:
    if emi_count < 1 or down_payment < 0 or down_payment > price:
        return None
    remaining = price - down_payment
    if remaining % emi_count != 0:
        return None
    return remaining // emi_count


def classify_installment(amount: int, paid_amount: int, due_date: date, today: date) -> str:
    if amount <= 0 or paid_amount >= amount:
        return "paid"
    if paid_amount > 0:
        return "partial"
    if due_date < today:
        return "overdue"
    if due_date <= today + timedelta(days=2):
        return "due"
    return "upcoming"


def schedule_rows(sale_date: date, price: int, down_payment: int, emi_count: int) -> list[dict]:
    amount = emi_amount_for(price, down_payment, emi_count)
    if amount is None:
        raise ValueError("Down payment plus EMIs must equal the sale price")
    rows = []
    if down_payment > 0:
        rows.append(
            {
                "number": 0,
                "due_date": sale_date,
                "amount": down_payment,
                "paid_amount": down_payment,
                "status": "paid",
                "paid_on": sale_date,
            }
        )
    for number in range(1, emi_count + 1):
        rows.append(
            {
                "number": number,
                "due_date": add_months(sale_date, number),
                "amount": amount,
                "paid_amount": 0,
                "status": "upcoming",
                "paid_on": None,
            }
        )
    return rows
