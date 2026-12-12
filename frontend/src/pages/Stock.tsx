import { Info, ScanLine } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr, prettyDate } from "../lib/format";

type Unit = {
  id: number;
  brand: string;
  model: string;
  variant_color: string;
  imei1: string;
  imei2: string;
  purchase_price: number;
  selling_price: number;
  status: string;
  supplier: string;
  ordered_on: string;
  customer_name: string;
};

type Stock = {
  in_stock: number;
  sold: number;
  units: Unit[];
};

type UnitDraft = {
  brand: string;
  model: string;
  variant_color: string;
  imei1: string;
  imei2: string;
  purchase_price: string;
  selling_price: string;
};

const blankUnit = (): UnitDraft => ({
  brand: "",
  model: "",
  variant_color: "",
  imei1: "",
  imei2: "",
  purchase_price: "",
  selling_price: "",
});

const inputClass = "mt-1 w-full rounded-2xl border border-black/10 px-4 py-3.5 text-base outline-none";

function imeiDigits(value: string) {
  return value.replace(/\D/g, "");
}

function luhn(imei: string) {
  if (!/^\d{15}$/.test(imei)) return false;
  let total = 0;
  for (let index = 0; index < imei.length; index += 1) {
    let value = Number(imei[imei.length - 1 - index]);
    if (index % 2 === 1) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    total += value;
  }
  return total % 10 === 0;
}

function imeiHint(value: string) {
  const digits = imeiDigits(value);
  const count = `${digits.length}/15 digits`;
  if (!digits.length) return "0/15 digits.";
  if (digits.length < 15) return `${count}. ${15 - digits.length} still needed.`;
  if (digits.length > 15) return `${count}. Remove ${digits.length - 15}.`;
  if (!luhn(digits)) return `${count}. Check digit does not match.`;
  return `${count}.`;
}

