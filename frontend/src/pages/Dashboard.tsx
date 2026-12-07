import { Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { StatusPill } from "../components/StatusPill";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr, prettyDate } from "../lib/format";

type SaleCard = {
  id: number;
  sale_date: string;
  customer_name: string;
  model: string;
  brand: string;
  sale_price: number;
  received: number;
  balance: number;
  payment_type: string;
};

type Reminder = {
  installment_id: number;
  customer_name: string;
  model: string;
  amount: number;
  due_date: string;
  status: string;
  wa_url: string;
  consent: boolean;
};

type Dashboard = {
  shop_name: string;
  today_sales_count: number;
  today_sales_amount: number;
  today_received: number;
  due_soon_count: number;
  due_soon_amount: number;
  overdue_count: number;
  overdue_amount: number;
  latest_sales: SaleCard[];
  reminders: Reminder[];
};

export function DashboardPage() {
  const { token } = useAuth();
  const location = useLocation();
  const saved = (location.state as { saved?: string } | null)?.saved;
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Dashboard>("/api/dashboard", {}, token).then(setData).catch(() => setError("Could not load the desk."));
  }, [token]);

  if (error) return <p className="text-red-700">{error}</p>;
  if (!data) return <p className="text-trinity-muted">Loading the desk…</p>;

  const stats = [
    ["Today's sales", String(data.today_sales_count), inr(data.today_sales_amount)],
    ["Received today", inr(data.today_received), "Payments recorded today"],
    ["Due soon", String(data.due_soon_count), inr(data.due_soon_amount)],
    ["Overdue", String(data.overdue_count), inr(data.overdue_amount)],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-trinity-blue">{data.shop_name}</p>
          <h1 className="text-3xl font-bold text-trinity-navy">Today</h1>
        </div>
        <Link to="/sale" className="inline-flex items-center gap-2 rounded-2xl bg-trinity-yellow px-5 py-3 font-bold text-trinity-ink">
          <Mic size={18} /> New sale
        </Link>
      </div>
      {saved && <p className="rounded-2xl bg-trinity-green/15 px-4 py-3 text-sm font-semibold text-[#1e8f5a]">Saved {saved}. Paid in full.</p>}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(([label, value, hint]) => (
          <article key={label} className="rounded-3xl bg-white p-4 shadow-card">
            <p className="text-sm text-trinity-muted">{label}</p>
            <p className="mt-2 text-2xl font-bold text-trinity-navy">{value}</p>
            <p className="mt-1 text-xs text-trinity-faint">{hint}</p>
          </article>
        ))}
      </section>
      <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <article className="rounded-3xl bg-white p-5 shadow-card">
          <h2 className="font-bold text-trinity-navy">Latest sales</h2>
          <div className="mt-3 divide-y divide-black/5">
            {data.latest_sales.length === 0 && <p className="py-6 text-sm text-trinity-muted">No sales yet. Tap New sale.</p>}
            {data.latest_sales.map((sale) => (
              <div key={sale.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold">{sale.customer_name}</p>
                  <p className="text-sm text-trinity-muted">
                    {sale.brand} {sale.model} · {prettyDate(sale.sale_date)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold">{inr(sale.sale_price)}</p>
                  <p className="text-xs text-trinity-muted">Balance {inr(sale.balance)}</p>
                </div>
              </div>
            ))}
          </div>
        </article>
        <article className="rounded-3xl bg-white p-5 shadow-card">
          <h2 className="font-bold text-trinity-navy">Reminders</h2>
          <p className="mt-1 text-sm text-trinity-muted">Due soon and overdue. WhatsApp opens with the message ready.</p>
          <div className="mt-3 space-y-3">
            {data.reminders.length === 0 && <p className="py-6 text-sm text-trinity-muted">Nothing to send today.</p>}
            {data.reminders.map((item) => (
              <div key={item.installment_id} className="rounded-2xl bg-trinity-paper p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{item.customer_name}</p>
                  <StatusPill status={item.status} />
                </div>
                <p className="mt-1 text-sm text-trinity-muted">
                  {item.model} · {inr(item.amount)} · {prettyDate(item.due_date)}
                </p>
                {item.wa_url ? (
                  <a href={item.wa_url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-semibold text-trinity-blue">
                    Open WhatsApp
                  </a>
                ) : (
                  <p className="mt-2 text-xs text-trinity-faint">Reminder consent was not given.</p>
                )}
              </div>
            ))}
          </div>
        </article>
      </section>
    </div>
  );
}
