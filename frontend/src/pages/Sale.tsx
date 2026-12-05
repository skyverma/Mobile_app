import { Mic, Square } from "lucide-react";
import { FormEvent, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr } from "../lib/format";

type Draft = {
  name: string;
  mobile: string;
  address: string;
  brand: string;
  model: string;
  variant_color: string;
  imei1: string;
  imei2: string;
  sale_price: string;
  down_payment: string;
  emi_count: string;
  payment_type: "cash" | "upi" | "card" | "emi";
  notes: string;
  reminder_consent: boolean;
};

const emptyDraft: Draft = {
  name: "",
  mobile: "",
  address: "",
  brand: "",
  model: "",
  variant_color: "",
  imei1: "",
  imei2: "",
  sale_price: "",
  down_payment: "",
  emi_count: "",
  payment_type: "cash",
  notes: "",
  reminder_consent: true,
};

const fieldLabels: Record<string, string> = {
  name: "Customer",
  mobile: "Mobile",
  address: "Address",
  brand: "Brand",
  model: "Model",
  variant_color: "Colour",
  imei1: "IMEI",
  imei2: "IMEI 2",
  sale_price: "Price",
  down_payment: "Down payment",
  emi_count: "Number of EMIs",
  notes: "Notes",
};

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

export function SalePage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [transcript, setTranscript] = useState("");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [heard, setHeard] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState<"extract" | "save" | "">("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanNote, setScanNote] = useState("");
  const recognition = useRef<SpeechRecognition | null>(null);
  const imeiRef = useRef<HTMLInputElement | null>(null);

  const price = Number(draft.sale_price || 0);
  const down = Number(draft.down_payment || 0);
  const count = Number(draft.emi_count || 0);
  const emiAmount = useMemo(() => {
    if (draft.payment_type !== "emi" || count < 1 || price <= 0 || down > price) return null;
    const remaining = price - down;
    if (remaining % count !== 0) return null;
    return remaining / count;
  }, [count, down, draft.payment_type, price]);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function startSpeech() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) {
      setError("This browser has no microphone speech tool. Type the sale instead.");
      return;
    }
    const session = new Ctor();
    session.lang = "hi-IN";
    session.interimResults = true;
    session.continuous = false;
    session.onresult = (event) => {
      let said = "";
      for (let index = 0; index < event.results.length; index += 1) said += event.results[index][0].transcript;
      setTranscript(said);
    };
    session.onerror = () => setError("The microphone could not hear that. Try again or type it.");
    session.onend = () => setListening(false);
    recognition.current = session;
    setError("");
    setListening(true);
    session.start();
  }

  function stopSpeech() {
    recognition.current?.stop();
    setListening(false);
  }

  async function fillFromSpeech() {
    if (!transcript.trim()) {
      setError("Say the sale, or type it, before filling the form.");
      return;
    }
    setBusy("extract");
    setError("");
    try {
      const parsed = await api<{
        name: string;
        mobile: string;
        address: string;
        brand: string;
        model: string;
        variant_color: string;
        imei1: string;
        imei2: string;
        sale_price: number | null;
        down_payment: number | null;
        emi_count: number | null;
        payment_type: Draft["payment_type"];
        warnings: string[];
      }>("/api/sales/extract", { method: "POST", body: JSON.stringify({ text: transcript }) }, token);
      const next: Draft = {
        ...draft,
        name: parsed.name || draft.name,
        mobile: parsed.mobile || draft.mobile,
        address: parsed.address || draft.address,
        brand: parsed.brand || draft.brand,
        model: parsed.model || draft.model,
        variant_color: parsed.variant_color || draft.variant_color,
        imei1: parsed.imei1 || draft.imei1,
        imei2: parsed.imei2 || draft.imei2,
        sale_price: parsed.sale_price ? String(parsed.sale_price) : draft.sale_price,
        down_payment: parsed.down_payment ? String(parsed.down_payment) : draft.down_payment,
        emi_count: parsed.emi_count ? String(parsed.emi_count) : draft.emi_count,
        payment_type: parsed.payment_type,
      };
      setDraft(next);
      setHeard(
        ["name", "mobile", "brand", "model", "imei1", "sale_price", "down_payment", "emi_count"].filter((key) => {
          const value = next[key as keyof Draft];
          return value !== "" && value !== "0";
        }),
      );
      if (parsed.warnings.length) setError(parsed.warnings.join(" "));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not read that sale.");
    } finally {
      setBusy("");
    }
  }

  async function scanImei() {
    const Detector = (window as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices) {
      setScanNote("This browser cannot scan the box. Type the 15-digit IMEI.");
      imeiRef.current?.focus();
      return;
    }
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
      update("imei1", found);
      setScanNote("IMEI scanned. Check it before saving.");
    } else {
      setScanNote("No IMEI barcode found. Type it instead.");
      imeiRef.current?.focus();
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (draft.name.trim().length < 2) problems.name = "Enter the customer name.";
    if (!/^[6-9]\d{9}$/.test(draft.mobile)) problems.mobile = "Mobile number must be 10 digits.";
    if (!draft.brand.trim()) problems.brand = "Enter the brand.";
    if (!draft.model.trim()) problems.model = "Enter the model.";
    if (!luhn(draft.imei1)) problems.imei1 = "IMEI must be 15 digits and pass the check.";
    if (draft.imei2 && !luhn(draft.imei2)) problems.imei2 = "Second IMEI must pass the check.";
    if (price <= 0) problems.sale_price = "Enter the price.";
    if (draft.payment_type === "emi" && emiAmount === null) {
      problems.emi_count = "Down payment plus EMIs must equal the price.";
    }
    setFieldErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy("save");
    setError("");
    try {
      await api(
        "/api/sales",
        {
          method: "POST",
          body: JSON.stringify({
            ...draft,
            sale_price: price,
            down_payment: draft.payment_type === "emi" ? down : 0,
            emi_count: draft.payment_type === "emi" ? count : 0,
            voice_text: transcript,
          }),
        },
        token,
      );
      navigate("/emi", { state: { saved: `${draft.name} · ${draft.brand} ${draft.model}` } });
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.detail)) {
        const next: Record<string, string> = {};
        for (const item of err.detail as Array<{ field: string; message: string }>) next[item.field] = item.message;
        setFieldErrors(next);
      } else {
        setError(err instanceof ApiError ? err.message : "Could not save the sale.");
      }
    } finally {
      setBusy("");
    }
  }

  function inputClass(key: string) {
    const blue = heard.includes(key) ? "border-trinity-blue bg-[#f3f8fd]" : "border-black/10";
    return `mt-1 w-full rounded-2xl border px-3 py-3 outline-none ${blue}`;
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-semibold text-trinity-blue">Sales register</p>
        <h1 className="text-3xl font-bold text-trinity-navy">New sale</h1>
      </div>
      <section className="rounded-3xl bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={listening ? stopSpeech : startSpeech}
            className="grid h-20 w-20 place-items-center rounded-full bg-trinity-yellow text-trinity-navy"
            aria-label={listening ? "Stop microphone" : "Start microphone"}
          >
            {listening ? <Square /> : <Mic size={28} />}
          </button>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-trinity-navy">{listening ? "Listening…" : "Tap the mic and speak"}</p>
            <p className="text-sm text-trinity-muted">Hindi, Hinglish or English. Example: Rohit Kumar ko Samsung A35 becha, pachaas hazaar, 5000 advance, 9 EMI.</p>
            {listening && (
              <div className="mt-3 flex h-8 items-end gap-1">
                {[0, 1, 2, 3, 4, 5, 6].map((bar) => (
                  <span key={bar} className="wave-bar h-8 w-1.5 rounded-full bg-trinity-blue" style={{ animationDelay: `${bar * 0.1}s` }} />
                ))}
              </div>
            )}
          </div>
        </div>
        <textarea
          className="mt-4 min-h-24 w-full rounded-2xl border border-black/10 px-3 py-3 outline-none"
          placeholder="Or type the sale here"
          value={transcript}
          onChange={(event) => setTranscript(event.target.value)}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={fillFromSpeech} disabled={busy !== ""} className="rounded-2xl bg-trinity-navy px-4 py-2 text-sm font-semibold text-white">
            Fill the form
          </button>
          <button type="button" onClick={() => { setTranscript(""); setHeard([]); }} className="rounded-2xl px-4 py-2 text-sm font-semibold text-trinity-muted">
            Speak again
          </button>
          <button type="button" onClick={scanImei} className="rounded-2xl px-4 py-2 text-sm font-semibold text-trinity-blue">
            Scan IMEI
          </button>
        </div>
        {scanNote && <p className="mt-2 text-sm text-trinity-muted">{scanNote}</p>}
      </section>
      <form onSubmit={onSubmit} className="rounded-3xl bg-white p-5 shadow-card">
        <h2 className="font-bold text-trinity-navy">Check, then save</h2>
        <p className="mt-1 text-sm text-trinity-muted">Blue fields were filled from speech. Change anything that is wrong.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(Object.keys(fieldLabels) as Array<keyof typeof fieldLabels>).map((key) => (
            <label key={key} className="text-sm font-semibold text-trinity-ink">
              {fieldLabels[key]}
              <input
                ref={key === "imei1" ? imeiRef : undefined}
                className={inputClass(key)}
                value={String(draft[key as keyof Draft] ?? "")}
                onChange={(event) => update(key as keyof Draft, event.target.value)}
              />
              {fieldErrors[key] && <span className="mt-1 block text-xs font-medium text-red-600">{fieldErrors[key]}</span>}
            </label>
          ))}
          <label className="text-sm font-semibold text-trinity-ink">
            Payment
            <select className="mt-1 w-full rounded-2xl border border-black/10 px-3 py-3" value={draft.payment_type} onChange={(event) => update("payment_type", event.target.value as Draft["payment_type"])}>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="emi">EMI</option>
            </select>
          </label>
        </div>
        {draft.payment_type === "emi" && (
          <p className="mt-3 rounded-2xl bg-trinity-wash px-3 py-2 text-sm text-trinity-ink">
            {emiAmount ? `${count} EMIs of ${inr(emiAmount)}. Due on the same day each month.` : "Down payment plus the EMIs must add up to the price."}
          </p>
        )}
        <label className="mt-4 flex items-center gap-2 text-sm text-trinity-muted">
          <input type="checkbox" checked={draft.reminder_consent} onChange={(event) => update("reminder_consent", event.target.checked)} className="accent-trinity-blue" />
          Customer agrees to WhatsApp EMI reminders
        </label>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        <button disabled={busy !== ""} className="mt-5 w-full rounded-2xl bg-trinity-yellow py-3 font-bold text-trinity-ink disabled:opacity-60 sm:w-auto sm:px-8">
          {busy === "save" ? "Saving…" : "Confirm and save"}
        </button>
      </form>
    </div>
  );
}
