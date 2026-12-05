from contextlib import asynccontextmanager
from zoneinfo import ZoneInfo

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.db import Base, SessionLocal, engine
from app.routers import auth, customers, dashboard, emi, reports, sales
from app.services.reminders import refresh_statuses
from app.services.seed import seed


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
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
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


@app.get("/api/health")
def health():
    return {"ok": True, "shop_name": settings.shop_name}
