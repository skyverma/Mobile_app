import { Info, Mic, Paperclip, Square } from "lucide-react";
import { ChangeEvent, FormEvent, Fragment, useMemo, useRef, useState } from "react";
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

const fieldLabels: Record<string, [string, string]> = {
  name: ["Customer", "ग्राहक"],
  mobile: ["Mobile", "मोबाइल"],
  address: ["Address", "पता"],
  brand: ["Brand", "ब्रांड"],
  model: ["Model", "मॉडल"],
  variant_color: ["Colour", "रंग"],
  imei1: ["IMEI", "आईएमईआई"],
  imei2: ["IMEI 2", "आईएमईआई 2"],
  sale_price: ["Price", "कीमत"],
  down_payment: ["Down payment", "एडवांस"],
  emi_count: ["Number of EMIs", "EMI की संख्या"],
  notes: ["Notes", "नोट"],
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

type ParsedSale = {
  name?: string;
  mobile?: string;
  address?: string;
  brand?: string;
  model?: string;
  variant_color?: string;
  imei1?: string;
  imei2?: string;
  sale_price?: number | null;
  down_payment?: number | null;
  emi_count?: number | null;
  payment_type?: Draft["payment_type"];
  notes?: string;
  warnings?: string[];
  missing?: string[];
  ready?: boolean;
};

const questions: Record<string, { key: keyof Draft; prompt: string; placeholder: string }> = {
  name: { key: "name", prompt: "What is the customer name? / ग्राहक का नाम?", placeholder: "Rohit Kumar" },
  mobile: { key: "mobile", prompt: "What is the mobile number? / मोबाइल नंबर?", placeholder: "9876543210" },
  brand: { key: "brand", prompt: "Which brand? / कौन सा ब्रांड?", placeholder: "Samsung" },
  model: { key: "model", prompt: "Which model? / कौन सा मॉडल?", placeholder: "A35" },
  imei1: { key: "imei1", prompt: "What is the IMEI on the box? / बॉक्स का IMEI?", placeholder: "15 digits" },
  sale_price: { key: "sale_price", prompt: "What is the price? / कीमत कितनी है?", placeholder: "20000" },
};

const missingNames: Record<string, string> = {
  name: "Customer",
  mobile: "Mobile",
  brand: "Brand",
  model: "Model",
  imei1: "IMEI",
  sale_price: "Price",
};

function imeiHint(value: string) {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "15 digits on the box. The last digit is a check digit. / बॉक्स के 15 अंक, आखिरी अंक चेक है।";
  if (digits.length !== 15) return `${digits.length}/15 digits. Read all 15 from the box. / 15 अंक पूरे बोलें।`;
  if (!luhn(digits)) return "15 digits, but the check digit does not match. A digit was misheard. Say the IMEI again. / 15 अंक हैं, पर चेक डिजिट गलत है। दोबारा बोलें।";
  return "IMEI check passed. / IMEI सही है।";
}

export function SalePage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [speechLang, setSpeechLang] = useState<"hi" | "en">("hi");
  const [transcript, setTranscript] = useState("");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [heard, setHeard] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState<"extract" | "save" | "">("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanNote, setScanNote] = useState("");
  const [acceptPrinted, setAcceptPrinted] = useState(false);
  const [imeiHelpOpen, setImeiHelpOpen] = useState(false);
  const [guide, setGuide] = useState(false);
  const [answer, setAnswer] = useState("");
  const [attachOpen, setAttachOpen] = useState(false);
  const [sheetRows, setSheetRows] = useState<ParsedSale[]>([]);
  const recognition = useRef<SpeechRecognition | null>(null);
  const imeiRef = useRef<HTMLInputElement | null>(null);
  const imageRef = useRef<HTMLInputElement | null>(null);
  const excelRef = useRef<HTMLInputElement | null>(null);
  const csvRef = useRef<HTMLInputElement | null>(null);

  const price = Number(draft.sale_price || 0);
  const down = Number(draft.down_payment || 0);
  const count = Number(draft.emi_count || 0);
  const emiAmount = useMemo(() => {
    if (draft.payment_type !== "emi" || count < 1 || price <= 0 || down > price) return null;
    const remaining = price - down;
    if (remaining % count !== 0) return null;
    return remaining / count;
  }, [count, down, draft.payment_type, price]);

  const missing = [
    draft.name.trim().length < 2 ? "Customer / ग्राहक" : "",
    !/^[6-9]\d{9}$/.test(draft.mobile) ? "Mobile / मोबाइल" : "",
    !draft.brand.trim() ? "Brand / ब्रांड" : "",
    !draft.model.trim() ? "Model / मॉडल" : "",
    !(luhn(draft.imei1) || (acceptPrinted && /^\d{15}$/.test(draft.imei1))) ? "IMEI" : "",
    price <= 0 ? "Price / कीमत" : "",
  ].filter(Boolean);

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (key === "imei1" || key === "imei2") setAcceptPrinted(false);
  }

  const imeiNeedsAcceptance = [draft.imei1, draft.imei2].some((value) => /^\d{15}$/.test(value) && !luhn(value));
  const nextQuestion = !guide
    ? null
    : draft.name.trim().length < 2
      ? questions.name
      : !/^[6-9]\d{9}$/.test(draft.mobile)
        ? questions.mobile
        : !draft.brand.trim()
          ? questions.brand
          : !draft.model.trim()
            ? questions.model
            : !(luhn(draft.imei1) || (acceptPrinted && /^\d{15}$/.test(draft.imei1)))
              ? questions.imei1
              : price <= 0
                ? questions.sale_price
                : null;

  function applyParsed(parsed: ParsedSale, mode: "partial" | "record", talksPayment = false) {
    const next: Draft = { ...draft };
    const changed: string[] = [];
    const apply = (key: keyof Draft, value: string) => {
      if (!value) return;
      next[key] = value as never;
      changed.push(key);
    };
    apply("name", parsed.name || "");
    apply("mobile", parsed.mobile || "");
    apply("address", parsed.address || "");
    apply("brand", parsed.brand || "");
    apply("model", parsed.model || "");
    apply("variant_color", parsed.variant_color || "");
    apply("imei1", parsed.imei1 || "");
    if (parsed.imei2 && parsed.imei2 !== (parsed.imei1 || next.imei1)) apply("imei2", parsed.imei2);
    if (parsed.sale_price) apply("sale_price", String(parsed.sale_price));
    if (parsed.down_payment) apply("down_payment", String(parsed.down_payment));
    if (parsed.emi_count) apply("emi_count", String(parsed.emi_count));
    if (parsed.notes) apply("notes", parsed.notes);
    if ((mode === "record" || talksPayment) && parsed.payment_type) next.payment_type = parsed.payment_type;
    else if (parsed.emi_count) next.payment_type = "emi";
    if (next.imei2 && next.imei2 === next.imei1) next.imei2 = "";
    setDraft(next);
    setHeard(changed);
    setGuide(true);
    setAnswer("");
    setFieldErrors({});
    return changed.length;
  }

  function answerQuestion() {
    if (!nextQuestion || !answer.trim()) return;
    update(nextQuestion.key, answer.trim());
    setAnswer("");
  }

  function startSpeech() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) {
      setError("This browser has no microphone speech tool. Type the sale instead.");
      return;
    }
    const session = new Ctor();
    session.lang = speechLang === "hi" ? "hi-IN" : "en-IN";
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
      const parsed = await api<ParsedSale>("/api/sales/extract", { method: "POST", body: JSON.stringify({ text: transcript, language: speechLang, current: draft }) }, token);
      const talksPayment = /emi|किस्त|advance|एडवांस|cash|नकद|upi|card|अग्रिम/i.test(transcript);
      const changed = applyParsed(parsed, "partial", talksPayment);
      setTranscript("");
      if (!changed) setError(speechLang === "hi" ? "इस बात में कोई नया फ़ील्ड नहीं मिला। दोबारा बोलें।" : "Nothing new was found in that sentence. Say the missing part again.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not read that sale.");
    } finally {
      setBusy("");
    }
  }

  async function onImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    setAttachOpen(false);
    if (!files.length) return;
    setBusy("extract");
    setError("");
    const body = new FormData();
    files.slice(0, 4).forEach((file) => body.append("files", file));
    body.append("language", speechLang);
    body.append("current", JSON.stringify(draft));
    try {
      const parsed = await api<ParsedSale>("/api/sales/extract-image", { method: "POST", body }, token);
      const changed = applyParsed(parsed, "partial");
      if (!changed) setError(speechLang === "hi" ? "फोटो में कोई फ़ील्ड नहीं मिला। अगला सवाल भरें।" : "No fields were readable in the photo. Answer the next question.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not read that photo.");
    } finally {
      setBusy("");
    }
  }

  async function onSheet(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setAttachOpen(false);
    if (!file) return;
    setBusy("extract");
    setError("");
    const body = new FormData();
    body.append("file", file);
    try {
      const parsed = await api<{ rows: ParsedSale[] }>("/api/sales/extract-sheet", { method: "POST", body }, token);
      if (parsed.rows.length === 1) {
        applyParsed(parsed.rows[0], "record");
        setSheetRows([]);
      } else {
        setSheetRows(parsed.rows);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not read that file.");
    } finally {
      setBusy("");
    }
  }

  async function saveReadyRows() {
    const ready = sheetRows.filter((row) => row.ready);
    if (!ready.length) return;
    setBusy("save");
    setError("");
    const kept: ParsedSale[] = [];
    let saved = 0;
    for (const row of sheetRows) {
      if (!row.ready) {
        kept.push(row);
        continue;
      }
      try {
        await api("/api/sales", {
          method: "POST",
          body: JSON.stringify({
            name: row.name,
            mobile: row.mobile,
            address: row.address || "",
            brand: row.brand,
            model: row.model,
            variant_color: row.variant_color || "",
            imei1: row.imei1,
            imei2: row.imei2 || "",
            sale_price: row.sale_price,
            down_payment: row.down_payment || 0,
            emi_count: row.emi_count || 0,
            payment_type: row.payment_type || "cash",
            notes: row.notes || "",
            reminder_consent: true,
          }),
        }, token);
        saved += 1;
      } catch (err) {
        kept.push(row);
        setError(err instanceof ApiError ? err.message : "One row could not be saved.");
      }
    }
    setSheetRows(kept);
    setScanNote(saved ? `Saved ${saved} sale${saved === 1 ? "" : "s"}.` : "");
    setBusy("");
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
    const printedOk = (value: string) => acceptPrinted && /^\d{15}$/.test(value);
    if (!luhn(draft.imei1) && !printedOk(draft.imei1)) problems.imei1 = imeiHint(draft.imei1);
    if (draft.imei2 && !luhn(draft.imei2) && !printedOk(draft.imei2)) problems.imei2 = imeiHint(draft.imei2);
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
            accept_printed_imei: acceptPrinted,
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
            <p className="font-bold text-trinity-navy">{listening ? (speechLang === "hi" ? "सुन रहा है…" : "Listening…") : "Tap the mic and speak / बोलें"}</p>
            <p className="text-sm text-trinity-muted">
              {speechLang === "hi"
                ? "उदाहरण: रोहित कुमार को Samsung A35 बेचा, पचास हजार, 5000 एडवांस, 9 EMI।"
                : "Example: Sold Samsung A35 to Rohit Kumar for fifty thousand, 5000 advance, 9 EMI."}
            </p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => setSpeechLang("hi")} className={`rounded-full px-3 py-1 text-sm font-semibold ${speechLang === "hi" ? "bg-trinity-yellow text-trinity-ink" : "bg-trinity-paper text-trinity-muted"}`}>हिन्दी</button>
              <button type="button" onClick={() => setSpeechLang("en")} className={`rounded-full px-3 py-1 text-sm font-semibold ${speechLang === "en" ? "bg-trinity-yellow text-trinity-ink" : "bg-trinity-paper text-trinity-muted"}`}>English</button>
            </div>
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
          placeholder={missing.length ? `Still needed: ${missing.join(", ")}` : speechLang === "hi" ? "या यहाँ हिन्दी में लिखें" : "Or type the sale in English"}
          value={transcript}
          onChange={(event) => setTranscript(event.target.value)}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={fillFromSpeech} disabled={busy !== ""} className="rounded-2xl bg-trinity-navy px-4 py-2 text-sm font-semibold text-white">
            {busy === "extract" ? "Reading…" : heard.length ? "Add the next part / अगला हिस्सा जोड़ें" : "Fill the form / फॉर्म भरें"}
          </button>
          <button type="button" onClick={() => setTranscript("")} className="rounded-2xl px-4 py-2 text-sm font-semibold text-trinity-muted">
            Clear sentence / वाक्य मिटाएँ
          </button>
          <button type="button" onClick={scanImei} className="rounded-2xl px-4 py-2 text-sm font-semibold text-trinity-blue">
            Scan IMEI
          </button>
          <div className="relative">
            <button type="button" onClick={() => setAttachOpen((open) => !open)} className="inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-semibold text-trinity-navy">
              <Paperclip size={16} />
              Attach / जोड़ें
            </button>
            {attachOpen && (
              <div className="absolute left-0 z-10 mt-2 w-52 rounded-2xl bg-white p-2 shadow-card">
                <button type="button" onClick={() => imageRef.current?.click()} className="block w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-trinity-ink hover:bg-trinity-wash">Photo / फोटो</button>
                <button type="button" onClick={() => excelRef.current?.click()} className="block w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-trinity-ink hover:bg-trinity-wash">Excel</button>
                <button type="button" onClick={() => csvRef.current?.click()} className="block w-full rounded-xl px-3 py-2 text-left text-sm font-semibold text-trinity-ink hover:bg-trinity-wash">CSV</button>
              </div>
            )}
          </div>
        </div>
        <input ref={imageRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={onImages} />
        <input ref={excelRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={onSheet} />
        <input ref={csvRef} type="file" accept=".csv,text/csv" hidden onChange={onSheet} />
        {scanNote && <p className="mt-2 text-sm text-trinity-muted">{scanNote}</p>}
        {sheetRows.length > 0 && (
          <div className="mt-4 rounded-2xl bg-trinity-wash p-3">
            <p className="text-sm font-semibold text-trinity-ink">
              {sheetRows.length} sales in this file. {sheetRows.filter((row) => row.ready).length} can be saved now.
            </p>
            <div className="mt-2 max-h-48 space-y-2 overflow-auto">
              {sheetRows.map((row, index) => (
                <div key={`${row.imei1}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm">
                  <span>{row.name || "No name"} · {row.brand} {row.model} · {row.sale_price ? inr(row.sale_price) : "No price"}</span>
                  {row.ready ? <span className="text-emerald-700">Ready</span> : (
                    <button type="button" onClick={() => applyParsed(row, "record")} className="font-semibold text-trinity-blue">
                      Fill and answer · {(row.missing || []).map((key) => missingNames[key] || key).join(", ")}
                    </button>
                  )}
                </div>
              ))}
            </div>
            {sheetRows.some((row) => row.ready) && (
              <button type="button" onClick={saveReadyRows} disabled={busy !== ""} className="mt-3 rounded-2xl bg-trinity-navy px-4 py-2 text-sm font-semibold text-white">
                Save ready sales / तैयार सेल सेव करें
              </button>
            )}
          </div>
        )}
      </section>
      <form onSubmit={onSubmit} className="rounded-3xl bg-white p-5 shadow-card">
        {guide && (
          nextQuestion ? (
            <div className="mb-4 rounded-2xl bg-trinity-wash p-3">
              <p className="text-sm font-bold text-trinity-navy">{nextQuestion.prompt}</p>
              <div className="mt-2 flex gap-2">
                <input
                  className="min-w-0 flex-1 rounded-2xl border border-black/10 px-3 py-2 outline-none"
                  value={answer}
                  placeholder={nextQuestion.placeholder}
                  onChange={(event) => setAnswer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      answerQuestion();
                    }
                  }}
                />
                <button type="button" onClick={answerQuestion} className="rounded-2xl bg-trinity-navy px-4 py-2 text-sm font-semibold text-white">Next / आगे</button>
              </div>
            </div>
          ) : (
            <p className="mb-4 rounded-2xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">All required fields are filled. Check them and save. / जरूरी फ़ील्ड भर गए। जाँच कर सेव करें।</p>
          )
        )}
        <h2 className="font-bold text-trinity-navy">Check, then save / जाँचें, फिर सेव करें</h2>
        <p className="mt-1 text-sm text-trinity-muted">Say one part, fill it, then say what is still missing. Earlier answers stay. / एक हिस्सा बोलें, भरें, फिर जो बाकी हो वह बोलें।</p>
        {missing.length > 0 && (
          <p className="mt-3 rounded-2xl bg-trinity-wash px-3 py-2 text-sm text-trinity-ink">
            Still needed / अभी बाकी: {missing.join(", ")}
          </p>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(Object.keys(fieldLabels) as Array<keyof typeof fieldLabels>).map((key) => (
            <Fragment key={key}>
            <label className="text-sm font-semibold text-trinity-ink">
              <span className="flex items-baseline justify-between gap-2">
                <span>{fieldLabels[key][0]}</span>
                <span className="text-xs font-medium text-trinity-faint">{fieldLabels[key][1]}</span>
              </span>
              <input
                ref={key === "imei1" ? imeiRef : undefined}
                className={inputClass(key)}
                value={String(draft[key as keyof Draft] ?? "")}
                onChange={(event) => update(key as keyof Draft, event.target.value)}
              />
              {(key === "imei1" || key === "imei2") && (
                <span className={`mt-1 block text-xs font-medium ${String(draft[key] ?? "") && !luhn(String(draft[key]).replace(/\D/g, "")) ? "text-red-600" : luhn(String(draft[key] ?? "").replace(/\D/g, "")) ? "text-emerald-700" : "text-trinity-faint"}`}>
                  {key === "imei2" && !draft.imei2 ? "Optional. Only if the box has a second IMEI. / दूसरा IMEI हो तभी भरें।" : imeiHint(String(draft[key] ?? ""))}
                </span>
              )}
              {fieldErrors[key] && key !== "imei1" && key !== "imei2" && <span className="mt-1 block text-xs font-medium text-red-600">{fieldErrors[key]}</span>}
            </label>
            {key === "imei2" && imeiNeedsAcceptance && (
              <div className="sm:col-span-2 rounded-2xl bg-trinity-wash px-3 py-2">
                <div className="flex items-center gap-2">
                  <input
                    id="accept-printed-imei"
                    type="checkbox"
                    checked={acceptPrinted}
                    onChange={(event) => setAcceptPrinted(event.target.checked)}
                    className="accent-trinity-blue"
                  />
                  <label htmlFor="accept-printed-imei" className="text-sm font-semibold text-trinity-ink">
                    Accept printed IMEI / बॉक्स का IMEI सही है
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
                    The last digit is worked out from the first 14. This number fails that check, so a digit may be wrong. Tick this only after you have read all 15 digits on the box. The sale then stores the number as written. It must still be 15 digits.
                    <span className="mt-1 block">आखिरी अंक पहले 14 अंकों से बनता है। यह नंबर उस जाँच में फेल है। बॉक्स से 15 अंक पढ़ लेने के बाद ही टिक करें। सेल में वही नंबर दर्ज होगा।</span>
                  </p>
                )}
              </div>
            )}
            </Fragment>
          ))}
          <label className="text-sm font-semibold text-trinity-ink">
            <span className="flex items-baseline justify-between gap-2">
              <span>Payment</span>
              <span className="text-xs font-medium text-trinity-faint">भुगतान</span>
            </span>
            <select className="mt-1 w-full rounded-2xl border border-black/10 px-3 py-3" value={draft.payment_type} onChange={(event) => update("payment_type", event.target.value as Draft["payment_type"])}>
              <option value="cash">Cash / नकद</option>
              <option value="upi">UPI</option>
              <option value="card">Card / कार्ड</option>
              <option value="emi">EMI / किस्त</option>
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
          Customer agrees to WhatsApp EMI reminders / ग्राहक रिमाइंडर के लिए राज़ी है
        </label>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        <button disabled={busy !== ""} className="mt-5 w-full rounded-2xl bg-trinity-yellow py-3 font-bold text-trinity-ink disabled:opacity-60 sm:w-auto sm:px-8">
          {busy === "save" ? "Saving…" : "Confirm and save / सेव करें"}
        </button>
      </form>
    </div>
  );
}
