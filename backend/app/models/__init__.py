from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base


def utcnow() -> datetime:
    return datetime.utcnow()


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(200))
    failed_attempts: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class Customer(Base):
    __tablename__ = "customers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    mobile: Mapped[str] = mapped_column(String(15), unique=True, index=True)
    alternate_mobile: Mapped[str] = mapped_column(String(15), default="")
    address: Mapped[str] = mapped_column(Text, default="")
    pan: Mapped[str] = mapped_column(String(10), default="")
    aadhaar: Mapped[str] = mapped_column(String(12), default="")
    id_proof_ref: Mapped[str] = mapped_column(String(80), default="")
    reminder_consent: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    sales: Mapped[list["Sale"]] = relationship(back_populates="customer")


class Sale(Base):
    __tablename__ = "sales"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    sale_date: Mapped[date] = mapped_column(Date)
    brand: Mapped[str] = mapped_column(String(80))
    model: Mapped[str] = mapped_column(String(80))
    variant_color: Mapped[str] = mapped_column(String(80), default="")
    imei1: Mapped[str] = mapped_column(String(15), index=True)
    imei2: Mapped[str] = mapped_column(String(15), default="")
    sale_price: Mapped[int] = mapped_column(Integer)
    payment_type: Mapped[str] = mapped_column(String(20))
    voice_text: Mapped[str] = mapped_column(Text, default="")
    chat_log: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[Customer] = relationship(back_populates="sales")
    plan: Mapped["EmiPlan | None"] = relationship(back_populates="sale", uselist=False)
    payments: Mapped[list["Payment"]] = relationship(back_populates="sale")


class EmiPlan(Base):
    __tablename__ = "emi_plans"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"), unique=True)
    total_price: Mapped[int] = mapped_column(Integer)
    down_payment: Mapped[int] = mapped_column(Integer, default=0)
    emi_amount: Mapped[int] = mapped_column(Integer)
    number_of_emis: Mapped[int] = mapped_column(Integer)
    frequency: Mapped[str] = mapped_column(String(20), default="monthly")
    first_due_date: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), default="running")

    sale: Mapped[Sale] = relationship(back_populates="plan")
    installments: Mapped[list["Installment"]] = relationship(back_populates="plan")


class Installment(Base):
    __tablename__ = "installments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("emi_plans.id"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    due_date: Mapped[date] = mapped_column(Date, index=True)
    amount: Mapped[int] = mapped_column(Integer)
    paid_amount: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="upcoming")
    paid_on: Mapped[date | None] = mapped_column(Date, nullable=True)

    plan: Mapped[EmiPlan] = relationship(back_populates="installments")
    payments: Mapped[list["Payment"]] = relationship(back_populates="installment")
    notifications: Mapped[list["Notification"]] = relationship(back_populates="installment")


class Payment(Base):
    __tablename__ = "payments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id"), index=True)
    installment_id: Mapped[int | None] = mapped_column(ForeignKey("installments.id"), nullable=True)
    amount: Mapped[int] = mapped_column(Integer)
    mode: Mapped[str] = mapped_column(String(20))
    received_on: Mapped[date] = mapped_column(Date, index=True)
    receipt_no: Mapped[str] = mapped_column(String(30), unique=True)
    proof_path: Mapped[str] = mapped_column(String(260), default="")
    txn_ref: Mapped[str] = mapped_column(String(80), default="")
    note: Mapped[str] = mapped_column(Text, default="")

    sale: Mapped[Sale] = relationship(back_populates="payments")
    installment: Mapped[Installment | None] = relationship(back_populates="payments")


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (UniqueConstraint("installment_id", "channel", "scheduled_for", name="uq_reminder"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    installment_id: Mapped[int] = mapped_column(ForeignKey("installments.id"), index=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    channel: Mapped[str] = mapped_column(String(20))
    scheduled_for: Mapped[date] = mapped_column(Date)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    message: Mapped[str] = mapped_column(Text, default="")

    installment: Mapped[Installment] = relationship(back_populates="notifications")


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    supplier: Mapped[str] = mapped_column(String(160), default="")
    ordered_on: Mapped[date] = mapped_column(Date)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    units: Mapped[list["StockUnit"]] = relationship(back_populates="order")


class StockUnit(Base):
    __tablename__ = "stock_units"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    purchase_order_id: Mapped[int] = mapped_column(ForeignKey("purchase_orders.id"), index=True)
    brand: Mapped[str] = mapped_column(String(80))
    model: Mapped[str] = mapped_column(String(80))
    variant_color: Mapped[str] = mapped_column(String(80), default="")
    imei1: Mapped[str] = mapped_column(String(15), unique=True, index=True)
    imei2: Mapped[str] = mapped_column(String(15), default="")
    purchase_price: Mapped[int] = mapped_column(Integer, default=0)
    selling_price: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="in_stock", index=True)
    sale_id: Mapped[int | None] = mapped_column(ForeignKey("sales.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    order: Mapped[PurchaseOrder] = relationship(back_populates="units")
    sale: Mapped[Sale | None] = relationship()


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(80))
    entity: Mapped[str] = mapped_column(String(80))
    entity_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
