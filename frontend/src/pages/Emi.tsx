import { useEffect, useState } from "react";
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
};

type Plan = {
  id: number;
  status: string;
  total_price: number;
  emi_amount: number;
  number_of_emis: number;
  received: number;
  balance: number;
  sale: { customer_name: string; mobile: string; brand: string; model: string; imei1: string; consent: boolean };
  installments: Installment[];
};

export function EmiPage() {
  const { token } = useAuth();
  const location = useLocation();
  const saved = (location.state as { saved?: string } | null)?.saved;
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState("");
  const [payFor, setPayFor] = useState<number | null>(null);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("cash");

  async function load() {
    const rows = await api<Plan[]>("/api/emi", {}, token);
    setPlans(rows);
  }

  useEffect(() => {
    load().catch(() => setError("Could not load EMI plans."));
  }, [token]);

  async function takePayment(installment: Installment) {
    setError("");
    try {
      await api(`/api/emi/installments/${installment.id}/pay`, {
        method: "POST",
        body: JSON.stringify({ amount: Number(amount), mode }),
      }, token);
      setPayFor(null);
      setAmount("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? String(err.detail) : "Payment was not saved.");
    }
  }

  async function remind(installment: Installment) {
    if (!installment.wa_url) return;
    window.open(installment.wa_url, "_blank", "noopener");
    await api(`/api/emi/installments/${installment.id}/remind`, { method: "POST" }, token).catch(() => undefined);
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-trinity-blue">Collections</p>
        <h1 className="text-3xl font-bold text-trinity-navy">EMI tracker</h1>
      </div>
      {saved && <p className="rounded-2xl bg-trinity-green/15 px-4 py-3 text-sm font-semibold text-[#1e8f5a]">Saved {saved}</p>}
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
              <p className="mt-2 text-sm text-trinity-muted">{plan.number_of_emis} EMIs of {inr(plan.emi_amount)}</p>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-trinity-faint">
                  <tr>
                    <th className="py-2">#</th>
                    <th>Due</th>
                    <th>Amount</th>
                    <th>Paid</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {plan.installments.map((row) => (
                    <tr key={row.id} className="border-t border-black/5">
                      <td className="py-3">{row.number === 0 ? "DP" : row.number}</td>
                      <td>{prettyDate(row.due_date)}</td>
                      <td>{inr(row.amount)}</td>
                      <td>{inr(row.paid_amount)}</td>
                      <td><StatusPill status={row.status} /></td>
                      <td className="text-right">
                        {row.status !== "paid" && (
                          <button className="mr-3 font-semibold text-trinity-navy" onClick={() => { setPayFor(row.id); setAmount(String(row.amount - row.paid_amount)); }}>
                            Record
                          </button>
                        )}
                        {row.number > 0 && row.wa_url && row.status !== "paid" && (
                          <button className="font-semibold text-trinity-blue" onClick={() => remind(row)}>WhatsApp</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {plan.installments.some((row) => row.id === payFor) && (
              <form
                className="mt-4 flex flex-wrap items-end gap-2 rounded-2xl bg-trinity-paper p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const row = plan.installments.find((item) => item.id === payFor);
                  if (row) takePayment(row);
                }}
              >
                <label className="text-sm font-semibold">
                  Amount
                  <input className="mt-1 block rounded-xl border border-black/10 px-3 py-2" value={amount} onChange={(event) => setAmount(event.target.value)} />
                </label>
                <label className="text-sm font-semibold">
                  Mode
                  <select className="mt-1 block rounded-xl border border-black/10 px-3 py-2" value={mode} onChange={(event) => setMode(event.target.value)}>
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card</option>
                  </select>
                </label>
                <button className="rounded-xl bg-trinity-yellow px-4 py-2 font-bold">Save payment</button>
              </form>
            )}
          </article>
        );
      })}
    </div>
  );
}
