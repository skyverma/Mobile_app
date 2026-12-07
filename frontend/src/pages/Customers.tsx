import { useEffect, useState } from "react";
import { StatusPill } from "../components/StatusPill";
import { ApiError, api, downloadExcel } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr, prettyDate } from "../lib/format";

type Customer = {
  id: number;
  name: string;
  mobile: string;
  address: string;
  pan?: string;
  aadhaar?: string;
  phones: number;
  balance: number;
};
type Sale = {
  id: number;
  sale_date: string;
  brand: string;
  model: string;
  variant_color: string;
  imei1: string;
  imei2: string;
  sale_price: number;
  received: number;
  balance: number;
  payment_type: string;
  emi_status: string;
  frequency: string;
  number_of_emis: number;
  chat: Array<{ role: "you" | "shop"; text: string }>;
  installments: Array<{ number: number; due_date: string; amount: number; paid_amount: number; status: string }>;
};
type Detail = Customer & { reminder_consent: boolean; sales: Sale[] };

const GAP: Record<string, string> = {
  monthly: "monthly EMIs",
  quarterly: "quarterly EMIs",
  half_yearly: "EMIs, every 6 months",
  yearly: "yearly EMIs",
};

function phoneCount(count: number) {
  return count === 1 ? "1 phone" : `${count} phones`;
}

