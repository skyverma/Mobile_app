import { useEffect, useState } from "react";
import { StatusPill } from "../components/StatusPill";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr, prettyDate } from "../lib/format";

type Customer = { id: number; name: string; mobile: string; address: string };
type Sale = {
  id: number;
  sale_date: string;
  brand: string;
  model: string;
  imei1: string;
  sale_price: number;
  received: number;
  balance: number;
  payment_type: string;
  emi_status: string;
  chat: Array<{ role: "you" | "shop"; text: string }>;
  installments: Array<{ number: number; due_date: string; amount: number; status: string }>;
};
type Detail = Customer & { reminder_consent: boolean; sales: Sale[] };

export function CustomersPage() {
  const { token } = useAuth();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Customer[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);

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
    const next = await api<Detail>(`/api/customers/${id}`, {}, token);
    setDetail(next);
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-trinity-blue">Find anyone</p>
        <h1 className="text-3xl font-bold text-trinity-navy">Customers</h1>
      </div>
      <input
        className="w-full rounded-2xl border border-black/10 bg-white px-4 py-3 shadow-card outline-none"
        placeholder="Name or mobile number"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        <div className="space-y-2">
          {!loaded && <p className="text-sm text-trinity-muted">Loading customers…</p>}
          {loaded && rows.length === 0 && <p className="text-sm text-trinity-muted">{query.trim() ? "No matching customer." : "No customers yet."}</p>}
          {rows.map((row) => (
            <button key={row.id} onClick={() => open(row.id)} className="block w-full rounded-2xl bg-white p-3 text-left shadow-card">
              <p className="font-semibold">{row.name}</p>
              <p className="text-sm text-trinity-muted">{row.mobile}</p>
            </button>
          ))}
        </div>
        <article className="rounded-3xl bg-white p-5 shadow-card">
          {!detail && <p className="text-trinity-muted">Choose a customer to see phones, IMEIs and EMI status.</p>}
          {detail && (
            <div>
              <h2 className="text-2xl font-bold text-trinity-navy">{detail.name}</h2>
              <p className="text-trinity-muted">{detail.mobile}{detail.address ? ` · ${detail.address}` : ""}</p>
              <div className="mt-4 space-y-4">
                {detail.sales.map((sale) => (
                  <section key={sale.id} className="rounded-2xl bg-trinity-paper p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold">{sale.brand} {sale.model}</p>
                        <p className="text-sm text-trinity-muted">{prettyDate(sale.sale_date)} · IMEI {sale.imei1}</p>
                      </div>
                      <StatusPill status={sale.emi_status} />
                    </div>
                    <p className="mt-2 text-sm">Price {inr(sale.sale_price)} · Received {inr(sale.received)} · Balance {inr(sale.balance)}</p>
                    {sale.chat.length > 0 && (
                      <div className="mt-3 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-trinity-faint">Sale chat</p>
                        {sale.chat.map((turn, index) => (
                          <p key={`${sale.id}-chat-${index}`} className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm ${turn.role === "you" ? "ml-auto bg-trinity-navy text-white" : "bg-white text-trinity-ink"}`}>{turn.text}</p>
                        ))}
                      </div>
                    )}
                    {sale.installments.length > 0 && (
                      <ul className="mt-2 space-y-1 text-sm text-trinity-muted">
                        {sale.installments.map((row) => (
                          <li key={`${sale.id}-${row.number}`}>
                            {row.number === 0 ? "Down payment" : `EMI ${row.number}`} · {prettyDate(row.due_date)} · {inr(row.amount)} · {row.status}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
