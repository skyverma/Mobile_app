import { Check, FileSpreadsheet, FileText, Image as ImageIcon, Info, Mic, Plus, ScanLine, Send, Settings, Square, X } from "lucide-react";
import { ChangeEvent, FormEvent, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { inr } from "../lib/format";

type Draft = {
  name: string;
  mobile: string;
  address: string;
  pan: string;
  aadhaar: string;
  brand: string;
  model: string;
  variant_color: string;
  imei1: string;
  imei2: string;
  sale_price: string;
  down_payment: string;
  emi_count: string;
  emi_monthly: string;
  emi_frequency: EmiGapId;
  payment_type: "cash" | "upi" | "card" | "emi";
  notes: string;
  reminder_consent: boolean;
};

const emptyDraft: Draft = {
  name: "",
  mobile: "",
  address: "",
  pan: "",
  aadhaar: "",
  brand: "",
  model: "",
  variant_color: "",
  imei1: "",
  imei2: "",
  sale_price: "",
  down_payment: "",
  emi_count: "",
  emi_monthly: "",
  emi_frequency: "monthly",
  payment_type: "cash",
  notes: "",
  reminder_consent: true,
};

const fieldLabels: Record<string, string> = {
  name: "Customer",
  mobile: "Mobile",
  address: "Address",
  pan: "PAN",
  aadhaar: "Aadhaar",
  brand: "Brand",
  model: "Model",
  variant_color: "Colour",
  imei1: "IMEI",
  imei2: "IMEI 2",
  sale_price: "Price",
  down_payment: "Down payment",
  emi_count: "Months",
  emi_monthly: "Each month",
  notes: "Notes",
};

type EmiGapId = "monthly" | "quarterly" | "half_yearly" | "yearly";

const EMI_GAPS: Array<{ id: EmiGapId; label: string; count: string; each: string; one: string; many: string; due: string }> = [
  { id: "monthly", label: "Monthly", count: "Months", each: "Each month", one: "month", many: "months", due: "Due on the same day each month." },
  { id: "quarterly", label: "Quarterly", count: "Quarters", each: "Each quarter", one: "quarter", many: "quarters", due: "Due on the same day every 3 months." },
  { id: "half_yearly", label: "Every 6 months", count: "How many", each: "Each payment", one: "payment", many: "payments", due: "Due on the same day every 6 months." },
  { id: "yearly", label: "Yearly", count: "Years", each: "Each year", one: "year", many: "years", due: "Due on the same day each year." },
];

function emiGap(id: string | undefined) {
  return EMI_GAPS.find((item) => item.id === id) ?? EMI_GAPS[0];
}

const requiredKeys = new Set(["name", "mobile", "brand", "model", "imei1", "sale_price", "emi_count", "emi_monthly"]);

function fillCalculatedEmi(next: Draft, edited: "count" | "monthly" | "money"): Draft {
  if (next.payment_type !== "emi") return next;
  const priceN = Number(next.sale_price || 0);
  const downN = Number(next.down_payment || 0);
  const restN = priceN - downN;
  if (restN <= 0) return next;
  const countN = Number(next.emi_count || 0);
  const monthlyN = Number(next.emi_monthly || 0);
  const fromCount = () => {
    if (countN < 1) return;
    const plan = emiAmounts(restN, countN, 0);
    if (plan?.[0]) next.emi_monthly = String(plan[0]);
  };
  const fromMonthly = () => {
    if (monthlyN < 1) return;
    const plan = emiAmounts(restN, 0, monthlyN);
    if (plan?.length) next.emi_count = String(plan.length);
  };
  if (edited === "monthly") fromMonthly();
  else if (edited === "count") fromCount();
  else if (countN >= 1) fromCount();
  else fromMonthly();
  return next;
}

function emiAmounts(rest: number, months: number, monthly: number): number[] | null {
  const hasMonths = months >= 1;
  const hasMonthly = monthly >= 1;
  if (rest <= 0 || (!hasMonths && !hasMonthly)) return null;
  if (hasMonths && !hasMonthly) {
    if (months > rest) return null;
    const base = Math.floor(rest / months);
    return Array(months - 1).fill(base).concat(base + (rest % months));
  }
  if (hasMonthly && !hasMonths) {
    if (monthly >= rest) return [rest];
    const full = Math.floor(rest / monthly);
    const leftover = rest % monthly;
    return Array(full).fill(monthly).concat(leftover ? [leftover] : []);
  }
  if (monthly * months === rest) return Array(months).fill(monthly);
  if (monthly * months < rest) {
    const last = rest - monthly * (months - 1);
    if (last <= 0) return null;
    return Array(months - 1).fill(monthly).concat(last);
  }
  if (monthly >= rest) return [rest];
  const full = Math.floor(rest / monthly);
  const leftover = rest % monthly;
  return Array(full).fill(monthly).concat(leftover ? [leftover] : []);
}

function emiSentence(rest: number, amounts: number[] | null, price = 0, asked = 0, frequency = "monthly"): string {
  const gap = emiGap(frequency);
  const word = (count: number) => (count === 1 ? gap.one : gap.many);
  if (price <= 0) {
    return gap.id === "monthly"
      ? "Enter the price, then the months or the amount each month."
      : "Enter the price, then how many payments or the amount of each one.";
  }
  if (rest < 0) return "The down payment is more than the price.";
  if (rest === 0) return "The down payment covers the price. Choose full payment, or lower the down payment.";
  if (!amounts) {
    return gap.id === "monthly"
      ? "Enter the months, the amount each month, or both."
      : "Enter how many payments, the amount of each one, or both.";
  }
  const regular = amounts[0];
  const last = amounts[amounts.length - 1];
  const count = amounts.length;
  const cover = rest === price
    ? `That covers ${inr(rest)}.`
    : `That covers the ${inr(rest)} left after the down payment.`;
  if (asked > count && amounts.every((item) => item === regular)) {
    return `${asked} ${word(asked)} at ${inr(regular)} would collect more than is left, so this is ${count} ${word(count)} of ${inr(regular)}. ${cover}`;
  }
  if (amounts.every((item) => item === regular)) {
    return `${count} ${word(count)} of ${inr(regular)}. ${cover}`;
  }
  const same = amounts.filter((item) => item === regular).length;
  const lastName = gap.id === "half_yearly" ? "payment" : gap.one;
  if (same === count - 1) {
    return `${same} ${word(same)} of ${inr(regular)}, then ${inr(last)} in the last ${lastName}. ${cover}`;
  }
  return `${count} ${word(count)}. ${cover}`;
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
  emi_frequency?: EmiGapId;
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

type ChatTurn = { id: number; from: "you" | "shop"; text: string; images?: string[] };

type PendingPhoto = { id: number; file: File; url: string };

const AI_MODELS = [
  { id: "claude-haiku-4.5", label: "Claude Haiku 4.5" },
  { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
  { id: "claude-sonnet-4.6", label: "Claude Sonnet 4.6" },
  { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash" },
  { id: "gpt-5.2", label: "GPT-5.2" },
] as const;

type AiModelId = (typeof AI_MODELS)[number]["id"];

function isAiModel(value: unknown): value is AiModelId {
  return AI_MODELS.some((item) => item.id === value);
}

const CHAT_KEY = "dezora_sale_chat";
const welcomeTurn: ChatTurn = {
  id: 0,
  from: "shop",
  text: "Describe the sale in English. Use + to add a photo or file. The gear beside the mic changes language and the AI model.",
};

type StoredChat = {
  turns: ChatTurn[];
  nextId: number;
  draft: Draft;
  speechLang: "en" | "hi";
  aiModel: AiModelId;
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
    const oldWelcome = "Describe the sale in English. Use + to add a photo or file. The gear beside the mic changes language.";
    if (turns[0]?.id === 0 && turns[0].text === oldWelcome) turns[0] = { ...turns[0], text: welcomeTurn.text };
    return {
      turns,
      nextId: Number(parsed.nextId) || turns.length,
      draft: { ...emptyDraft, ...(parsed.draft ?? {}) },
      speechLang: parsed.speechLang === "hi" ? "hi" : "en",
      aiModel: isAiModel(parsed.aiModel) ? parsed.aiModel : "claude-haiku-4.5",
      acceptPrinted: Boolean(parsed.acceptPrinted),
      guide: Boolean(parsed.guide),
      transcript: typeof parsed.transcript === "string" ? parsed.transcript : "",
    };
  } catch {
    return null;
  }
}

function imeiDigits(value: string) {
  return value.replace(/\D/g, "");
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

export function SalePage() {
  const { token } = useAuth();
  const navigate = useNavigate();
  const [savedChat] = useState(() => readStoredChat());
  const [speechLang, setSpeechLang] = useState<"hi" | "en">(savedChat?.speechLang ?? "en");
  const [aiModel, setAiModel] = useState<AiModelId>(savedChat?.aiModel ?? "claude-haiku-4.5");
  const [transcript, setTranscript] = useState(savedChat?.transcript ?? "");
  const [draft, setDraft] = useState<Draft>(savedChat?.draft ?? emptyDraft);
  const [heard, setHeard] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState<"extract" | "save" | "">("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanNote, setScanNote] = useState("");
  const [stockNote, setStockNote] = useState("");
  const [acceptPrinted, setAcceptPrinted] = useState(savedChat?.acceptPrinted ?? false);
  const [imeiHelpOpen, setImeiHelpOpen] = useState(false);
  const [guide, setGuide] = useState(savedChat?.guide ?? false);
  const [sheetRows, setSheetRows] = useState<ParsedSale[]>([]);
  const [turns, setTurns] = useState<ChatTurn[]>(savedChat?.turns ?? [welcomeTurn]);
  const [pendingPhotos, setPendingPhotos] = useState<PendingPhoto[]>([]);
  const pendingPhotosRef = useRef<PendingPhoto[]>([]);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const turnId = useRef(savedChat?.nextId ?? 1);
  const photoId = useRef(1);
  const sending = useRef(false);
  const chatEnd = useRef<HTMLDivElement | null>(null);
  const recognition = useRef<SpeechRecognition | null>(null);
  const keepListening = useRef(false);
  const heardBase = useRef(savedChat?.transcript ?? "");
  const spoken = useRef(savedChat?.transcript ?? "");
  const listenGeneration = useRef(0);
  const imeiRef = useRef<HTMLInputElement | null>(null);
  const imageRef = useRef<HTMLInputElement | null>(null);
  const excelRef = useRef<HTMLInputElement | null>(null);
  const csvRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const price = Number(draft.sale_price || 0);
  const down = Number(draft.down_payment || 0);
  const count = Number(draft.emi_count || 0);
  const rest = price - down;
  const monthly = Number(draft.emi_monthly || 0);
  const amounts = useMemo(
    () => (draft.payment_type === "emi" ? emiAmounts(rest, count, monthly) : null),
    [count, draft.payment_type, monthly, rest],
  );

  const missing = [
    draft.name.trim().length < 2 ? "Customer" : "",
    !/^[6-9]\d{9}$/.test(draft.mobile) ? "Mobile" : "",
    !draft.brand.trim() ? "Brand" : "",
    !draft.model.trim() ? "Model" : "",
    !(luhn(draft.imei1) || (acceptPrinted && /^\d{15}$/.test(draft.imei1))) ? "IMEI" : "",
    price <= 0 ? "Price" : "",
    draft.payment_type === "emi" && !amounts ? "EMI plan" : "",
  ].filter(Boolean);
  const onEmi = draft.payment_type === "emi";

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => {
      const next = { ...current, [key]: value };
      if (key === "emi_monthly") return fillCalculatedEmi(next, "monthly");
      if (key === "emi_count") return fillCalculatedEmi(next, "count");
      if (key === "sale_price" || key === "down_payment" || key === "payment_type") return fillCalculatedEmi(next, "money");
      return next;
    });
    if (key === "imei1" || key === "imei2") setAcceptPrinted(false);
  }

  useEffect(() => {
    const imei = imeiDigits(draft.imei1);
    if (imei.length !== 15) {
      setStockNote("");
      return;
    }
    let cancelled = false;
    api<{
      found: boolean;
      status?: string;
      brand?: string;
      model?: string;
      variant_color?: string;
      imei2?: string;
      selling_price?: number;
    }>(`/api/inventory/lookup?imei=${imei}`, {}, token)
      .then((hit) => {
        if (cancelled) return;
        if (!hit.found) {
          setStockNote("");
          return;
        }
        if (hit.status !== "in_stock") {
          setStockNote("This phone is already sold.");
          return;
        }
        setDraft((current) => {
          if (imeiDigits(current.imei1) !== imei) return current;
          const next = {
            ...current,
            brand: hit.brand || current.brand,
            model: hit.model || current.model,
            variant_color: hit.variant_color || current.variant_color,
            imei2: hit.imei2 && hit.imei2 !== imei ? hit.imei2 : current.imei2,
            sale_price: current.sale_price || (hit.selling_price ? String(hit.selling_price) : current.sale_price),
          };
          return fillCalculatedEmi(next, "money");
        });
        setStockNote(`${hit.brand} ${hit.model} is in the shop. Details filled.`);
      })
      .catch(() => {
        if (!cancelled) setStockNote("");
      });
    return () => {
      cancelled = true;
    };
  }, [draft.imei1, token]);

  function chooseSale(kind: "full" | "emi") {
    setDraft((current) => fillCalculatedEmi({
      ...current,
      payment_type: kind === "emi" ? "emi" : current.payment_type === "emi" ? "cash" : current.payment_type,
    }, "money"));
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
      if (!value || String(next[key] ?? "") === value) return;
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
    if (parsed.emi_frequency && parsed.emi_frequency !== next.emi_frequency) {
      next.emi_frequency = parsed.emi_frequency;
      changed.push("emi_frequency");
    }
    if (parsed.notes) apply("notes", parsed.notes);
    if ((mode === "record" || talksPayment) && parsed.payment_type && parsed.payment_type !== next.payment_type) {
      next.payment_type = parsed.payment_type;
      changed.push("payment_type");
    } else if ((parsed.emi_count || (parsed.emi_frequency && parsed.emi_frequency !== "monthly")) && next.payment_type !== "emi") {
      next.payment_type = "emi";
      changed.push("payment_type");
    }
    if (next.imei2 && next.imei2 === next.imei1) next.imei2 = "";
    const beforeMonthly = next.emi_monthly;
    const beforeCount = next.emi_count;
    fillCalculatedEmi(next, parsed.emi_count ? "count" : "money");
    if (next.emi_monthly && next.emi_monthly !== beforeMonthly) changed.push("emi_monthly");
    if (next.emi_count && next.emi_count !== beforeCount && !changed.includes("emi_count")) changed.push("emi_count");
    setDraft(next);
    setHeard(changed);
    setGuide(true);
    setFieldErrors({});
    const ready = next.name.trim().length >= 2
      && /^[6-9]\d{9}$/.test(next.mobile)
      && Boolean(next.brand.trim() && next.model.trim())
      && (luhn(next.imei1) || (acceptPrinted && /^\d{15}$/.test(next.imei1)))
      && Number(next.sale_price || 0) > 0;
    return { changed, ready };
  }

  useEffect(() => {
    const payload: StoredChat = {
      turns: turns.map(({ id, from, text }) => ({ id, from, text })),
      nextId: turnId.current,
      draft,
      speechLang,
      aiModel,
      acceptPrinted,
      guide,
      transcript,
    };
    localStorage.setItem(CHAT_KEY, JSON.stringify(payload));
  }, [acceptPrinted, aiModel, draft, guide, speechLang, transcript, turns]);

  function say(from: "you" | "shop", text: string, images: string[] = []) {
    const id = turnId.current;
    turnId.current += 1;
    setTurns((current) => [...current, { id, from, text, images }]);
  }

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns, nextQuestion, listening, sheetRows.length, pendingPhotos.length, busy]);

  useEffect(() => {
    const box = composerRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 280)}px`;
  }, [transcript, nextQuestion]);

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
      if (listenGeneration.current !== generation) return;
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
    keepListening.current = false;
    const session = recognition.current;
    const generation = listenGeneration.current;
    recognition.current = null;
    setListening(false);
    if (!session) {
      listenGeneration.current += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (listenGeneration.current === generation) listenGeneration.current += 1;
        heardBase.current = spoken.current;
        resolve();
      };
      session.onend = finish;
      try {
        session.stop();
      } catch {
        finish();
      }
      window.setTimeout(finish, 800);
    });
  }

  useEffect(() => () => {
    keepListening.current = false;
    recognition.current?.stop();
  }, []);

  function clearComposer() {
    spoken.current = "";
    heardBase.current = "";
    setTranscript("");
  }

  async function fillFromSpeech() {
    if (sending.current) return;
    if (listening || keepListening.current) await stopSpeech();
    const said = (spoken.current || transcript).trim();
    const photos = pendingPhotosRef.current;
    if (!said && !photos.length) {
      setError(speechLang === "hi" ? "पहले बोलें या लिखें, फिर भेजें।" : "Say the sale, or type it, before filling the form.");
      return;
    }
    const waiting = nextQuestion?.key ?? "";
    const files = photos.map((photo) => photo.file);
    const caption = said || (files.length === 1 ? "Photo" : `${files.length} photos`);
    say("you", caption, photos.map((photo) => photo.url));
    pendingPhotosRef.current = [];
    setPendingPhotos([]);
    clearComposer();
    sending.current = true;
    setBusy("extract");
    setError("");
    try {
      let parsed: ParsedSale;
      if (files.length) {
        const body = new FormData();
        files.forEach((file) => body.append("files", file));
        body.append("language", speechLang);
        body.append("model", aiModel);
        body.append("current", JSON.stringify(draft));
        body.append("prompt", said);
        body.append("focus", waiting);
        parsed = await api<ParsedSale>("/api/sales/extract-image", { method: "POST", body }, token);
      } else {
        parsed = await api<ParsedSale>(
          "/api/sales/extract",
          { method: "POST", body: JSON.stringify({ text: said, language: speechLang, current: draft, focus: waiting, model: aiModel }) },
          token,
        );
      }
      const talksPayment = /emi|किस्त|advance|एडवांस|cash|नकद|upi|card|अग्रिम/i.test(said);
      const { changed, ready } = applyParsed(parsed, "partial", talksPayment);
      if (!changed.length) {
        const note = speechLang === "hi" ? "इस बात में कोई नया फ़ील्ड नहीं मिला। दोबारा बोलें।" : "Nothing new was found in that sentence. Say the missing part again.";
        setError(note);
        say("shop", note);
      } else {
        const names = changed.map((key) => fieldLabels[key] || (key === "payment_type" ? "Payment" : key));
        const filled = speechLang === "hi" ? `भर दिया: ${names.join(", ")}।` : `Filled ${names.join(", ")}.`;
        const follow = ready
          ? (speechLang === "hi" ? " फ़ॉर्म जाँचकर सेव करें।" : " Check the form and save.")
          : (speechLang === "hi" ? " अगला जवाब बोलें या लिखें।" : " Say or type the next answer.");
        say("shop", `${filled}${follow}`);
      }
    } catch (err) {
      const note = err instanceof ApiError ? err.message : "Could not read that sale.";
      setError(note);
      say("shop", note);
    } finally {
      sending.current = false;
      setBusy("");
    }
  }

  function onImages(event: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    setSectionsOpen(false);
    if (!picked.length) return;
    const room = 4 - pendingPhotosRef.current.length;
    const added = picked.slice(0, Math.max(room, 0)).map((file) => ({
      id: photoId.current++,
      file,
      url: URL.createObjectURL(file),
    }));
    const next = [...pendingPhotosRef.current, ...added];
    pendingPhotosRef.current = next;
    setPendingPhotos(next);
    if (picked.length > room) {
      setError(speechLang === "hi" ? "एक बार में 4 फ़ोटो। इन्हें भेजकर और जोड़ें।" : "You can attach 4 photos at a time. Send these, then add more.");
    } else {
      setError("");
    }
  }

  function removePhoto(id: number) {
    const photo = pendingPhotosRef.current.find((item) => item.id === id);
    if (photo) URL.revokeObjectURL(photo.url);
    const next = pendingPhotosRef.current.filter((item) => item.id !== id);
    pendingPhotosRef.current = next;
    setPendingPhotos(next);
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
    if (!draft.mobile.trim()) problems.mobile = "Enter the mobile number.";
    else if (!/^[6-9]\d{9}$/.test(draft.mobile)) problems.mobile = "Enter a 10-digit mobile number starting with 6, 7, 8 or 9.";
    if (!draft.brand.trim()) problems.brand = "Enter the brand.";
    if (!draft.model.trim()) problems.model = "Enter the model.";
    const printedOk = (value: string) => acceptPrinted && /^\d{15}$/.test(value);
    if (!luhn(draft.imei1) && !printedOk(draft.imei1)) problems.imei1 = imeiHint(draft.imei1);
    if (draft.imei2 && !luhn(draft.imei2) && !printedOk(draft.imei2)) problems.imei2 = imeiHint(draft.imei2);
    if (price <= 0) problems.sale_price = "Enter the price.";
    if (draft.pan.trim() && !/^[A-Z]{5}\d{4}[A-Z]$/.test(draft.pan.trim().toUpperCase())) problems.pan = "PAN is 10 characters, like ABCDE1234F. Leave it blank if you do not have it.";
    if (draft.aadhaar.trim() && !/^\d{12}$/.test(draft.aadhaar)) problems.aadhaar = "Aadhaar is 12 digits. Leave it blank if you do not have it.";
    if (draft.payment_type === "emi" && !amounts) {
      problems.emi_count = emiSentence(rest, null, price, count, draft.emi_frequency);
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
            emi_count: draft.payment_type === "emi" ? amounts?.length || 0 : 0,
            emi_amount: draft.payment_type === "emi" ? amounts?.[0] || 0 : 0,
            emi_frequency: draft.payment_type === "emi" ? emiGap(draft.emi_frequency).id : "monthly",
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
      const saved = `${draft.name} · ${draft.brand} ${draft.model}`;
      navigate(draft.payment_type === "emi" ? "/emi" : "/", { state: { saved } });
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

  function formHasEntries() {
    const filled = [draft.name, draft.mobile, draft.address, draft.pan, draft.aadhaar, draft.brand, draft.model, draft.variant_color, draft.imei1, draft.imei2, draft.sale_price, draft.down_payment, draft.emi_count, draft.emi_monthly, draft.notes].some((value) => value.trim());
    return filled || turns.length > 1 || transcript.trim().length > 0;
  }

  function clearFields() {
    setDraft({ ...emptyDraft });
    setHeard([]);
    setFieldErrors({});
    setError("");
    setAcceptPrinted(false);
    setImeiHelpOpen(false);
    setScanNote("");
  }

  function clearChat() {
    if ((turns.length > 1 || pendingPhotosRef.current.length > 0) && !window.confirm("Clear this chat? The form stays filled.")) return;
    void stopSpeech();
    setError("");
    setScanNote("");
    setSheetRows([]);
    setSectionsOpen(false);
    setSettingsOpen(false);
    clearComposer();
    pendingPhotosRef.current.forEach((photo) => URL.revokeObjectURL(photo.url));
    pendingPhotosRef.current = [];
    setPendingPhotos([]);
    turnId.current = 1;
    setTurns([{ ...welcomeTurn }]);
  }

  function resetForm() {
    if (formHasEntries() && !window.confirm("Clear these fields and fill them again? The chat stays.")) return;
    clearFields();
  }

  function addNew() {
    if (formHasEntries() && !window.confirm("Open a blank sale? This form and its chat will be cleared.")) return;
    void stopSpeech();
    clearFields();
    setGuide(false);
    setTranscript("");
    heardBase.current = "";
    spoken.current = "";
    setSheetRows([]);
    setSectionsOpen(false);
    setSettingsOpen(false);
    pendingPhotosRef.current.forEach((photo) => URL.revokeObjectURL(photo.url));
    pendingPhotosRef.current = [];
    setPendingPhotos([]);
    turnId.current = 1;
    setTurns([{ ...welcomeTurn }]);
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
        <div className="flex items-start justify-between gap-3 border-b border-black/5 px-4 py-3">
          <div>
            <p className="font-bold text-trinity-navy">Sale chat</p>
            <p className="text-xs text-trinity-muted">{speechLang === "en" ? "English" : "हिन्दी"} · {AI_MODELS.find((item) => item.id === aiModel)?.label}{listening ? " · listening" : ""}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={clearChat} className="rounded-full border border-black/10 px-3 py-1.5 text-xs font-semibold text-trinity-ink">Clear chat</button>
            <button type="button" onClick={addNew} className="rounded-full bg-trinity-navy px-3 py-1.5 text-xs font-semibold text-white">New chat</button>
          </div>
        </div>
        <div className="max-h-96 space-y-3 overflow-auto bg-[#f7f8fa] px-4 py-4">
          {turns.map((turn) => (
            <div key={turn.id} className={`flex ${turn.from === "you" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${turn.from === "you" ? "bg-trinity-navy text-white" : "bg-white text-trinity-ink shadow-card"}`}>
                {turn.images && turn.images.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1">
                    {turn.images.map((url) => (
                      <img key={url} src={url} alt="" className="h-16 w-16 rounded-lg object-cover" />
                    ))}
                  </div>
                )}
                {turn.text && <p>{turn.text}</p>}
              </div>
            </div>
          ))}
          {pendingPhotos.length > 0 && (
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl bg-trinity-navy px-3 py-2 text-sm text-white">
                <div className="flex flex-wrap gap-2">
                  {pendingPhotos.map((photo) => (
                    <div key={photo.id} className="relative">
                      <img src={photo.url} alt="" className="h-16 w-16 rounded-lg object-cover" />
                      <button
                        type="button"
                        onClick={() => removePhoto(photo.id)}
                        className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-white text-trinity-navy"
                        aria-label="Remove photo"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-white/80">{speechLang === "hi" ? "फ़ोटो जुड़ गई। और जोड़ें, फिर प्रॉम्प्ट भेजें।" : "Attached. Add more, then send a prompt."}</p>
              </div>
            </div>
          )}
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
          {busy === "extract" && (
            <div className="flex justify-start">
              <p className="rounded-2xl bg-white px-3 py-2 text-sm text-trinity-muted shadow-card">{speechLang === "hi" ? "पढ़ रहा हूँ…" : "Reading…"}</p>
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
              placeholder={pendingPhotos.length ? (speechLang === "hi" ? "प्रॉम्प्ट लिखें, फिर भेजें" : "Add a prompt, then send") : nextQuestion ? nextQuestion.placeholder : speechLang === "hi" ? "हिन्दी में लिखें या बोलें" : "Describe the sale, or answer the question"}
              value={transcript}
              onChange={(event) => {
                spoken.current = event.target.value;
                heardBase.current = event.target.value;
                setTranscript(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void fillFromSpeech();
                }
              }}
            />
            {(transcript.trim() || pendingPhotos.length > 0) && (
              <button
                type="button"
                onClick={() => void fillFromSpeech()}
                disabled={busy !== ""}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-trinity-navy disabled:opacity-60"
                aria-label="Send"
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
                <div className="absolute right-0 top-full z-30 mt-2 w-64 overflow-hidden rounded-xl border border-black/10 bg-white py-1 shadow-lg">
                  <p className="px-3 py-1.5 text-xs font-medium text-trinity-faint">Language</p>
                  <button type="button" onClick={() => setSpeechLang("en")} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <span className="flex-1">English</span>
                    {speechLang === "en" && <Check size={16} className="text-trinity-blue" />}
                  </button>
                  <button type="button" onClick={() => setSpeechLang("hi")} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                    <span className="flex-1">हिन्दी</span>
                    {speechLang === "hi" && <Check size={16} className="text-trinity-blue" />}
                  </button>
                  <p className="mt-1 border-t border-black/5 px-3 py-1.5 text-xs font-medium text-trinity-faint">Model</p>
                  {AI_MODELS.map((item) => (
                    <button key={item.id} type="button" onClick={() => setAiModel(item.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm text-trinity-ink hover:bg-trinity-paper">
                      <span className="flex-1">{item.label}</span>
                      {aiModel === item.id && <Check size={16} className="text-trinity-blue" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => (listening ? void stopSpeech() : startSpeech())}
              disabled={busy !== ""}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-trinity-navy text-white disabled:opacity-60"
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-trinity-navy">Check, then save</h2>
          <div className="flex gap-2">
            <button type="button" onClick={resetForm} className="rounded-full border border-black/10 px-4 py-2 text-sm font-semibold text-trinity-ink">
              Reset
            </button>
            <button type="button" onClick={addNew} className="rounded-full bg-trinity-navy px-4 py-2 text-sm font-semibold text-white">
              Add new
            </button>
          </div>
        </div>
        {missing.length > 0 && <p className="mt-1 text-sm text-trinity-muted">Still needed: {missing.join(", ")}</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold text-trinity-ink">
            <span>Payment</span>
            <select
              className="mt-1 w-full rounded-2xl border border-black/10 px-3 py-3"
              value={onEmi ? "emi" : "full"}
              onChange={(event) => chooseSale(event.target.value === "emi" ? "emi" : "full")}
            >
              <option value="full">Full payment</option>
              <option value="emi">On EMI</option>
            </select>
          </label>
          {onEmi ? (
            <label className="text-sm font-semibold text-trinity-ink">
              <span>EMI type</span>
              <select
                className="mt-1 w-full rounded-2xl border border-black/10 px-3 py-3"
                value={emiGap(draft.emi_frequency).id}
                onChange={(event) => update("emi_frequency", event.target.value as EmiGapId)}
              >
                {EMI_GAPS.map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
          ) : (
            <label className="text-sm font-semibold text-trinity-ink">
              <span>Paid by</span>
              <select className="mt-1 w-full rounded-2xl border border-black/10 px-3 py-3" value={draft.payment_type} onChange={(event) => update("payment_type", event.target.value as Draft["payment_type"])}>
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
              </select>
            </label>
          )}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {([
            "brand", "model", "variant_color", "imei1", "imei2", "sale_price", "name", "mobile", "pan", "aadhaar",
            ...(onEmi ? ["address", "down_payment", "emi_count", "emi_monthly"] : ["notes"]),
          ] as Array<keyof typeof fieldLabels>).map((key) => (
            <Fragment key={key}>
            <label className="text-sm font-semibold text-trinity-ink">
              <span>
                {key === "emi_count" ? emiGap(draft.emi_frequency).count : key === "emi_monthly" ? emiGap(draft.emi_frequency).each : fieldLabels[key]}
                {requiredKeys.has(key) && (key !== "emi_count" && key !== "emi_monthly" || onEmi) && <span className="text-red-600"> *</span>}
              </span>
              <input
                ref={key === "imei1" ? imeiRef : undefined}
                className={inputClass(key)}
                value={String(draft[key as keyof Draft] ?? "")}
                onChange={(event) => {
                  if (key === "pan") update("pan", event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10));
                  else if (key === "aadhaar") update("aadhaar", event.target.value.replace(/\D/g, "").slice(0, 12));
                  else update(key as keyof Draft, event.target.value);
                }}
              />
              {(key === "imei1" || key === "imei2") && (
                <span className={`mt-1 block text-xs font-medium ${imeiDigits(String(draft[key] ?? "")).length === 15 && luhn(imeiDigits(String(draft[key] ?? ""))) ? "text-emerald-700" : imeiDigits(String(draft[key] ?? "")).length ? "text-red-600" : "text-trinity-faint"}`}>
                  {key === "imei2" && !draft.imei2 ? "Optional. 0/15 digits." : imeiHint(String(draft[key] ?? ""))}
                </span>
              )}
              {key === "imei1" && stockNote && (
                <span className={`mt-1 block text-xs font-medium ${stockNote.includes("already sold") ? "text-red-600" : "text-emerald-700"}`}>{stockNote}</span>
              )}
              {key === "pan" && !fieldErrors.pan && <span className="mt-1 block text-xs font-medium text-trinity-faint">Optional. {draft.pan.length}/10, like ABCDE1234F.</span>}
              {key === "aadhaar" && !fieldErrors.aadhaar && <span className="mt-1 block text-xs font-medium text-trinity-faint">Optional. {draft.aadhaar.length}/12 digits.</span>}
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
            </Fragment>
          ))}
          {onEmi && (
            <label className="text-sm font-semibold text-trinity-ink sm:col-span-2">
              <span>{fieldLabels.notes}</span>
              <input className={inputClass("notes")} value={draft.notes} onChange={(event) => update("notes", event.target.value)} />
            </label>
          )}
        </div>
        {onEmi && (
          <p className="mt-3 rounded-2xl bg-trinity-wash px-3 py-2 text-sm text-trinity-ink">
            {emiSentence(rest, amounts, price, count, draft.emi_frequency)}
            {amounts ? ` ${emiGap(draft.emi_frequency).due}` : ""}
          </p>
        )}
        {onEmi && (
        <label className="mt-4 flex items-center gap-2 text-sm text-trinity-muted">
          <input type="checkbox" checked={draft.reminder_consent} onChange={(event) => update("reminder_consent", event.target.checked)} className="accent-trinity-blue" />
          Customer agrees to WhatsApp EMI reminders
        </label>
        )}
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
        <button disabled={busy !== ""} className="mt-5 w-full rounded-2xl bg-trinity-yellow py-3 font-bold text-trinity-ink disabled:opacity-60 sm:w-auto sm:px-8">
          {busy === "save" ? "Saving…" : "Confirm and save"}
        </button>
      </form>
    </div>
  );
}
