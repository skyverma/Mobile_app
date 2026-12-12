from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import User
from app.services.inventory import create_order, find_unit, list_stock, remove_unit

router = APIRouter(prefix="/api/inventory", tags=["inventory"])


class UnitIn(BaseModel):
    brand: str
    model: str
    variant_color: str = ""
    imei1: str
    imei2: str = ""
    purchase_price: int = 0
    selling_price: int = 0


class OrderIn(BaseModel):
    supplier: str = ""
    ordered_on: date | None = None
    notes: str = ""
    accept_printed_imei: bool = False
    units: list[UnitIn] = Field(default_factory=list)


@router.get("")
def stock(db: Session = Depends(get_db), _user=Depends(get_current_user)):
    return list_stock(db)


@router.get("/lookup")
def lookup(imei: str, db: Session = Depends(get_db), _user=Depends(get_current_user)):
    unit = find_unit(db, imei)
    if unit is None:
        return {"found": False}
    return {
        "found": True,
        "status": unit.status,
        "brand": unit.brand,
        "model": unit.model,
        "variant_color": unit.variant_color,
        "imei1": unit.imei1,
        "imei2": unit.imei2,
        "selling_price": unit.selling_price,
        "purchase_price": unit.purchase_price,
    }


@router.post("/orders")
def save_order(body: OrderIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    try:
        order = create_order(db, body.model_dump(), user.id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"id": order.id, "phones": len(body.units)}


@router.delete("/units/{unit_id}")
def delete_unit(unit_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    try:
        remove_unit(db, unit_id, user.id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"ok": True}
