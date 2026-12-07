import { useEffect, useState } from "react";
import { downloadExcel, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr, prettyDate } from "../lib/format";

type Row = {
  date: string;
  customer: string;
  model_imei: string;
  detail: string;
  amount: number;
  received: number;
  balance: number;
  running_total: number;
};

type Report = { start: string; end: string; received_total: number; rows: Row[] };

export function ReportsPage() {
  const { token } = useAuth();
  const [period, setPeriod] = useState("monthly");
  const [anchor, setAnchor] = useState(new Date().toISOString().slice(0, 10));
  const [start, setStart] = useState(anchor);
  const [end, setEnd] = useState(anchor);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const params = new URLSearchParams({ period, anchor });
    if (period === "custom") {
      params.set("start", start);
      params.set("end", end);
    }
    api<Report>(`/api/reports?${params.toString()}`, {}, token)
      .then((data) => {
        setReport(data);
        setError("");
      })
      .catch(() => setError("Could not load the statement."));
  }, [period, anchor, start, end, token]);

  async function excel() {
    const params = new URLSearchParams({ period, anchor });
    if (period === "custom") {
      params.set("start", start);
      params.set("end", end);
    }
    await downloadExcel(`/api/reports/excel?${params.toString()}`, token, "dezora-statement.xlsx");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-trinity-blue">Passbook</p>
          <h1 className="text-3xl font-bold text-trinity-navy">Reports</h1>
        </div>
        <button onClick={excel} className="rounded-2xl bg-trinity-yellow px-4 py-3 font-bold text-trinity-ink">Download Excel</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {["daily", "weekly", "monthly", "custom"].map((item) => (
          <button
            key={item}
            onClick={() => setPeriod(item)}
            className={`rounded-full px-4 py-2 text-sm font-semibold capitalize ${period === item ? "bg-trinity-navy text-white" : "bg-white text-trinity-muted"}`}
          >
            {item}
          </button>
        ))}
        {period !== "custom" && (
          <input type="date" className="rounded-full border border-black/10 bg-white px-3 py-2" value={anchor} onChange={(event) => setAnchor(event.target.value)} />
        )}
        {period === "custom" && (
          <>
            <label className="flex items-center gap-2 text-sm font-semibold text-trinity-muted">
              From
              <input type="date" className="rounded-full border border-black/10 bg-white px-3 py-2" value={start} onChange={(event) => setStart(event.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold text-trinity-muted">
              To
              <input type="date" className="rounded-full border border-black/10 bg-white px-3 py-2" value={end} onChange={(event) => setEnd(event.target.value)} />
            </label>
          </>
        )}
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {report && (
        <article className="overflow-hidden rounded-3xl bg-white shadow-card">
          <div className="flex items-center justify-between px-5 py-4">
            <p className="text-sm text-trinity-muted">{prettyDate(report.start)} – {prettyDate(report.end)}</p>
            <p className="font-bold text-trinity-navy">Received {inr(report.received_total)}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-trinity-yellow/70 text-trinity-ink">
                <tr>
                  {["Date", "Customer", "Model / IMEI", "Detail", "Amount", "Received", "Balance", "Running total"].map((heading) => (
                    <th key={heading} className="px-3 py-2 font-semibold">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 && (
                  <tr><td colSpan={8} className="px-3 py-6 text-trinity-muted">No money received in this period.</td></tr>
                )}
                {report.rows.map((row) => (
                  <tr key={`${row.date}-${row.customer}-${row.running_total}`} className="border-t border-black/5">
                    <td className="px-3 py-3">{prettyDate(row.date)}</td>
                    <td className="px-3 py-3">{row.customer}</td>
                    <td className="px-3 py-3">{row.model_imei}</td>
                    <td className="px-3 py-3">{row.detail}</td>
                    <td className="px-3 py-3">{inr(row.amount)}</td>
                    <td className="px-3 py-3">{inr(row.received)}</td>
                    <td className="px-3 py-3">{inr(row.balance)}</td>
                    <td className="px-3 py-3 font-semibold">{inr(row.running_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      )}
    </div>
  );
}
