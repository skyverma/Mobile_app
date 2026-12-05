from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import User
from app.services.sales import create_sale, validate_sale
from app.services.voice_extract import extract_sale_fields

router = APIRouter(prefix="/api/sales", tags=["sales"])


class ExtractIn(BaseModel):
    text: str = Field(min_length=1)


class SaleIn(BaseModel):
    name: str
    mobile: str
    address: str = ""
    brand: str
    model: str
    variant_color: str = ""
    imei1: str
    imei2: str = ""
    sale_price: int
    down_payment: int = 0
    emi_count: int = 0
    payment_type: str
    voice_text: str = ""
    notes: str = ""
    reminder_consent: bool = True
    sale_date: date | None = None


@router.post("/extract")
def extract(body: ExtractIn, _user: User = Depends(get_current_user)):
    return extract_sale_fields(body.text)


@router.post("")
def save_sale(body: SaleIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    payload = body.model_dump()
    errors = validate_sale(db, payload)
    if errors:
        raise HTTPException(status_code=422, detail=errors)
    sale = create_sale(db, payload, user.id)
    return {"id": sale.id, "customer_name": sale.customer.name, "sale_price": sale.sale_price}
