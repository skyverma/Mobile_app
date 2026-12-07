import json
from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import User
from app.services.ai_extract import fill_from_images, fill_sale_fields
from app.services.sales import create_sale, validate_sale
from app.services.sheet_import import image_format, parse_csv, parse_xlsx

router = APIRouter(prefix="/api/sales", tags=["sales"])


class ExtractIn(BaseModel):
    text: str = Field(min_length=1)
    language: str = "hi"
    current: dict = Field(default_factory=dict)
    focus: str = ""
    model: str = ""


class ChatTurnIn(BaseModel):
    role: str = "you"
    text: str = ""


class SaleIn(BaseModel):
    name: str
    mobile: str
    address: str = ""
    pan: str = ""
    aadhaar: str = ""
    brand: str
    model: str
    variant_color: str = ""
    imei1: str
    imei2: str = ""
    sale_price: int
    down_payment: int = 0
    emi_count: int = 0
    emi_amount: int = 0
    emi_frequency: str = "monthly"
    payment_type: str
    voice_text: str = ""
    chat: list[ChatTurnIn] = Field(default_factory=list)
    notes: str = ""
    reminder_consent: bool = True
    accept_printed_imei: bool = False
    sale_date: date | None = None


@router.post("/extract")
def extract(body: ExtractIn, _user: User = Depends(get_current_user)):
    language = "en" if body.language == "en" else "hi"
    return fill_sale_fields(body.text, language, body.current or None, body.focus or None, body.model or None)


@router.post("/extract-image")
async def extract_image(
    files: list[UploadFile] = File(...),
    language: str = Form("hi"),
    current: str = Form(""),
    model: str = Form(""),
    prompt: str = Form(""),
    focus: str = Form(""),
    _user: User = Depends(get_current_user),
):
    if not files or len(files) > 4:
        raise HTTPException(status_code=400, detail="Add 1 to 4 photos.")
    images: list[tuple[str, bytes]] = []
    try:
        for upload in files:
            data = await upload.read()
            if len(data) > 6_000_000:
                raise HTTPException(status_code=400, detail="Each photo must be under 6 MB.")
            fmt = image_format(data)
            if not fmt:
                raise HTTPException(status_code=400, detail="Use a JPG, PNG, or WEBP photo.")
            images.append((fmt, data))
        current_fields = {}
        if current.strip():
            try:
                loaded = json.loads(current)
                if isinstance(loaded, dict):
                    current_fields = loaded
            except json.JSONDecodeError:
                current_fields = {}
        try:
            return fill_from_images(
                images,
                "en" if language == "en" else "hi",
                current_fields or None,
                model or None,
                prompt,
                focus or None,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail="The photo could not be read. Type the missing fields.") from exc
    finally:
        images.clear()
        for upload in files:
            await upload.close()


@router.post("/extract-sheet")
async def extract_sheet(file: UploadFile = File(...), _user: User = Depends(get_current_user)):
    try:
        data = await file.read()
        if len(data) > 2_000_000:
            raise HTTPException(status_code=400, detail="The file must be under 2 MB.")
        name = (file.filename or "").lower()
        try:
            if name.endswith(".csv"):
                rows = parse_csv(data)
            elif name.endswith(".xlsx"):
                rows = parse_xlsx(data)
            else:
                raise HTTPException(status_code=400, detail="Use a .csv or .xlsx file.")
        except HTTPException:
            raise
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=400, detail="That file could not be read. Save it as CSV or .xlsx.") from exc
        return {"rows": rows}
    finally:
        await file.close()


@router.post("")
def save_sale(body: SaleIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    payload = body.model_dump()
    errors = validate_sale(db, payload)
    if errors:
        raise HTTPException(status_code=422, detail=errors)
    sale = create_sale(db, payload, user.id)
    return {"id": sale.id, "customer_name": sale.customer.name, "sale_price": sale.sale_price}
