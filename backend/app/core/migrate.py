"""Lightweight SQLite column adds for existing DeZora DBs."""

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine


def ensure_payment_proof_columns(engine: Engine) -> None:
    inspector = inspect(engine)
    if "payments" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("payments")}
    alters = []
    if "proof_path" not in existing:
        alters.append("ALTER TABLE payments ADD COLUMN proof_path VARCHAR(260) DEFAULT ''")
    if "txn_ref" not in existing:
        alters.append("ALTER TABLE payments ADD COLUMN txn_ref VARCHAR(80) DEFAULT ''")
    if "note" not in existing:
        alters.append("ALTER TABLE payments ADD COLUMN note TEXT DEFAULT ''")
    if not alters:
        return
    with engine.begin() as conn:
        for statement in alters:
            conn.execute(text(statement))


def ensure_emi_frequency_column(engine: Engine) -> None:
    inspector = inspect(engine)
    if "emi_plans" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("emi_plans")}
    if "frequency" in existing:
        return
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE emi_plans ADD COLUMN frequency VARCHAR(20) DEFAULT 'monthly'"))


def ensure_customer_id_columns(engine: Engine) -> None:
    inspector = inspect(engine)
    if "customers" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("customers")}
    alters = []
    if "pan" not in existing:
        alters.append("ALTER TABLE customers ADD COLUMN pan VARCHAR(10) DEFAULT ''")
    if "aadhaar" not in existing:
        alters.append("ALTER TABLE customers ADD COLUMN aadhaar VARCHAR(12) DEFAULT ''")
    if not alters:
        return
    with engine.begin() as conn:
        for statement in alters:
            conn.execute(text(statement))


def ensure_sale_chat_column(engine: Engine) -> None:
    inspector = inspect(engine)
    if "sales" not in inspector.get_table_names():
        return
    existing = {col["name"] for col in inspector.get_columns("sales")}
    if "chat_log" in existing:
        return
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE sales ADD COLUMN chat_log TEXT DEFAULT ''"))