export function CustomersPage() {
  const { token } = useAuth();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Customer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<"download" | "delete" | "">("");
  const [error, setError] = useState("");

  useEffect(() => {
    setLoaded(false);
    const handle = window.setTimeout(() => {
      api<Customer[]>(`/api/customers?q=${encodeURIComponent(query)}`, {}, token)
        .then(setRows)
        .catch(() => setRows([]))
        .finally(() => setLoaded(true));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [query, token]);

  async function open(id: number) {
    setError("");
    setConfirmDelete(false);
    const next = await api<Detail>(`/api/customers/${id}`, {}, token);
    setDetail(next);
  }

  async function download() {
    if (!detail) return;
    setBusy("download");
    setError("");
    const file = `${detail.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "customer"}.xlsx`;
    try {
      await downloadExcel(`/api/customers/${detail.id}/excel`, token, file);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not download this customer.");
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!detail) return;
    setBusy("delete");
    setError("");
    try {
      await api(`/api/customers/${detail.id}`, { method: "DELETE" }, token);
      setRows((current) => current.filter((row) => row.id !== detail.id));
      setDetail(null);
      setConfirmDelete(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "This customer was not deleted.");
    } finally {
      setBusy("");
    }
  }

  const totals = detail
    ? detail.sales.reduce(
        (sum, sale) => ({
          price: sum.price + sale.sale_price,
          received: sum.received + sale.received,
          balance: sum.balance + sale.balance,
        }),
        { price: 0, received: 0, balance: 0 },
      )
    : null;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-trinity-blue">Find anyone</p>
        <h1 className="text-3xl font-bold text-trinity-navy">Customers</h1>
        {loaded && <p className="mt-1 text-sm text-trinity-muted">{rows.length === 1 ? "1 person" : `${rows.length} people`}</p>}
      </div>
      <input
        className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 shadow-card outline-none"
        placeholder="Name or mobile number"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <div className="space-y-2">
          {!loaded && <p className="text-sm text-trinity-muted">Loading customers…</p>}
          {loaded && rows.length === 0 && <p className="text-sm text-trinity-muted">{query.trim() ? "No matching customer." : "No customers yet."}</p>}
          {rows.map((row) => {
            const selected = detail?.id === row.id;
            return (
              <button
                key={row.id}
                onClick={() => open(row.id)}
                className={`block w-full rounded-2xl border p-3 text-left shadow-card ${selected ? "border-trinity-navy bg-white" : "border-transparent bg-white"}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{row.name}</p>
                  {row.balance > 0 && <span className="shrink-0 text-xs font-semibold text-[#8a5a00]">{inr(row.balance)}</span>}
                </div>
                <p className="text-sm text-trinity-muted">{row.mobile}</p>
                <p className="mt-1 text-xs text-trinity-faint">{row.phones ? phoneCount(row.phones) : "No phone yet"}{row.balance > 0 ? " · still to collect" : row.phones ? " · clear" : ""}</p>
              </button>
            );
          })}
        </div>
        <article className="rounded-3xl bg-white p-5 shadow-card">
          {!detail && <p className="text-trinity-muted">Choose a customer to see phones, IMEIs and EMI status.</p>}
          {detail && totals && (
            <div>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-bold text-trinity-navy">{detail.name}</h2>
                  <p className="text-trinity-muted">{detail.mobile}{detail.address ? ` · ${detail.address}` : ""}</p>
                  {(detail.pan || detail.aadhaar) && <p className="mt-1 text-xs text-trinity-muted">{detail.pan ? `PAN ${detail.pan}` : ""}{detail.pan && detail.aadhaar ? " · " : ""}{detail.aadhaar ? `Aadhaar ${detail.aadhaar}` : ""}</p>}
                  <p className="mt-1 text-xs text-trinity-faint">{detail.reminder_consent ? "WhatsApp reminders on" : "WhatsApp reminders off"}</p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={download} disabled={busy !== ""} className="rounded-full border border-black/10 px-4 py-2 text-sm font-semibold text-trinity-ink disabled:opacity-60">
                    {busy === "download" ? "Downloading…" : "Download"}
                  </button>
                  <button type="button" onClick={() => { setError(""); setConfirmDelete(true); }} className="rounded-full border border-red-200 px-4 py-2 text-sm font-semibold text-red-700">
                    Delete
                  </button>
                </div>
              </div>
              {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
              <div className="mt-4 grid gap-2 sm:grid-cols-3">
                {[
                  ["Phones", phoneCount(detail.sales.length)],
                  ["Received", inr(totals.received)],
                  ["Balance", inr(totals.balance)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-2xl bg-trinity-paper px-3 py-3">
                    <p className="text-xs text-trinity-faint">{label}</p>
                    <p className="mt-1 font-bold text-trinity-navy">{value}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-4">
                {detail.sales.length === 0 && <p className="text-sm text-trinity-muted">No phone sold to this customer yet.</p>}
                {detail.sales.map((sale) => {
                  const width = sale.sale_price > 0 ? Math.min(100, Math.round((sale.received / sale.sale_price) * 100)) : 0;
                  const phone = `${sale.brand} ${sale.model}`.trim();
                  return (
                    <section key={sale.id} className="rounded-2xl bg-trinity-paper p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-bold">{phone}</p>
                          <p className="text-sm text-trinity-muted">{prettyDate(sale.sale_date)} · IMEI {sale.imei1}{sale.imei2 ? ` · ${sale.imei2}` : ""}</p>
                        </div>
                        <StatusPill status={sale.emi_status} />
                      </div>
                      <div className="mt-3">
                        <div className="mb-1 flex justify-between text-sm">
                          <span>Received {inr(sale.received)}</span>
                          <span>Balance {inr(sale.balance)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-white">
                          <div className="h-full rounded-full bg-trinity-green" style={{ width: `${width}%` }} />
                        </div>
                        <p className="mt-2 text-sm text-trinity-muted">
                          Price {inr(sale.sale_price)}
                          {sale.number_of_emis ? ` · ${sale.number_of_emis} ${GAP[sale.frequency] || "EMI"}` : " · Paid in full"}
                          {sale.variant_color ? ` · ${sale.variant_color}` : ""}
                        </p>
                      </div>
                      {sale.installments.length > 0 && (
                        <ul className="mt-3 divide-y divide-black/5 rounded-2xl bg-white">
                          {sale.installments.map((row) => (
                            <li key={`${sale.id}-${row.number}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                              <span>{row.number === 0 ? "Down payment" : `EMI ${row.number}`} · {prettyDate(row.due_date)}</span>
                              <span className="flex items-center gap-2">
                                <span className="text-trinity-muted">{inr(row.amount)}</span>
                                <StatusPill status={row.status} />
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {sale.chat.length > 0 && (
                        <details className="mt-3">
                          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-trinity-faint">Sale chat</summary>
                          <div className="mt-2 space-y-2">
                            {sale.chat.map((turn, index) => (
                              <p key={`${sale.id}-chat-${index}`} className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm ${turn.role === "you" ? "ml-auto bg-trinity-navy text-white" : "bg-white text-trinity-ink"}`}>{turn.text}</p>
                            ))}
                          </div>
                        </details>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>
          )}
        </article>
      </div>
      {confirmDelete && detail && totals && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-4">
          <div className="w-full max-w-md space-y-3 rounded-3xl bg-white p-5 shadow-card">
            <h3 className="text-xl font-bold text-trinity-navy">Delete {detail.name}?</h3>
            <p className="text-sm text-trinity-muted">
              This removes {detail.name}, {detail.mobile}, and {phoneCount(detail.sales.length).toLowerCase()}
              {totals.balance > 0 ? `, including ${inr(totals.balance)} still unpaid` : ""}. EMI plans and payment records for this customer go too. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDelete(false)} disabled={busy === "delete"} className="rounded-full border border-black/10 px-4 py-2 text-sm font-semibold">
                Keep customer
              </button>
              <button type="button" onClick={remove} disabled={busy === "delete"} className="rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                {busy === "delete" ? "Deleting…" : "Delete customer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
