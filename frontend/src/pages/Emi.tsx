import { FormEvent, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { StatusPill } from "../components/StatusPill";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr, prettyDate } from "../lib/format";

type Installment = {
  id: number;
  number: number;
  due_date: string;
  amount: number;
  paid_amount: number;
  status: string;
  wa_url: string;
  last_reminded_at?: string | null;
};

type Plan = {
  id: number;
  status: string;
  total_price: number;
  emi_amount: number;
  number_of_emis: number;
  frequency?: string;
  received: number;
  balance: number;
  sale: { customer_name: string; mobile: string; brand: string; model: string; imei1: string; consent: boolean };
  installments: Installment[];
};

type Invoice = {
  shop_name: string;
  invoice_title: string;
  receipt_no: string;
  received_on: string;
  amount: number;
  mode: string;
  txn_ref: string;
  note: string;
  proof_url: string;
  customer: { name: string; mobile: string; address: string };
  sale: { brand: string; model: string; imei1: string; sale_price: number };
  installment: { label: string; due_date: string; amount: number } | null;
  totals: { sale_price: number; received_till_now: number; balance: number };
};

type PayTarget = {
  planId: number;
  installment: Installment;
  customerName: string;
};

const BASE = import.meta.env.VITE_API_URL ?? "";

function planSummary(plan: Plan) {
  const amounts = plan.installments.filter((row) => row.number > 0).map((row) => row.amount);
  const gap = plan.frequency === "quarterly"
    ? "quarterly"
    : plan.frequency === "half_yearly"
      ? "every 6 months"
      : plan.frequency === "yearly"
        ? "yearly"
        : "monthly";
  if (!amounts.length) return `${plan.number_of_emis} ${gap} EMIs`;
  const regular = amounts[0];
  const last = amounts[amounts.length - 1];
  if (amounts.every((item) => item === regular)) return `${amounts.length} ${gap} EMIs of ${inr(regular)}`;
  const same = amounts.filter((item) => item === regular).length;
  if (same === amounts.length - 1) return `${same} ${gap} EMIs of ${inr(regular)}, then ${inr(last)}`;
  return `${amounts.length} ${gap} EMIs adding up to ${inr(amounts.reduce((sum, item) => sum + item, 0))}`;
}

