from datetime import date

from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.models import PurchaseOrder, Sale, StockUnit
from app.services.emi_schedule import imei_is_valid
from app.services.sales import audit


def digits(value: object) -> str:
    return "".join(ch for ch in str(value or "") if ch.isdigit())[:15]


def find_unit(db: Session, imei: str) -> StockUnit | None:
    cleaned = digits(imei)
    if len(cleaned) != 15:
        return None
    return (
        db.query(StockUnit)
        .filter(or_(StockUnit.imei1 == cleaned, StockUnit.imei2 == cleaned))
        .one_or_none()
    )


def unit_card(unit: StockUnit) -> dict:
    customer = ""
    if unit.sale is not None and unit.sale.customer is not None:
        customer = unit.sale.customer.name
    return {
        "id": unit.id,
        "brand": unit.brand,
        "model": unit.model,
        "variant_color": unit.variant_color,
        "imei1": unit.imei1,
        "imei2": unit.imei2,
        "purchase_price": unit.purchase_price,
        "selling_price": unit.selling_price,
        "status": unit.status,
        "supplier": unit.order.supplier if unit.order is not None else "",
        "ordered_on": unit.order.ordered_on if unit.order is not None else unit.created_at.date(),
        "customer_name": customer,
    }


def list_stock(db: Session) -> dict:
    units = (
        db.query(StockUnit)
        .options(
            joinedload(StockUnit.order),
            joinedload(StockUnit.sale).joinedload(Sale.customer),
        )
        .order_by(StockUnit.id.desc())
        .all()
    )
    cards = [unit_card(unit) for unit in units]
    return {
        "in_stock": sum(1 for card in cards if card["status"] == "in_stock"),
        "sold": sum(1 for card in cards if card["status"] == "sold"),
        "units": cards,
    }


def _check_imei(errors: list[str], field: str, value: str, accept_printed: bool, required: bool) -> str:
    if not value and not required:
        return ""
    if len(value) != 15:
        errors.append(f"{field} must be 15 digits.")
        return value
    if not imei_is_valid(value) and not accept_printed:
        errors.append(f"{field} check digit does not match. Tick accept printed IMEI if the box shows this number.")
    return value


def create_order(db: Session, payload: dict, user_id: int) -> PurchaseOrder:
    rows = payload.get("units") or []
    if not rows:
        raise ValueError("Add at least one phone.")
    accept_printed = bool(payload.get("accept_printed_imei"))
    errors: list[str] = []
    cleaned = []
    seen: set[str] = set()
    for index, row in enumerate(rows, start=1):
        brand = str(row.get("brand") or "").strip()
        model = str(row.get("model") or "").strip()
        imei1 = digits(row.get("imei1"))
        imei2 = digits(row.get("imei2"))
        label = f"Phone {index}"
        if not brand:
            errors.append(f"{label}: enter the brand.")
        if not model:
            errors.append(f"{label}: enter the model.")
        imei1 = _check_imei(errors, f"{label} IMEI", imei1, accept_printed, required=True)
        if imei2:
            imei2 = _check_imei(errors, f"{label} IMEI 2", imei2, accept_printed, required=False)
        if imei1 and imei2 and imei1 == imei2:
            errors.append(f"{label}: the two IMEI numbers must be different.")
        cost = int(row.get("purchase_price") or 0)
        selling = int(row.get("selling_price") or 0)
        if cost < 0 or selling < 0:
            errors.append(f"{label}: price cannot be negative.")
        for value in (imei1, imei2):
            if not value:
                continue
            if value in seen:
                errors.append(f"{label}: IMEI {value} is repeated in this purchase.")
            seen.add(value)
        cleaned.append(
            {
                "brand": brand,
                "model": model,
                "variant_color": str(row.get("variant_color") or "").strip(),
                "imei1": imei1,
                "imei2": imei2,
                "purchase_price": cost,
                "selling_price": selling,
            }
        )
    if seen:
        taken_stock = db.query(StockUnit).filter(or_(StockUnit.imei1.in_(seen), StockUnit.imei2.in_(seen))).first()
        if taken_stock:
            errors.append(f"IMEI {taken_stock.imei1} is already in shop stock.")
        taken_sale = db.query(Sale).filter(or_(Sale.imei1.in_(seen), Sale.imei2.in_(seen))).first()
        if taken_sale:
            errors.append(f"IMEI {taken_sale.imei1} is already on a sale.")
    if errors:
        raise ValueError(errors[0])

    order = PurchaseOrder(
        supplier=str(payload.get("supplier") or "").strip(),
        ordered_on=payload.get("ordered_on") or date.today(),
        notes=str(payload.get("notes") or "").strip(),
    )
    db.add(order)
    db.flush()
    for row in cleaned:
        db.add(StockUnit(purchase_order_id=order.id, status="in_stock", **row))
    count = len(cleaned)
    audit(db, user_id, "purchase_created", "purchase_order", order.id, f"{count} phone{'s' if count != 1 else ''}")
    db.commit()
    db.refresh(order)
    return order


def remove_unit(db: Session, unit_id: int, user_id: int) -> None:
    unit = db.get(StockUnit, unit_id)
    if unit is None:
        raise ValueError("That phone is not in stock.")
    if unit.status != "in_stock":
        raise ValueError("This phone is already sold.")
    order_id = unit.purchase_order_id
    label = f"{unit.brand} {unit.model} {unit.imei1}"
    db.delete(unit)
    db.flush()
    if db.query(StockUnit).filter(StockUnit.purchase_order_id == order_id).count() == 0:
        order = db.get(PurchaseOrder, order_id)
        if order is not None:
            db.delete(order)
    audit(db, user_id, "stock_removed", "stock_unit", unit_id, label)
    db.commit()
