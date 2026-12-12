from contextlib import asynccontextmanager
from pathlib import Path
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.core.config import settings
from app.core.db import Base, SessionLocal, engine
from app.core.migrate import ensure_customer_id_columns, ensure_emi_frequency_column, ensure_payment_proof_columns, ensure_sale_chat_column
from app.routers import auth, customers, dashboard, emi, inventory, reports, sales
from app.services.reminders import refresh_statuses
from app.services.seed import seed

UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
(UPLOAD_DIR / "proofs").mkdir(parents=True, exist_ok=True)
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
PUBLIC_ORIGIN = "https://ledgo.dezoratechnologies.com"


def run_morning_job() -> None:
    db = SessionLocal()
    try:
        refresh_statuses(db)
        db.commit()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_payment_proof_columns(engine)
    ensure_sale_chat_column(engine)
    ensure_emi_frequency_column(engine)
    ensure_customer_id_columns(engine)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    (UPLOAD_DIR / "proofs").mkdir(parents=True, exist_ok=True)
    db = SessionLocal()
    try:
        seed(db)
        refresh_statuses(db)
        db.commit()
    finally:
        db.close()
    scheduler = BackgroundScheduler(timezone=ZoneInfo("Asia/Kolkata"))
    scheduler.add_job(run_morning_job, "cron", hour=9, minute=0, id="emi-reminders")
    scheduler.start()
    yield
    scheduler.shutdown(wait=False)


app = FastAPI(title=settings.shop_name, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", PUBLIC_ORIGIN],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(sales.router)
app.include_router(emi.router)
app.include_router(customers.router)
app.include_router(reports.router)
app.include_router(inventory.router)
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


@app.get("/api/health")
def health():
    return {"ok": True, "shop_name": settings.shop_name, "public_url": PUBLIC_ORIGIN}


def _site_file(full_path: str) -> Path | None:
    root = DIST.resolve()
    if not root.is_dir():
        return None
    index = root / "index.html"
    if not full_path:
        return index if index.is_file() else None
    candidate = (root / full_path).resolve()
    if candidate != root and root not in candidate.parents:
        return index if index.is_file() else None
    if candidate.is_file():
        return candidate
    return index if index.is_file() else None


@app.get("/{full_path:path}")
def site(full_path: str):
    target = _site_file(full_path)
    if target is None:
        raise HTTPException(status_code=404, detail="The shop site is not built yet.")
    return FileResponse(target)
