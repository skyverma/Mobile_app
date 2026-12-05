from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.db import get_db
from app.core.security import get_current_user
from app.models import User
from app.services.reports import period_bounds, statement_rows, statement_workbook

router = APIRouter(prefix="/api/reports", tags=["reports"])


def load_rows(
    period: str,
    anchor: date,
    start: date | None,
    end: date | None,
    db: Session,
) -> tuple[date, date, list[dict]]:
    try:
        start_date, end_date = period_bounds(period, anchor, start, end)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return start_date, end_date, statement_rows(db, start_date, end_date)


@router.get("")
def report(
    period: str = "monthly",
    anchor: date | None = None,
    start: date | None = None,
    end: date | None = None,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    if period not in {"daily", "weekly", "monthly", "custom"}:
        raise HTTPException(status_code=422, detail="Choose daily, weekly, monthly, or custom.")
    start_date, end_date, rows = load_rows(period, anchor or date.today(), start, end, db)
    return {
        "shop_name": settings.shop_name,
        "period": period,
        "start": start_date,
        "end": end_date,
        "received_total": sum(row["received"] for row in rows),
        "rows": rows,
    }


@router.get("/excel")
def excel(
    period: str = "monthly",
    anchor: date | None = None,
    start: date | None = None,
    end: date | None = None,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    if period not in {"daily", "weekly", "monthly", "custom"}:
        raise HTTPException(status_code=422, detail="Choose daily, weekly, monthly, or custom.")
    start_date, end_date, rows = load_rows(period, anchor or date.today(), start, end, db)
    content = statement_workbook(rows, settings.shop_name, start_date, end_date)
    filename = f"dezora-statement-{start_date.isoformat()}-to-{end_date.isoformat()}.xlsx"
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