export function EmiPage() {
  const { token } = useAuth();
  const location = useLocation();
  const saved = (location.state as { saved?: string } | null)?.saved;
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [payFor, setPayFor] = useState<PayTarget | null>(null);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("upi");
  const [txnRef, setTxnRef] = useState("");
  const [note, setNote] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [invoice, setInvoice] = useState<Invoice | null>(null);

  const proofPreview = useMemo(() => (proof ? URL.createObjectURL(proof) : ""), [proof]);

  async function load() {
    const rows = await api<Plan[]>("/api/emi", {}, token);
    setPlans(rows);
  }

  useEffect(() => {
    load().catch(() => setError("Could not load EMI plans."));
  }, [token]);

  useEffect(() => {
    return () => {
      if (proofPreview) URL.revokeObjectURL(proofPreview);
    };
  }, [proofPreview]);

  function openRecord(plan: Plan, installment: Installment) {
    setError("");
    setInfo("");
    setPayFor({ planId: plan.id, installment, customerName: plan.sale.customer_name });
    setAmount(String(installment.amount - installment.paid_amount));
    setMode("upi");
    setTxnRef("");
    setNote("");
    setProof(null);
  }

  async function takePayment(event: FormEvent) {
    event.preventDefault();
    if (!payFor) return;
    if (!proof) {
      setError("Upload the payment screenshot / proof photo. WhatsApp alone is not enough.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append("amount", String(Number(amount)));
      body.append("mode", mode);
      body.append("txn_ref", txnRef);
      body.append("note", note);
      body.append("proof", proof);
      const result = await api<{ receipt_no: string; invoice: Invoice }>(
        `/api/emi/installments/${payFor.installment.id}/pay`,
        { method: "POST", body },
        token,
      );
      setPayFor(null);
      setProof(null);
      setInvoice(result.invoice);
      setInfo(`Payment saved with proof. Invoice ${result.receipt_no} ready.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? String(err.detail) : "Payment was not saved.");
    } finally {
      setSaving(false);
    }
  }

  async function remind(installment: Installment) {
    if (!installment.wa_url) return;
    setError("");
    setInfo("Opening WhatsApp reminder only — this does not mark money as received.");
    window.open(installment.wa_url, "_blank", "noopener");
    await api(`/api/emi/installments/${installment.id}/remind`, { method: "POST" }, token).catch(() => undefined);
    await load().catch(() => undefined);
  }

  function printInvoice() {
    if (!invoice) return;
    const proofImg = invoice.proof_url
      ? `<p><img src="${BASE}${invoice.proof_url}" alt="Payment proof" style="max-width:280px;border:1px solid #ddd;border-radius:8px"/></p>`
      : "";
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>${invoice.receipt_no}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:32px;color:#102a43}
.card{max-width:720px;margin:auto;border:1px solid #d9e2ec;border-radius:16px;padding:28px}
h1{margin:0 0 4px;font-size:28px}.muted{color:#627d98}table{width:100%;border-collapse:collapse;margin-top:16px}
td,th{padding:8px 0;border-bottom:1px solid #f0f4f8;text-align:left}.right{text-align:right}
@media print{button{display:none}}</style></head><body>
<div class="card"><button onclick="window.print()">Print / Save PDF</button>
<h1>${invoice.shop_name}</h1><p class="muted">${invoice.invoice_title}</p>
<table>
<tr><th>Receipt</th><td class="right">${invoice.receipt_no}</td></tr>
<tr><th>Date</th><td class="right">${prettyDate(invoice.received_on)}</td></tr>
<tr><th>Customer</th><td class="right">${invoice.customer.name} (${invoice.customer.mobile})</td></tr>
<tr><th>Phone</th><td class="right">${invoice.sale.brand} ${invoice.sale.model} · IMEI ${invoice.sale.imei1}</td></tr>
<tr><th>Installment</th><td class="right">${invoice.installment?.label ?? "—"}</td></tr>
<tr><th>Mode</th><td class="right">${invoice.mode.toUpperCase()}${invoice.txn_ref ? " · " + invoice.txn_ref : ""}</td></tr>
<tr><th>Amount received</th><td class="right"><strong>${inr(invoice.amount)}</strong></td></tr>
<tr><th>Sale price</th><td class="right">${inr(invoice.totals.sale_price)}</td></tr>
<tr><th>Total received</th><td class="right">${inr(invoice.totals.received_till_now)}</td></tr>
<tr><th>Balance</th><td class="right">${inr(invoice.totals.balance)}</td></tr>
</table>
<p class="muted">${invoice.note || ""}</p>${proofImg}
<p class="muted">WhatsApp reminders do not mark payment. This receipt is issued only after proof was saved.</p>
</div></body></html>`;
    const popup = window.open("", "_blank", "noopener,width=840,height=900");
    if (!popup) return;
    popup.document.write(html);
    popup.document.close();
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-trinity-blue">Collections</p>
        <h1 className="text-3xl font-bold text-trinity-navy">EMI tracker</h1>
        <p className="mt-1 text-sm text-trinity-muted">
          WhatsApp only reminds. Record payment only after money is received — with screenshot proof — then print the invoice.
        </p>
      </div>
      {saved && <p className="rounded-2xl bg-trinity-green/15 px-4 py-3 text-sm font-semibold text-[#1e8f5a]">Saved {saved}</p>}
      {info && <p className="rounded-2xl bg-trinity-blue/10 px-4 py-3 text-sm text-[#1d5fa8]">{info}</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {plans.length === 0 && <p className="text-trinity-muted">No EMI sales yet.</p>}

      {plans.map((plan) => {
        const width = Math.min(100, Math.round((plan.received / plan.total_price) * 100));
        return (
          <article key={plan.id} className="rounded-3xl bg-white p-5 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-trinity-navy">{plan.sale.customer_name}</h2>
                <p className="text-sm text-trinity-muted">
                  {plan.sale.brand} {plan.sale.model} · {plan.sale.imei1}
                </p>
              </div>
              <StatusPill status={plan.status} />
            </div>
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-sm">
                <span>Received {inr(plan.received)}</span>
                <span>Balance {inr(plan.balance)}</span>
              </div>
              <div className="h-3 overflow-hidden rounded-full bg-trinity-paper">
                <div className="h-full rounded-full bg-trinity-green" style={{ width: `${width}%` }} />
              </div>
              <p className="mt-2 text-sm text-trinity-muted">{planSummary(plan)}</p>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="text-trinity-faint">
                  <tr>
                    <th className="py-2">#</th>
                    <th>Due</th>
                    <th>Amount</th>
                    <th>Paid</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.installments.map((row) => (
                    <tr key={row.id} className="border-t border-black/5">
                      <td className="py-3">{row.number === 0 ? "DP" : row.number}</td>
                      <td>{prettyDate(row.due_date)}</td>
                      <td>{inr(row.amount)}</td>
                      <td>{inr(row.paid_amount)}</td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill status={row.status} />
                          {row.last_reminded_at && row.status !== "paid" && <StatusPill status="reminded" />}
                        </div>
                      </td>
                      <td className="text-right">
                        {row.status !== "paid" && (
                          <button
                            className="mr-3 font-semibold text-trinity-navy"
                            onClick={() => openRecord(plan, row)}
                          >
                            Mark paid with proof
                          </button>
                        )}
                        {row.number > 0 && row.wa_url && row.status !== "paid" && (
                          <button className="font-semibold text-trinity-blue" onClick={() => remind(row)}>
                            Remind only
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        );
      })}

      {payFor && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4">
          <form onSubmit={takePayment} className="w-full max-w-lg space-y-3 rounded-3xl bg-white p-5 shadow-card">
            <div>
              <h3 className="text-xl font-bold text-trinity-navy">Record payment with proof</h3>
              <p className="text-sm text-trinity-muted">
                {payFor.customerName} · due {prettyDate(payFor.installment.due_date)}. This is saved only after you attach the payment screenshot.
              </p>
            </div>
            <label className="block text-sm font-semibold">
              Amount received
              <input
                required
                type="number"
                min={1}
                className="mt-1 w-full rounded-xl border border-black/10 px-3 py-2"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="block text-sm font-semibold">
              Mode
              <select
                className="mt-1 w-full rounded-xl border border-black/10 px-3 py-2"
                value={mode}
                onChange={(event) => setMode(event.target.value)}
              >
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">
              UPI / txn reference (optional)
              <input
                className="mt-1 w-full rounded-xl border border-black/10 px-3 py-2"
                value={txnRef}
                onChange={(event) => setTxnRef(event.target.value)}
                placeholder="UPI ref / last 4 digits"
              />
            </label>
            <label className="block text-sm font-semibold">
              Payment screenshot / proof <span className="text-red-600">*</span>
              <input
                required
                type="file"
                accept="image/*,.pdf"
                capture="environment"
                className="mt-1 block w-full text-sm"
                onChange={(event) => setProof(event.target.files?.[0] ?? null)}
              />
            </label>
            {proofPreview && proof?.type.startsWith("image/") && (
              <img src={proofPreview} alt="Proof preview" className="max-h-40 rounded-xl border border-black/10 object-contain" />
            )}
            <label className="block text-sm font-semibold">
              Note (optional)
              <input
                className="mt-1 w-full rounded-xl border border-black/10 px-3 py-2"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Cash counted / received by…"
              />
            </label>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                className="rounded-xl border border-black/10 px-4 py-2 font-semibold"
                onClick={() => setPayFor(null)}
              >
                Cancel
              </button>
              <button disabled={saving} className="rounded-xl bg-trinity-yellow px-4 py-2 font-bold disabled:opacity-60">
                {saving ? "Saving…" : "Save + make invoice"}
              </button>
            </div>
          </form>
        </div>
      )}

      {invoice && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4">
          <div className="w-full max-w-xl space-y-3 rounded-3xl bg-white p-6 shadow-card">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-trinity-blue">{invoice.invoice_title}</p>
                <h3 className="text-2xl font-bold text-trinity-navy">{invoice.shop_name}</h3>
              </div>
              <button className="text-sm font-semibold text-trinity-muted" onClick={() => setInvoice(null)}>
                Close
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-trinity-muted">Receipt</dt>
              <dd className="text-right font-semibold">{invoice.receipt_no}</dd>
              <dt className="text-trinity-muted">Date</dt>
              <dd className="text-right">{prettyDate(invoice.received_on)}</dd>
              <dt className="text-trinity-muted">Customer</dt>
              <dd className="text-right">{invoice.customer.name}</dd>
              <dt className="text-trinity-muted">Phone / IMEI</dt>
              <dd className="text-right">
                {invoice.sale.brand} {invoice.sale.model} · {invoice.sale.imei1}
              </dd>
              <dt className="text-trinity-muted">For</dt>
              <dd className="text-right">{invoice.installment?.label ?? "Payment"}</dd>
              <dt className="text-trinity-muted">Mode</dt>
              <dd className="text-right uppercase">
                {invoice.mode}
                {invoice.txn_ref ? ` · ${invoice.txn_ref}` : ""}
              </dd>
              <dt className="text-trinity-muted">Amount</dt>
              <dd className="text-right text-lg font-bold">{inr(invoice.amount)}</dd>
              <dt className="text-trinity-muted">Balance left</dt>
              <dd className="text-right">{inr(invoice.totals.balance)}</dd>
            </dl>
            {invoice.proof_url && (
              <div>
                <p className="mb-1 text-sm font-semibold">Attached proof</p>
                <img
                  src={`${BASE}${invoice.proof_url}`}
                  alt="Payment proof"
                  className="max-h-48 rounded-xl border border-black/10 object-contain"
                />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button className="rounded-xl bg-trinity-navy px-4 py-2 font-semibold text-white" onClick={printInvoice}>
                Print / PDF invoice
              </button>
              <button className="rounded-xl border border-black/10 px-4 py-2 font-semibold" onClick={() => setInvoice(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
