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
    amounts = emi_plan(price - down_payment, emi_count, None)
    if not amounts or len(set(amounts)) != 1:
        return None
    return amounts[0]


def emi_plan(rest: int, months: int | None, monthly: int | None) -> list[int] | None:
    """Split the money left after the down payment.

    Months alone spreads that money across those months. A monthly amount alone
    keeps that payment until the money is gone. Both are kept when they fit;
    the last month takes whatever is left, or extra months are dropped when the
    two numbers would collect more than the price.
    """
    count = months if months and months > 0 else None
    each = monthly if monthly and monthly > 0 else None
    if rest <= 0 or (count is None and each is None):
        return None
    if count and each is None:
        if count > rest:
            return None
        base, extra = divmod(rest, count)
        return [base] * (count - 1) + [base + extra]
    if each and count is None:
        if each >= rest:
            return [rest]
        full, leftover = divmod(rest, each)
        return [each] * full + ([leftover] if leftover else [])
    assert count is not None and each is not None
    if each * count == rest:
        return [each] * count
    if each * count < rest:
        last = rest - each * (count - 1)
        if last <= 0:
            return None
        return [each] * (count - 1) + [last]
    if each >= rest:
        return [rest]
    full, leftover = divmod(rest, each)
    return [each] * full + ([leftover] if leftover else [])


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


EMI_GAPS = {"monthly": 1, "quarterly": 3, "half_yearly": 6, "yearly": 12}


def every_months(frequency: str) -> int:
    return EMI_GAPS.get(frequency or "monthly", 1)


def schedule_rows(
    sale_date: date,
    price: int,
    down_payment: int,
    emi_count: int,
    emi_amount: int = 0,
    frequency: str = "monthly",
) -> list[dict]:
    amounts = emi_plan(price - down_payment, emi_count or None, emi_amount or None)
    if not amounts:
        raise ValueError("Enter the months, the monthly amount, or both")
    step = every_months(frequency)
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
    for number, amount in enumerate(amounts, start=1):
        rows.append(
            {
                "number": number,
                "due_date": add_months(sale_date, number * step),
                "amount": amount,
                "paid_amount": 0,
                "status": "upcoming",
                "paid_on": None,
            }
        )
    return rows
