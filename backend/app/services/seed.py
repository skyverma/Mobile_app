from datetime import date

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import hash_password
from app.models import Customer, User
from app.services.sales import create_sale


SAMPLE_VOICE = (
    "Rohit Kumar ko Samsung A35 becha, IMEI 356938035643809, "
    "pachaas hazaar, 5000 advance, 9 EMI"
)


def seed(db: Session) -> None:
    user = db.query(User).filter(User.username == settings.owner_username).one_or_none()
    if user is None:
        db.add(
            User(
                username=settings.owner_username,
                password_hash=hash_password(settings.owner_password),
            )
        )
        db.commit()
        user = db.query(User).filter(User.username == settings.owner_username).one()

    if db.query(Customer).filter(Customer.mobile == "9876543210").one_or_none():
        return

    create_sale(
        db,
        {
            "name": "Rohit Kumar",
            "mobile": "9876543210",
            "address": "Abohar, Punjab",
            "brand": "Samsung",
            "model": "A35",
            "variant_color": "Black",
            "imei1": "356938035643809",
            "imei2": "",
            "sale_price": 50000,
            "down_payment": 5000,
            "emi_count": 9,
            "payment_type": "emi",
            "voice_text": SAMPLE_VOICE,
            "notes": "Sample sale from the roadmap",
            "reminder_consent": True,
            "sale_date": date(2026, 12, 4),
        },
        user.id,
    )
