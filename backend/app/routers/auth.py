from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.security import create_token, get_current_user, verify_password
from app.models import User
from app.services.sales import audit

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginIn(BaseModel):
    username: str
    password: str


def token_payload(user: User) -> dict:
    return {
        "access_token": create_token(user.username, user.token_version),
        "token_type": "bearer",
        "expires_in": settings.access_token_expire_minutes * 60,
        "shop_name": settings.shop_name,
        "username": user.username,
    }


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == body.username.strip()).one_or_none()
    if user is None:
        raise HTTPException(status_code=401, detail="Wrong username or password.")
    now = datetime.utcnow()
    if user.locked_until and user.locked_until > now:
        raise HTTPException(status_code=429, detail="Too many attempts. Try again in a few minutes.")
    if not verify_password(body.password, user.password_hash):
        user.failed_attempts += 1
        if user.failed_attempts >= settings.max_login_attempts:
            user.locked_until = now + timedelta(minutes=settings.lockout_minutes)
            user.failed_attempts = 0
            audit(db, user.id, "login_locked", "user", user.id, "Locked after failed attempts")
        else:
            audit(db, user.id, "login_failed", "user", user.id, "Wrong password")
        db.commit()
        raise HTTPException(status_code=401, detail="Wrong username or password.")
    user.failed_attempts = 0
    user.locked_until = None
    audit(db, user.id, "login_success", "user", user.id, "Owner signed in")
    db.commit()
    return token_payload(user)


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"username": user.username, "shop_name": settings.shop_name}


@router.post("/refresh")
def refresh(user: User = Depends(get_current_user)):
    return token_payload(user)


@router.post("/logout-all")
def logout_all(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.token_version += 1
    audit(db, user.id, "logout_all", "user", user.id, "Signed out every device")
    db.commit()
    return {"ok": True}