export function StockPage() {
  const { token } = useAuth();
  const [data, setData] = useState<Stock | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState("");
  const [view, setView] = useState<"in_stock" | "sold">("in_stock");
  const [supplier, setSupplier] = useState("");
  const [orderedOn, setOrderedOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [acceptPrinted, setAcceptPrinted] = useState(false);
  const [imeiHelpOpen, setImeiHelpOpen] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const [units, setUnits] = useState<UnitDraft[]>([blankUnit()]);

  function load() {
    return api<Stock>("/api/inventory", {}, token).then(setData);
  }

  useEffect(() => {
    load().catch(() => setError("Could not load shop stock."));
  }, [token]);

  function editUnit(index: number, key: keyof UnitDraft, value: string) {
    setUnits((current) => current.map((unit, item) => (item === index ? { ...unit, [key]: value } : unit)));
  }

  function resetForm() {
    setSupplier("");
    setNotes("");
    setAcceptPrinted(false);
    setImeiHelpOpen(false);
    setScanNote("");
    setError("");
    setUnits([blankUnit()]);
    setOrderedOn(new Date().toISOString().slice(0, 10));
  }

  async function scanImei(index: number) {
    const Detector = (window as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices) {
      setScanNote("This browser cannot scan the box. Type the 15-digit IMEI.");
      return;
    }
    setScanNote("Point the camera at the IMEI barcode.");
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const video = document.createElement("video");
    video.srcObject = stream;
    await video.play();
    const detector = new Detector({ formats: ["code_128", "ean_13", "qr_code"] });
    let found = "";
    for (let attempt = 0; attempt < 20 && !found; attempt += 1) {
      const codes = await detector.detect(video);
      const hit = codes.find((code) => /\d{15}/.test(code.rawValue));
      if (hit) found = hit.rawValue.match(/\d{15}/)?.[0] ?? "";
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    stream.getTracks().forEach((track) => track.stop());
    if (found) {
      editUnit(index, "imei1", found);
      setScanNote("IMEI scanned. Check it before saving.");
    } else {
      setScanNote("No IMEI barcode found. Type it instead.");
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSaved("");
    setBusy("save");
    try {
      const result = await api<{ phones: number }>(
        "/api/inventory/orders",
        {
          method: "POST",
          body: JSON.stringify({
            supplier,
            ordered_on: orderedOn,
            notes,
            accept_printed_imei: acceptPrinted,
            units: units.map((unit) => ({
              ...unit,
              imei1: unit.imei1.replace(/\D/g, ""),
              imei2: unit.imei2.replace(/\D/g, ""),
              purchase_price: Number(unit.purchase_price || 0),
              selling_price: Number(unit.selling_price || 0),
            })),
          }),
        },
        token,
      );
      setSupplier("");
      setNotes("");
      setAcceptPrinted(false);
      setUnits([blankUnit()]);
      setView("in_stock");
      setSaved(`Added ${result.phones} ${result.phones === 1 ? "phone" : "phones"} to the shop.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save this purchase.");
    } finally {
      setBusy("");
    }
  }

  async function remove(unit: Unit) {
    setError("");
    setSaved("");
    setBusy(`remove-${unit.id}`);
    try {
      await api(`/api/inventory/units/${unit.id}`, { method: "DELETE" }, token);
      setSaved(`Removed ${unit.brand} ${unit.model}.`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not remove that phone.");
    } finally {
      setBusy("");
    }
  }

  const shown = (data?.units ?? []).filter((unit) => unit.status === view);
  const imeiNeedsAcceptance = units.some((unit) => [unit.imei1, unit.imei2].some((value) => /^\d{15}$/.test(value) && !luhn(value)));

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-semibold text-trinity-blue">Shop stock</p>
        <h1 className="text-3xl font-bold text-trinity-navy">Phones in the shop</h1>
        <p className="mt-1 text-sm text-trinity-muted">Purchase orders add phones. A sale with the same IMEI takes one out.</p>
      </div>
      {error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}
      {saved && <p className="rounded-2xl bg-trinity-green/15 px-4 py-3 text-sm font-semibold text-[#1e8f5a]">{saved}</p>}
      <section className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
        <form onSubmit={onSubmit} className="rounded-3xl bg-white p-5 shadow-card sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-trinity-navy">Add a purchase</h2>
              <p className="mt-1 text-sm text-trinity-muted">Same fields as a sale: brand, model, colour, IMEI and price.</p>
            </div>
            <button type="button" onClick={resetForm} className="rounded-full border border-black/10 px-4 py-2 text-sm font-semibold text-trinity-ink">
              Reset
            </button>
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-semibold text-trinity-ink">
              Supplier
              <input className={inputClass} value={supplier} onChange={(event) => setSupplier(event.target.value)} placeholder="Optional" />
            </label>
            <label className="text-sm font-semibold text-trinity-ink">
              Date
              <input className={inputClass} type="date" value={orderedOn} onChange={(event) => setOrderedOn(event.target.value)} />
            </label>
          </div>
          <div className="mt-5 space-y-4">
            {units.map((unit, index) => (
              <div key={index} className="rounded-2xl bg-trinity-paper p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="font-bold text-trinity-navy">Phone {index + 1}</p>
                  {units.length > 1 && (
                    <button type="button" onClick={() => setUnits((current) => current.filter((_, item) => item !== index))} className="text-sm font-semibold text-red-700">
                      Remove
                    </button>
                  )}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-semibold text-trinity-ink">
                    Brand <span className="text-red-600">*</span>
                    <input className={inputClass} value={unit.brand} onChange={(event) => editUnit(index, "brand", event.target.value)} />
                  </label>
                  <label className="text-sm font-semibold text-trinity-ink">
                    Model <span className="text-red-600">*</span>
                    <input className={inputClass} value={unit.model} onChange={(event) => editUnit(index, "model", event.target.value)} />
                  </label>
                  <label className="text-sm font-semibold text-trinity-ink">
                    Colour
                    <input className={inputClass} value={unit.variant_color} onChange={(event) => editUnit(index, "variant_color", event.target.value)} />
                  </label>
                  <div className="text-sm font-semibold text-trinity-ink">
                    <span className="flex items-center justify-between gap-2">
                      <span>IMEI <span className="text-red-600">*</span></span>
                      <button type="button" onClick={() => scanImei(index)} className="inline-flex items-center gap-1 text-xs font-semibold text-trinity-blue">
                        <ScanLine size={14} /> Scan
                      </button>
                    </span>
                    <input aria-label="IMEI" className={inputClass} inputMode="numeric" value={unit.imei1} onChange={(event) => editUnit(index, "imei1", event.target.value.replace(/\D/g, "").slice(0, 15))} />
                    <span className={`mt-1 block text-xs font-medium ${imeiDigits(unit.imei1).length === 15 && luhn(unit.imei1) ? "text-emerald-700" : imeiDigits(unit.imei1).length ? "text-red-600" : "text-trinity-faint"}`}>
                      {imeiHint(unit.imei1)}
                    </span>
                  </div>
                  <label className="text-sm font-semibold text-trinity-ink">
                    IMEI 2
                    <input className={inputClass} inputMode="numeric" value={unit.imei2} onChange={(event) => editUnit(index, "imei2", event.target.value.replace(/\D/g, "").slice(0, 15))} />
                    <span className={`mt-1 block text-xs font-medium ${!unit.imei2 ? "text-trinity-faint" : imeiDigits(unit.imei2).length === 15 && luhn(unit.imei2) ? "text-emerald-700" : "text-red-600"}`}>
                      {unit.imei2 ? imeiHint(unit.imei2) : "Optional. 0/15 digits."}
                    </span>
                  </label>
                  <label className="text-sm font-semibold text-trinity-ink">
                    Cost
                    <input className={inputClass} inputMode="numeric" value={unit.purchase_price} onChange={(event) => editUnit(index, "purchase_price", event.target.value.replace(/\D/g, ""))} placeholder="What you paid" />
                  </label>
                  <label className="text-sm font-semibold text-trinity-ink sm:col-span-2">
                    Selling price
                    <input className={inputClass} inputMode="numeric" value={unit.selling_price} onChange={(event) => editUnit(index, "selling_price", event.target.value.replace(/\D/g, ""))} placeholder="Fills the sale form when this IMEI is typed" />
                  </label>
                </div>
              </div>
            ))}
          </div>
          {scanNote && <p className="mt-3 text-sm text-trinity-muted">{scanNote}</p>}
          <button type="button" onClick={() => setUnits((current) => [...current, blankUnit()])} className="mt-4 text-sm font-semibold text-trinity-blue">
            Add another phone
          </button>
          <label className="mt-4 block text-sm font-semibold text-trinity-ink">
            Note
            <input className={inputClass} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional" />
          </label>
          {imeiNeedsAcceptance && (
            <div className="mt-4 rounded-2xl bg-trinity-wash px-3 py-2">
              <div className="flex items-center gap-2">
                <input
                  id="stock-accept-printed-imei"
                  type="checkbox"
                  checked={acceptPrinted}
                  onChange={(event) => setAcceptPrinted(event.target.checked)}
                  className="accent-trinity-blue"
                />
                <label htmlFor="stock-accept-printed-imei" className="text-sm font-semibold text-trinity-ink">
                  Accept printed IMEI
                </label>
                <button
                  type="button"
                  onClick={() => setImeiHelpOpen((open) => !open)}
                  className="grid h-6 w-6 place-items-center rounded-full text-trinity-blue"
                  aria-label="What this IMEI tick means"
                  aria-expanded={imeiHelpOpen}
                >
                  <Info size={15} />
                </button>
              </div>
              {imeiHelpOpen && (
                <p className="mt-2 text-xs leading-5 text-trinity-muted">
                  The last digit is worked out from the first 14. This number fails that check, so a digit may be wrong. Tick this only after you have read all 15 digits on the box.
                </p>
              )}
            </div>
          )}
          <button type="submit" disabled={busy === "save"} className="mt-5 rounded-2xl bg-trinity-yellow px-5 py-3 text-base font-bold text-trinity-ink disabled:opacity-60">
            {busy === "save" ? "Saving…" : "Save purchase"}
          </button>
        </form>
        <aside className="rounded-3xl bg-white p-3 shadow-card lg:sticky lg:top-6">
          <p className="px-1 text-sm font-bold text-trinity-navy">Devices</p>
          <p className="px-1 text-xs text-trinity-muted">{data ? data.in_stock : "…"} in the shop · {data ? data.sold : "…"} sold</p>
          <div className="mt-2 grid grid-cols-2 gap-1 rounded-2xl bg-trinity-paper p-1 text-xs font-semibold">
            <button type="button" onClick={() => setView("in_stock")} className={`rounded-xl px-2 py-1.5 ${view === "in_stock" ? "bg-white text-trinity-navy" : "text-trinity-muted"}`}>
              In shop
            </button>
            <button type="button" onClick={() => setView("sold")} className={`rounded-xl px-2 py-1.5 ${view === "sold" ? "bg-white text-trinity-navy" : "text-trinity-muted"}`}>
              Sold
            </button>
          </div>
          <div className="mt-2 max-h-[32rem] space-y-2 overflow-y-auto">
            {shown.length === 0 && <p className="px-1 py-4 text-xs text-trinity-muted">{view === "in_stock" ? "No phones yet." : "None sold from stock."}</p>}
            {shown.map((unit) => (
              <div key={unit.id} className="rounded-2xl bg-trinity-paper px-2.5 py-2">
                <div className="flex items-start justify-between gap-1">
                  <p className="text-sm font-semibold leading-5">{unit.brand} {unit.model}</p>
                  {unit.status === "in_stock" ? (
                    <button type="button" onClick={() => remove(unit)} disabled={busy !== ""} className="shrink-0 text-[11px] font-semibold text-red-700 disabled:opacity-60">
                      {busy === `remove-${unit.id}` ? "…" : "Remove"}
                    </button>
                  ) : (
                    <span className="shrink-0 text-[11px] font-semibold text-trinity-muted">Sold</span>
                  )}
                </div>
                <p className="text-[11px] leading-4 text-trinity-muted">
                  {prettyDate(unit.ordered_on)}
                  {unit.variant_color ? ` · ${unit.variant_color}` : ""}
                </p>
                <p className="truncate text-[11px] text-trinity-faint">IMEI {unit.imei1}</p>
                <p className="text-[11px] text-trinity-muted">
                  {unit.selling_price ? inr(unit.selling_price) : inr(unit.purchase_price)}
                  {unit.customer_name ? ` · ${unit.customer_name}` : ""}
                </p>
              </div>
            ))}
          </div>
        </aside>
      </section>
    </div>
  );
}
