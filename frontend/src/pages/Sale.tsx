import { Check, FileSpreadsheet, FileText, Image as ImageIcon, Info, Mic, Plus, ScanLine, Send, Settings, Square } from "lucide-react";
import { ChangeEvent, FormEvent, Fragment, useEffect, useMemo, useRef, useState } from "react";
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

type ChatTurn = { id: number; from: "you" | "shop"; text: string };

const CHAT_KEY = "dezora_sale_chat";
const welcomeTurn: ChatTurn = {
  id: 0,
  from: "shop",
  text: "Describe the sale in English. Use + to add a photo or file. The gear beside the mic changes language.",
};

type StoredChat = {
  turns: ChatTurn[];
  nextId: number;
  draft: Draft;
  speechLang: "en" | "hi";
  acceptPrinted: boolean;
  guide: boolean;
  transcript: string;
};

function readStoredChat(): StoredChat | null {
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredChat>;
    if (!Array.isArray(parsed.turns) || parsed.turns.length === 0) return null;
    const turns = parsed.turns.filter(
      (turn): turn is ChatTurn =>
        Boolean(turn) && (turn.from === "you" || turn.from === "shop") && typeof turn.text === "string" && typeof turn.id === "number",
    );
    if (!turns.length) return null;
    return {
      turns,
      nextId: Number(parsed.nextId) || turns.length,
      draft: { ...emptyDraft, ...(parsed.draft ?? {}) },
      speechLang: parsed.speechLang === "hi" ? "hi" : "en",
      acceptPrinted: Boolean(parsed.acceptPrinted),
      guide: Boolean(parsed.guide),
      transcript: typeof parsed.transcript === "string" ? parsed.transcript : "",
    };
  } catch {
    return null;
  }
}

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
  const [savedChat] = useState(() => readStoredChat());
  const [speechLang, setSpeechLang] = useState<"hi" | "en">(savedChat?.speechLang ?? "en");
  const [transcript, setTranscript] = useState(savedChat?.transcript ?? "");
  const [draft, setDraft] = useState<Draft>(savedChat?.draft ?? emptyDraft);
  const [heard, setHeard] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState<"extract" | "save" | "">("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanNote, setScanNote] = useState("");
  const [acceptPrinted, setAcceptPrinted] = useState(savedChat?.acceptPrinted ?? false);
  const [imeiHelpOpen, setImeiHelpOpen] = useState(false);
  const [guide, setGuide] = useState(savedChat?.guide ?? false);
  const [answer, setAnswer] = useState("");
  const [sheetRows, setSheetRows] = useState<ParsedSale[]>([]);
  const [turns, setTurns] = useState<ChatTurn[]>(savedChat?.turns ?? [welcomeTurn]);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const turnId = useRef(savedChat?.nextId ?? 1);
  const chatEnd = useRef<HTMLDivElement | null>(null);
  const recognition = useRef<SpeechRecognition | null>(null);
  const keepListening = useRef(false);
  const heardBase = useRef("");
  const spoken = useRef("");
  const listenGeneration = useRef(0);
  const imeiRef = useRef<HTMLInputElement | null>(null);
  const imageRef = useRef<HTMLInputElement | null>(null);
  const excelRef = useRef<HTMLInputElement | null>(null);
  const csvRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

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

  useEffect(() => {
    const payload: StoredChat = {
      turns,
      nextId: turnId.current,
      draft,
      speechLang,
      acceptPrinted,
      guide,
      transcript,
    };
    localStorage.setItem(CHAT_KEY, JSON.stringify(payload));
  }, [acceptPrinted, draft, guide, speechLang, transcript, turns]);

  function say(from: "you" | "shop", text: string) {
    const id = turnId.current;
    turnId.current += 1;
    setTurns((current) => [...current, { id, from, text }]);
  }

  function answerQuestion() {
    if (!nextQuestion || !answer.trim()) return;
    say("you", answer.trim());
    update(nextQuestion.key, answer.trim());
    setAnswer("");
  }

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns, nextQuestion, listening, sheetRows.length]);

  useEffect(() => {
    const box = composerRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 280)}px`;
  }, [transcript, answer, nextQuestion]);

  function startSpeech() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) {
      setError("This browser has no microphone. Type the sale instead. / इस ब्राउज़र में माइक नहीं है। लिखकर भरें।");
      return;
    }
    const generation = listenGeneration.current + 1;
    listenGeneration.current = generation;
    const previous = recognition.current;
    recognition.current = null;
    keepListening.current = false;
    previous?.stop();
    const session = new Ctor();
    session.lang = speechLang === "hi" ? "hi-IN" : "en-IN";
    session.interimResults = true;
    session.continuous = true;
    heardBase.current = transcript.trim();
    spoken.current = transcript.trim();
    let lastStart = 0;
    let quickEnds = 0;
    session.onresult = (event) => {
      let interim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const piece = event.results[index][0].transcript.trim();
        if (!piece) continue;
        if (event.results[index].isFinal) heardBase.current = [heardBase.current, piece].filter(Boolean).join(" ");
        else interim = [interim, piece].filter(Boolean).join(" ");
      }
      const combined = [heardBase.current, interim].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      spoken.current = combined;
      setTranscript(combined);
      quickEnds = 0;
    };
    session.onerror = (event) => {
      const code = (event as Event & { error?: string }).error || "";
      if (code === "no-speech" || code === "aborted") return;
      keepListening.current = false;
      setListening(false);
      setError(code === "not-allowed"
        ? "Allow the microphone in the browser, then tap the mic again. / ब्राउज़र में माइक की अनुमति दें।"
        : "The microphone stopped. Tap it again or type the sale. / माइक रुक गया। फिर से दबाएँ या लिखें।");
    };
    session.onend = () => {
      heardBase.current = spoken.current;
      if (!keepListening.current || listenGeneration.current !== generation) {
        if (listenGeneration.current === generation) setListening(false);
        return;
      }
      if (Date.now() - lastStart < 500) {
        quickEnds += 1;
        if (quickEnds > 4) {
          keepListening.current = false;
          setListening(false);
          setError("The microphone stopped. Tap it again or type the sale. / माइक रुक गया। फिर से दबाएँ या लिखें।");
          return;
        }
      } else {
        quickEnds = 0;
      }
      window.setTimeout(() => {
        if (!keepListening.current || listenGeneration.current !== generation) return;
        try {
          lastStart = Date.now();
          session.start();
        } catch {
          keepListening.current = false;
          setListening(false);
        }
      }, 250);
    };
    recognition.current = session;
    keepListening.current = true;
    setError("");
    setListening(true);
    lastStart = Date.now();
    session.start();
  }

  function stopSpeech() {
    listenGeneration.current += 1;
    keepListening.current = false;
    recognition.current?.stop();
    recognition.current = null;
    setListening(false);
  }

  useEffect(() => () => {
    keepListening.current = false;
    recognition.current?.stop();
  }, []);

  async function fillFromSpeech() {
    if (listening) stopSpeech();
    if (!transcript.trim()) {
      setError("Say the sale, or type it, before filling the form.");
      return;
    }
    setBusy("extract");
    const said = transcript.trim();
    if (!said) {
      setError("Say the sale, or type it, before filling the form.");
      return;
    }
    say("you", said);
    setBusy("extract");
    setError("");
    try {
      const parsed = await api<ParsedSale>("/api/sales/extract", { method: "POST", body: JSON.stringify({ text: said, language: speechLang, current: draft }) }, token);
      const talksPayment = /emi|किस्त|advance|एडवांस|cash|नकद|upi|card|अग्रिम/i.test(said);
      const changed = applyParsed(parsed, "partial", talksPayment);
      setTranscript("");
      if (!changed) {
        const note = speechLang === "hi" ? "इस बात में कोई नया फ़ील्ड नहीं मिला। दोबारा बोलें।" : "Nothing new was found in that sentence. Say the missing part again.";
        setError(note);
        say("shop", note);
      } else {
        say("shop", "I filled what I could. Answer the next question in this chat.");
      }
    } catch (err) {
      const note = err instanceof ApiError ? err.message : "Could not read that sale.";
      setError(note);
      say("shop", note);
    } finally {
      setBusy("");
    }
  }

  async function onImages(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []).slice(0, 4);
    event.target.value = "";
    setSectionsOpen(false);
    if (!files.length) return;
    say("you", files.length === 1 ? "Photo attached." : `${files.length} photos attached.`);
    setBusy("extract");
    setError("");
    const body = new FormData();
    files.forEach((file) => body.append("files", file));
    body.append("language", speechLang);
    body.append("current", JSON.stringify(draft));
    try {
      const parsed = await api<ParsedSale>("/api/sales/extract-image", { method: "POST", body }, token);
      const changed = applyParsed(parsed, "partial");
      if (!changed) {
        const note = speechLang === "hi" ? "फोटो में कोई फ़ील्ड नहीं मिला। अगला सवाल भरें।" : "No fields were readable in the photo. Answer the next question.";
        setError(note);
        say("shop", note);
      } else {
        say("shop", "I read the photo and filled what I could. Answer the next question here.");
      }
    } catch (err) {
      const note = err instanceof ApiError ? err.message : "Could not read that photo.";
      setError(note);
      say("shop", note);
    } finally {
      setBusy("");
    }
  }

  async function onSheet(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setSectionsOpen(false);
    if (!file) return;
    say("you", `File attached: ${file.name}`);
    setBusy("extract");
    setError("");
    const body = new FormData();
    body.append("file", file);
    try {
      const parsed = await api<{ rows: ParsedSale[] }>("/api/sales/extract-sheet", { method: "POST", body }, token);
      if (parsed.rows.length === 1) {
        applyParsed(parsed.rows[0], "record");
        setSheetRows([]);
        say("shop", "I filled the form from that file. Answer the next question here.");
      } else {
        setSheetRows(parsed.rows);
        const ready = parsed.rows.filter((row) => row.ready).length;
        say("shop", `${parsed.rows.length} sales are in this file. ${ready} can be saved now. The rest can be filled from this chat.`);
      }
    } catch (err) {
      const note = err instanceof ApiError ? err.message : "Could not read that file.";
      setError(note);
      say("shop", note);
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
            chat: [
              ...turns.filter((turn) => turn.text.trim()).map((turn) => ({ role: turn.from, text: turn.text.trim() })),
              ...(transcript.trim() ? [{ role: "you" as const, text: transcript.trim() }] : []),
            ],
          }),
        },
        token,
      );
      localStorage.removeItem(CHAT_KEY);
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
      <section className="relative z-10 overflow-visible rounded-3xl bg-white shadow-card">
        <div className="border-b border-black/5 px-4 py-3">
          <p className="font-bold text-trinity-navy">Sale chat</p>
          <p className="text-xs text-trinity-muted">{speechLang === "en" ? "English" : "हिन्दी"}{listening ? " · listening" : ""}</p>
        </div>
        <div className="max-h-96 space-y-3 overflow-auto bg-[#f7f8fa] px-4 py-4">
          {turns.map((turn) => (
            <div key={turn.id} className={`flex ${turn.from === "you" ? "justify-end" : "justify-start"}`}>
              <p className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${turn.from === "you" ? "bg-trinity-navy text-white" : "bg-white text-trinity-ink shadow-card"}`}>{turn.text}</p>
            </div>
          ))}
          {listening && (
            <div className="flex items-end gap-1">
              {[0, 1, 2, 3, 4].map((bar) => (
                <span key={bar} className="wave-bar h-6 w-1.5 rounded-full bg-trinity-blue" style={{ animationDelay: `${bar * 0.1}s` }} />
              ))}
              <button type="button" onClick={stopSpeech} className="ml-2 inline-flex items-center gap-1 rounded-full bg-trinity-navy px-3 py-1 text-xs font-semibold text-white">
                <Square size={12} /> Stop
              </button>
            </div>
          )}
          {scanNote && <p className="text-sm text-trinity-muted">{scanNote}</p>}
          {sheetRows.length > 0 && (
            <div className="rounded-2xl bg-white p-3 shadow-card">
              <p className="text-sm font-semibold text-trinity-ink">{sheetRows.length} sales in this file. {sheetRows.filter((row) => row.ready).length} can be saved now.</p>
              <div className="mt-2 max-h-40 space-y-2 overflow-auto">
                {sheetRows.map((row, index) => (
                  <div key={`${row.imei1}-${index}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>{row.name || "No name"} · {row.brand} {row.model} · {row.sale_price ? inr(row.sale_price) : "No price"}</span>
                    {row.ready ? <span className="text-emerald-700">Ready</span> : (
                      <button type="button" onClick={() => applyParsed(row, "record")} className="font-semibold text-trinity-blue">Fill and answer · {(row.missing || []).map((key) => missingNames[key] || key).join(", ")}</button>
                    )}
                  </div>
                ))}
              </div>
              {sheetRows.some((row) => row.ready) && (
                <button type="button" onClick={saveReadyRows} disabled={busy !== ""} className="mt-3 rounded-2xl bg-trinity-navy px-4 py-2 text-sm font-semibold text-white">Save ready sales</button>
              )}
            </div>
          )}
          {guide && nextQuestion && (
            <div className="rounded-2xl bg-trinity-wash px-3 py-2 text-sm font-semibold text-trinity-navy">{nextQuestion.prompt}</div>
          )}
          {guide && !nextQuestion && (
            <p className="rounded-2xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">All required fields are filled. Check the form and save.</p>
          )}
          {error && <p className="text-sm text-red-700">{error}</p>}
          <div ref={chatEnd} />
        </div>
        <div className="border-t border-black/5 p-3">
          <div className="flex items-end gap-2 rounded-3xl border border-black/10 bg-white px-2 py-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => { setSettingsOpen(false); setSectionsOpen((open) => !open); }}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-trinity-navy hover:bg-trinity-paper"
                aria-label="Add"
                aria-expanded={sectionsOpen}
              >
                <Plus size={18} />
              </button>
              {sectionsOpen && (
                <div className="absolute left-0 top-full z-30 mt-2 w-60 overflow-hidden rounded-xl border border-black/10 bg-white py-1 shadow-lg">
                  <button type="button" onClick={() => { setSectionsOpen(false); imageRef.current?.click(); }} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <ImageIcon size={16} className="text-trinity-muted" />
                    Photos
                  </button>
                  <button type="button" onClick={() => { setSectionsOpen(false); excelRef.current?.click(); }} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <FileSpreadsheet size={16} className="text-trinity-muted" />
                    Excel
                  </button>
                  <button type="button" onClick={() => { setSectionsOpen(false); csvRef.current?.click(); }} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <FileText size={16} className="text-trinity-muted" />
                    CSV
                  </button>
                  <button type="button" onClick={() => { setSectionsOpen(false); scanImei(); }} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <ScanLine size={16} className="text-trinity-muted" />
                    Scan IMEI
                  </button>
                </div>
              )}
            </div>
            <textarea
              ref={composerRef}
              rows={1}
              className="max-h-[280px] min-h-10 flex-1 resize-none overflow-y-auto bg-transparent px-1 py-2 text-sm leading-5 outline-none"
              placeholder={nextQuestion ? nextQuestion.placeholder : speechLang === "hi" ? "हिन्दी में लिखें" : "Describe the sale"}
              value={nextQuestion ? answer : transcript}
              onChange={(event) => (nextQuestion ? setAnswer(event.target.value) : setTranscript(event.target.value))}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (nextQuestion) answerQuestion();
                  else void fillFromSpeech();
                }
              }}
            />
            {(nextQuestion ? answer.trim() : transcript.trim()) && (
              <button
                type="button"
                onClick={() => (nextQuestion ? answerQuestion() : void fillFromSpeech())}
                disabled={busy !== ""}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-trinity-navy disabled:opacity-60"
                aria-label={nextQuestion ? "Answer" : "Send"}
              >
                <Send size={16} />
              </button>
            )}
            <div className="relative">
              <button
                type="button"
                onClick={() => { setSectionsOpen(false); setSettingsOpen((open) => !open); }}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-trinity-navy hover:bg-trinity-paper"
                aria-label="Settings"
                aria-expanded={settingsOpen}
              >
                <Settings size={16} />
              </button>
              {settingsOpen && (
                <div className="absolute right-0 top-full z-30 mt-2 w-48 overflow-hidden rounded-xl border border-black/10 bg-white py-1 shadow-lg">
                  <p className="px-3 py-1.5 text-xs font-medium text-trinity-faint">Language</p>
                  <button type="button" onClick={() => setSpeechLang("en")} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <span className="flex-1">English</span>
                    {speechLang === "en" && <Check size={16} className="text-trinity-blue" />}
                  </button>
                  <button type="button" onClick={() => setSpeechLang("hi")} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <span className="flex-1">हिन्दी</span>
                    {speechLang === "hi" && <Check size={16} className="text-trinity-blue" />}
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={listening ? stopSpeech : startSpeech}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-trinity-navy text-white"
              aria-label={listening ? "Stop microphone" : "Start microphone"}
            >
              {listening ? <Square size={14} /> : <Mic size={16} />}
            </button>
          </div>
        </div>
        <input ref={imageRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden onChange={onImages} />
        <input ref={excelRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={onSheet} />
        <input ref={csvRef} type="file" accept=".csv,text/csv" hidden onChange={onSheet} />
      </section>
      <form onSubmit={onSubmit} className="rounded-3xl bg-white p-5 shadow-card">
        <h2 className="text-lg font-bold text-trinity-navy">Check, then save</h2>
        {missing.length > 0 && <p className="mt-1 text-sm text-trinity-muted">Still needed: {missing.join(", ")}</p>}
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
