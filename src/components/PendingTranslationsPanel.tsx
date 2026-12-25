import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Languages,
  Search,
  CheckCircle2,
  Clock,
  BookOpen,
  Save,
  ArrowLeft,
  AlertTriangle,
  FileText,
  User,
  Hash,
  Calendar,
  Sparkles,
  Check,
  Phone,
  Briefcase,
  CreditCard,
  Plus,
  RotateCcw,
  Eraser,
} from "lucide-react";
import { CustomerInput, DictionaryItem, Invoice, Service } from "../types";
import {
  analyzeArabicNameForTranslation,
  normalizeArabic,
  splitEnglishAcrossTokens,
} from "../lib/dictionary";
import { saveDictionaryBatch, updateInvoiceOnServer } from "../lib/api";
import { extractBirthDateFromNationalId, normalizeDigits } from "../lib/fastCustomerParser";

interface PendingTranslationsPanelProps {
  invoices: Invoice[];
  services: Service[];
  dictionary: DictionaryItem[];
  onInvoiceUpdated: (updatedInv: Invoice) => void;
  onDictionaryUpdated?: (updatedDict: DictionaryItem[]) => void;
  onOpenPassportSheets?: () => void;
}

export interface PassportTranslationRecord {
  key: string;
  invoiceId: number;
  invoiceDate: string;
  rawInvoiceDate: string;
  employeeName: string;
  customerIndex: number;
  arabicName: string;
  englishName: string;
  englishNameOption: "different_from_previous" | "client_authorization" | "previous";
  requiresCustomTranslation: boolean;
  needsTranslation: boolean;
  needsNationalId: boolean;
  isCompleted: boolean;
  nationalId: string;
  birthDate: string;
  profession: string;
  phone: string;
  serviceNamesClean: string[];
}

function formatLocalYMD(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function normalizeToYMD(dateStr?: string): string {
  if (!dateStr) return "";
  const clean = String(dateStr).trim();
  const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }
  const dmyMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, "0")}-${dmyMatch[1].padStart(2, "0")}`;
  }
  const parsed = new Date(clean);
  if (!isNaN(parsed.getTime())) {
    return formatLocalYMD(parsed);
  }
  return clean.slice(0, 10);
}

export function resolveTranslationRequirementOption(
  cust: CustomerInput
): "different_from_previous" | "client_authorization" | null {
  if (cust.englishNameOption === "different_from_previous") {
    return "different_from_previous";
  }
  if (cust.englishNameOption === "client_authorization") {
    return "client_authorization";
  }
  const trimmed = (cust.englishName || "").trim();
  if (trimmed === "الترجمة مختلفة عن الجواز السابق") {
    return "different_from_previous";
  }
  if (trimmed === "من واقع تفويض العميل") {
    return "client_authorization";
  }
  return null;
}

export function isPassportTranslationCompleted(cust: CustomerInput): boolean {
  const eng = (cust.englishName || "").trim();
  if (!eng) return false;
  const hasLatin = /[A-Za-z]/.test(eng);
  const hasArabic = /[\u0600-\u06FF]/.test(eng);
  return hasLatin && !hasArabic;
}

function calculateAgeSummaryFromBirthDate(birthDateStr?: string): { label: string; isMinor: boolean } | null {
  if (!birthDateStr) return null;
  const match = birthDateStr.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const birth = new Date(year, month - 1, day);
  if (isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const mDiff = now.getMonth() - birth.getMonth();
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < birth.getDate())) {
    age--;
  }
  if (age < 0 || age > 120) return null;
  return {
    label: age === 0 ? "أقل من سنة" : age === 1 ? "سنة واحدة" : age === 2 ? "سنتان" : `${age} سنة`,
    isMinor: age < 16,
  };
}

export function extractPassportTranslationRecords(
  invoices: Invoice[],
  services: Service[]
): PassportTranslationRecord[] {
  const list: PassportTranslationRecord[] = [];
  for (const inv of invoices) {
    const normDate = normalizeToYMD(inv.date);
    const customers = Array.isArray(inv.customers) ? inv.customers : [];
    customers.forEach((cust, cIdx) => {
      const custServices = Array.isArray(cust.services) ? cust.services : [];
      const matchedCleanNames: string[] = [];

      for (const s of custServices) {
        const srvId = String(s.serviceId || "").trim();
        const catalogMatch = services.find((srv) => srv.id === srvId || srv.name === srvId);
        const fullName = (catalogMatch?.name || srvId).trim();
        if (!fullName.startsWith("#")) continue;
        matchedCleanNames.push(fullName.replace(/^#+\s*/, "").trim() || fullName);
      }

      if (matchedCleanNames.length === 0) return;

      const reqOption = resolveTranslationRequirementOption(cust);
      const requiresCustomTranslation = Boolean(reqOption);
      const cleanNid = normalizeDigits(cust.nationalId || "").replace(/\D/g, "");
      const needsNationalId = cleanNid.length !== 14;
      const needsTranslation = requiresCustomTranslation && !isPassportTranslationCompleted(cust);
      const completed = !needsTranslation && !needsNationalId;

      list.push({
        key: `${inv.invoiceId}-${cIdx}`,
        invoiceId: inv.invoiceId,
        invoiceDate: normDate,
        rawInvoiceDate: inv.date || "",
        employeeName: inv.employeeName || "",
        customerIndex: cIdx,
        arabicName: (cust.arabicName || "").trim(),
        englishName: (cust.englishName || "").trim(),
        englishNameOption: reqOption || "previous",
        requiresCustomTranslation,
        needsTranslation,
        needsNationalId,
        isCompleted: completed,
        nationalId: cleanNid,
        birthDate: (cust.birthDate || "").trim(),
        profession: (cust.profession || "").trim(),
        phone: (cust.phone || "").trim(),
        serviceNamesClean: Array.from(new Set(matchedCleanNames)),
      });
    });
  }
  return list;
}

export function countPendingPassportTranslations(
  invoices: Invoice[],
  services: Service[]
): number {
  return extractPassportTranslationRecords(invoices, services).filter((r) => !r.isCompleted).length;
}

export default function PendingTranslationsPanel({
  invoices,
  services,
  dictionary,
  onInvoiceUpdated,
  onDictionaryUpdated,
  onOpenPassportSheets,
}: PendingTranslationsPanelProps) {
  const todayYMD = useMemo(() => formatLocalYMD(new Date()), []);
  const yesterdayYMD = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return formatLocalYMD(d);
  }, []);

  const [statusFilter, setStatusFilter] = useState<"pending" | "completed" | "all">("pending");
  const [reasonFilter, setReasonFilter] = useState<
    "all" | "missing_nid" | "needs_translation" | "different_from_previous" | "client_authorization" | "previous"
  >("all");
  const [dateMode, setDateMode] = useState<"all" | "today" | "yesterday" | "range">("all");
  const [fromDate, setFromDate] = useState<string>(todayYMD);
  const [toDate, setToDate] = useState<string>(todayYMD);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draftNationalId, setDraftNationalId] = useState<string>("");
  const [draftEnglish, setDraftEnglish] = useState<string>("");
  const [slotValues, setSlotValues] = useState<string[]>([]);
  const [lastEditSource, setLastEditSource] = useState<"slots" | "full">("slots");
  const [overrideDictIndices, setOverrideDictIndices] = useState<Record<number, boolean>>({});
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const nationalIdInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const slotInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const preserveFeedbackOnNextChangeRef = useRef<boolean>(false);

  const allRecords = useMemo(
    () => extractPassportTranslationRecords(invoices, services),
    [invoices, services]
  );

  const stats = useMemo(() => {
    const pending = allRecords.filter((r) => !r.isCompleted);
    const completed = allRecords.filter((r) => r.isCompleted);
    return {
      totalPending: pending.length,
      pendingNationalId: pending.filter((r) => r.needsNationalId).length,
      pendingTranslation: pending.filter((r) => r.needsTranslation).length,
      pendingDifferent: pending.filter((r) => r.needsTranslation && r.englishNameOption === "different_from_previous").length,
      pendingAuth: pending.filter((r) => r.needsTranslation && r.englishNameOption === "client_authorization").length,
      totalCompleted: completed.length,
    };
  }, [allRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const startYMD = dateMode === "today" ? todayYMD : dateMode === "yesterday" ? yesterdayYMD : dateMode === "range" ? fromDate : "";
    const endYMD = dateMode === "today" ? todayYMD : dateMode === "yesterday" ? yesterdayYMD : dateMode === "range" ? toDate : "";

    return allRecords.filter((rec) => {
      if (statusFilter === "pending" && rec.isCompleted) return false;
      if (statusFilter === "completed" && !rec.isCompleted) return false;

      if (reasonFilter === "missing_nid" && !rec.needsNationalId) return false;
      if (reasonFilter === "needs_translation" && !rec.needsTranslation) return false;
      if (
        (reasonFilter === "different_from_previous" ||
          reasonFilter === "client_authorization" ||
          reasonFilter === "previous") &&
        rec.englishNameOption !== reasonFilter
      ) {
        return false;
      }

      if (startYMD && rec.invoiceDate && rec.invoiceDate < startYMD) return false;
      if (endYMD && rec.invoiceDate && rec.invoiceDate > endYMD) return false;
      if ((startYMD || endYMD) && !rec.invoiceDate) return false;

      if (q) {
        const hay = [
          rec.arabicName,
          rec.englishName,
          rec.nationalId,
          rec.phone,
          rec.profession,
          String(rec.invoiceId),
          ...rec.serviceNamesClean,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [allRecords, statusFilter, reasonFilter, dateMode, todayYMD, yesterdayYMD, fromDate, toDate, searchQuery]);

  // Keep selectedKey synchronized with filtered list
  useEffect(() => {
    if (filteredRecords.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !filteredRecords.some((r) => r.key === selectedKey)) {
      setSelectedKey(filteredRecords[0].key);
    }
  }, [filteredRecords, selectedKey]);

  const activeRecord = useMemo(
    () => filteredRecords.find((r) => r.key === selectedKey) || filteredRecords[0] || null,
    [filteredRecords, selectedKey]
  );

  const activeTokens = useMemo(
    () => analyzeArabicNameForTranslation(activeRecord?.arabicName || "", dictionary),
    [activeRecord?.arabicName, dictionary]
  );

  // Sync draft National ID, English input & per-word slots whenever active customer changes
  useEffect(() => {
    if (!activeRecord) {
      setDraftNationalId("");
      setDraftEnglish("");
      setSlotValues([]);
      setOverrideDictIndices({});
      return;
    }

    setDraftNationalId(activeRecord.nationalId || "");

    const tokens = analyzeArabicNameForTranslation(activeRecord.arabicName, dictionary);
    const hasCompletedLatinEnglish =
      Boolean(activeRecord.englishName) &&
      /[A-Za-z]/.test(activeRecord.englishName) &&
      !/[\u0600-\u06FF]/.test(activeRecord.englishName);

    if (activeRecord.requiresCustomTranslation && hasCompletedLatinEnglish) {
      const upper = activeRecord.englishName.toUpperCase();
      setDraftEnglish(upper);
      setSlotValues(splitEnglishAcrossTokens(upper, tokens.length));
      setLastEditSource("full");
    } else {
      setDraftEnglish("");
      setSlotValues(tokens.map(() => ""));
      setLastEditSource("slots");
    }
    setOverrideDictIndices({});

    if (preserveFeedbackOnNextChangeRef.current) {
      preserveFeedbackOnNextChangeRef.current = false;
    } else {
      setFeedback(null);
    }

    setTimeout(() => {
      if (activeRecord.needsNationalId && nationalIdInputRef.current) {
        nationalIdInputRef.current.focus();
      } else if (activeRecord.requiresCustomTranslation && slotInputRefs.current[0]) {
        slotInputRefs.current[0]?.focus();
      } else if (activeRecord.requiresCustomTranslation && inputRef.current) {
        inputRef.current.focus();
      } else {
        nationalIdInputRef.current?.focus();
      }
    }, 30);
  }, [activeRecord?.key]);

  // Keep slotValues array length aligned if dictionary changes token grouping while staying on same customer
  useEffect(() => {
    if (!activeRecord) return;
    setSlotValues((prev) => {
      if (prev.length === activeTokens.length) return prev;
      return splitEnglishAcrossTokens(draftEnglish, activeTokens.length);
    });
  }, [activeTokens.length]);

  const foundTokensCount = useMemo(
    () => activeTokens.filter((t) => t.found).length,
    [activeTokens]
  );

  const missingTokensCount = activeTokens.length - foundTokensCount;

  const draftEnglishWords = useMemo(
    () => draftEnglish.trim().split(/\s+/).filter(Boolean),
    [draftEnglish]
  );

  const hasArabicInDraft = /[\u0600-\u06FF]/.test(draftEnglish);

  // Determine which Arabic->English pairs will be newly added to the dictionary or updated
  const dictionarySyncPlan = useMemo(() => {
    const newWordsToSave: Array<{ arabic: string; english: string; tokenIndex: number }> = [];
    const updatedWordsToSave: Array<{
      arabic: string;
      english: string;
      oldEnglish: string;
      tokenIndex: number;
    }> = [];
    const customerOnlyOverrides: Array<{
      arabic: string;
      english: string;
      dictEnglish: string;
      tokenIndex: number;
    }> = [];

    if (!activeTokens.length || hasArabicInDraft) {
      return { newWordsToSave, updatedWordsToSave, customerOnlyOverrides };
    }

    // If user edited via full-name input directly, only map pairs when word count matches tokens
    // to prevent misaligning words when skipping a middle segment
    const rawWords = draftEnglish.trim().split(/\s+/).filter(Boolean);
    const canMapFromFull = rawWords.length === activeTokens.length;
    const shouldMap = lastEditSource === "slots" || canMapFromFull;

    if (!shouldMap) {
      return { newWordsToSave, updatedWordsToSave, customerOnlyOverrides };
    }

    const seenNorm = new Set<string>();

    activeTokens.forEach((token, idx) => {
      const rawSlot = (lastEditSource === "slots" ? slotValues[idx] : rawWords[idx]) || "";
      const cleanEn = rawSlot.replace(/\s+/g, " ").trim().toUpperCase();
      const lettersOnly = cleanEn.replace(/[^A-Z]/g, "");
      if (!cleanEn || /[\u0600-\u06FF]/.test(cleanEn) || lettersOnly.length < 2) {
        return;
      }

      const cleanAr = token.word.trim();
      const normAr = normalizeArabic(cleanAr);
      if (cleanAr.length < 2 || seenNorm.has(normAr)) {
        return;
      }
      seenNorm.add(normAr);

      if (!token.found) {
        newWordsToSave.push({
          arabic: cleanAr,
          english: cleanEn,
          tokenIndex: idx,
        });
      } else if (cleanEn !== token.english) {
        if (overrideDictIndices[idx]) {
          updatedWordsToSave.push({
            arabic: cleanAr,
            english: cleanEn,
            oldEnglish: token.english,
            tokenIndex: idx,
          });
        } else {
          customerOnlyOverrides.push({
            arabic: cleanAr,
            english: cleanEn,
            dictEnglish: token.english,
            tokenIndex: idx,
          });
        }
      }
    });

    return { newWordsToSave, updatedWordsToSave, customerOnlyOverrides };
  }, [activeTokens, slotValues, draftEnglish, lastEditSource, hasArabicInDraft, overrideDictIndices]);

  const handleSlotChange = (idx: number, value: string) => {
    const upper = value.toUpperCase();
    const nextSlots = activeTokens.map((_, i) => (i === idx ? upper : slotValues[i] || ""));
    setSlotValues(nextSlots);
    setLastEditSource("slots");
    setDraftEnglish(nextSlots.map((s) => s.trim()).filter(Boolean).join(" "));
    if (feedback) setFeedback(null);
  };

  const handleUseSuggestionForSlot = (idx: number, suggestedWord: string) => {
    const clean = suggestedWord.trim().toUpperCase();
    const nextSlots = activeTokens.map((_, i) => (i === idx ? clean : slotValues[i] || ""));
    setSlotValues(nextSlots);
    setLastEditSource("slots");
    setDraftEnglish(nextSlots.map((s) => s.trim()).filter(Boolean).join(" "));
    setOverrideDictIndices((prev) => {
      if (!prev[idx]) return prev;
      const copy = { ...prev };
      delete copy[idx];
      return copy;
    });
    if (feedback) setFeedback(null);

    // Move focus to the next empty slot for fast keyboard entry
    const nextEmptyIdx = nextSlots.findIndex((val, i) => i > idx && !val.trim());
    const fallbackEmptyIdx = nextSlots.findIndex((val) => !val.trim());
    const focusIdx = nextEmptyIdx >= 0 ? nextEmptyIdx : fallbackEmptyIdx;
    if (focusIdx >= 0 && slotInputRefs.current[focusIdx]) {
      setTimeout(() => slotInputRefs.current[focusIdx]?.focus(), 10);
    }
  };

  const handleApplyAllSuggestions = () => {
    const nextSlots = activeTokens.map((token, idx) =>
      token.found ? token.english : slotValues[idx] || ""
    );
    setSlotValues(nextSlots);
    setLastEditSource("slots");
    setDraftEnglish(nextSlots.map((s) => s.trim()).filter(Boolean).join(" "));
    setOverrideDictIndices({});
    if (feedback) setFeedback(null);

    const firstEmptyIdx = nextSlots.findIndex((s) => !s.trim());
    setTimeout(() => {
      if (firstEmptyIdx >= 0 && slotInputRefs.current[firstEmptyIdx]) {
        slotInputRefs.current[firstEmptyIdx]?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 10);
  };

  const handleClearAllInputs = () => {
    setSlotValues(activeTokens.map(() => ""));
    setDraftEnglish("");
    setLastEditSource("slots");
    setOverrideDictIndices({});
    if (feedback) setFeedback(null);
    setTimeout(() => {
      if (slotInputRefs.current[0]) {
        slotInputRefs.current[0]?.focus();
      } else {
        inputRef.current?.focus();
      }
    }, 10);
  };

  const handleFullEnglishChange = (value: string) => {
    const upper = value.toUpperCase();
    setDraftEnglish(upper);
    setLastEditSource("full");
    setSlotValues(splitEnglishAcrossTokens(upper, activeTokens.length));
    if (feedback) setFeedback(null);
  };

  const getOptionLabel = (
    opt: "different_from_previous" | "client_authorization" | "previous"
  ) => {
    if (opt === "different_from_previous") return "الترجمة مختلفة عن الجواز السابق";
    if (opt === "client_authorization") return "من واقع تفويض العميل";
    return "نفس الجواز السابق";
  };

  const cleanDraftNationalId = useMemo(
    () => normalizeDigits(draftNationalId).replace(/\D/g, "").slice(0, 14),
    [draftNationalId]
  );

  const derivedBirthDate = useMemo(
    () =>
      cleanDraftNationalId.length === 14
        ? extractBirthDateFromNationalId(cleanDraftNationalId)
        : "",
    [cleanDraftNationalId]
  );

  const derivedAgeInfo = useMemo(
    () => calculateAgeSummaryFromBirthDate(derivedBirthDate || activeRecord?.birthDate),
    [derivedBirthDate, activeRecord?.birthDate]
  );

  const canSubmitCurrentRecord = useMemo(() => {
    if (!activeRecord || saving) return false;
    if (cleanDraftNationalId.length > 0 && cleanDraftNationalId.length !== 14) return false;
    if (!activeRecord.requiresCustomTranslation) {
      return cleanDraftNationalId.length === 14;
    }
    if (hasArabicInDraft) return false;
    return cleanDraftNationalId.length === 14 || draftEnglish.trim().length > 0;
  }, [activeRecord, saving, cleanDraftNationalId, hasArabicInDraft, draftEnglish]);

  const handleSaveTranslation = async (advanceToNext: boolean) => {
    if (!activeRecord || saving) return;

    const cleanNid = normalizeDigits(draftNationalId).replace(/\D/g, "").slice(0, 14);
    const cleanEnglish = draftEnglish
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();

    if (cleanNid.length > 0 && cleanNid.length !== 14) {
      setFeedback({
        type: "error",
        text: `الرقم القومي يجب أن يتكون من 14 رقماً بالكامل (المُدخل حالياً ${cleanNid.length} رقم).`,
      });
      nationalIdInputRef.current?.focus();
      return;
    }

    if (!activeRecord.requiresCustomTranslation) {
      if (cleanNid.length !== 14) {
        setFeedback({
          type: "error",
          text: "يرجى كتابة الرقم القومي (14 رقماً) أولاً قبل الحفظ.",
        });
        nationalIdInputRef.current?.focus();
        return;
      }
    } else {
      if (cleanEnglish && /[\u0600-\u06FF]/.test(cleanEnglish)) {
        setFeedback({
          type: "error",
          text: "الاسم يحتوي على حروف عربية! يرجى التحويل للغة الإنجليزية (Alt + Shift) وكتابة الاسم بحروف إنجليزية فقط.",
        });
        inputRef.current?.focus();
        return;
      }
      if (!cleanEnglish && cleanNid.length !== 14) {
        setFeedback({
          type: "error",
          text: "يرجى كتابة الرقم القومي (14 رقماً) والاسم بالإنجليزية قبل الحفظ.",
        });
        if (cleanNid.length !== 14) {
          nationalIdInputRef.current?.focus();
        } else {
          inputRef.current?.focus();
        }
        return;
      }
    }

    const parentInvoice = invoices.find((inv) => inv.invoiceId === activeRecord.invoiceId);
    if (!parentInvoice) {
      setFeedback({
        type: "error",
        text: "تعذر العثور على الفاتورة الأصلية في قاعدة البيانات.",
      });
      return;
    }

    // Snapshot dictionary items to save BEFORE mutating invoice/selected record
    const itemsToPersistToDict =
      activeRecord.requiresCustomTranslation && cleanEnglish
        ? [
            ...dictionarySyncPlan.newWordsToSave.map((w) => ({ arabic: w.arabic, english: w.english })),
            ...dictionarySyncPlan.updatedWordsToSave.map((w) => ({ arabic: w.arabic, english: w.english })),
          ]
        : [];

    // Find the next customer in the current filtered list BEFORE state mutates
    const currentIdx = filteredRecords.findIndex((r) => r.key === activeRecord.key);
    const nextRecord =
      currentIdx >= 0 && currentIdx + 1 < filteredRecords.length
        ? filteredRecords[currentIdx + 1]
        : currentIdx > 0
          ? filteredRecords[currentIdx - 1]
          : null;

    setSaving(true);
    setFeedback(null);

    try {
      const computedBirthDate =
        cleanNid.length === 14 ? extractBirthDateFromNationalId(cleanNid) : "";

      const updatedCustomers = parentInvoice.customers.map((c, idx) => {
        if (idx !== activeRecord.customerIndex) return c;
        const nextCust: CustomerInput = {
          ...c,
          nationalId: cleanNid || c.nationalId || "",
          birthDate: computedBirthDate || c.birthDate || "",
        };
        if (activeRecord.requiresCustomTranslation && cleanEnglish) {
          nextCust.englishName = cleanEnglish;
          nextCust.englishNameOption = activeRecord.englishNameOption;
          nextCust.translationCompleted = true;
        }
        return nextCust;
      });

      const savedInvoice = await updateInvoiceOnServer(parentInvoice.invoiceId, {
        ...parentInvoice,
        customers: updatedCustomers,
      });

      onInvoiceUpdated(savedInvoice);

      let dictNote = "";
      if (itemsToPersistToDict.length > 0) {
        try {
          const updatedDict = await saveDictionaryBatch(itemsToPersistToDict);
          onDictionaryUpdated?.(updatedDict);
          const previewPairs = itemsToPersistToDict
            .map((p) => `${p.arabic} ← ${p.english}`)
            .join(" ، ");
          dictNote = ` • وتم حفظ (${itemsToPersistToDict.length}) اسم بالقاموس: ${previewPairs}`;
        } catch (dictErr) {
          console.error("Failed to persist new names to dictionary:", dictErr);
          dictNote = " • (تم حفظ الفاتورة، لكن تعذر تحديث القاموس حالياً)";
        }
      }

      const isFullyDoneNow =
        cleanNid.length === 14 &&
        (!activeRecord.requiresCustomTranslation || Boolean(cleanEnglish));

      const savedParts: string[] = [];
      if (cleanNid.length === 14) savedParts.push(`الرقم القومي (${cleanNid})`);
      if (activeRecord.requiresCustomTranslation && cleanEnglish) savedParts.push(`الترجمة (${cleanEnglish})`);

      const remainingHint = !isFullyDoneNow
        ? cleanNid.length !== 14
          ? " • متبقي إدخال الرقم القومي (14 رقم)"
          : " • متبقي كتابة الاسم الإنجليزي"
        : " • جاهز لطباعة ورقة الجوازات (A5)";

      if (advanceToNext && isFullyDoneNow && nextRecord && nextRecord.key !== activeRecord.key) {
        preserveFeedbackOnNextChangeRef.current = true;
        setSelectedKey(nextRecord.key);
        setFeedback({
          type: "success",
          text: `تم حفظ ${savedParts.join(" و")} للعميل (${activeRecord.arabicName})${dictNote}. وتم الانتقال للعميل التالي.`,
        });
      } else {
        setFeedback({
          type: "success",
          text: `تم حفظ ${savedParts.join(" و")} للعميل (${activeRecord.arabicName})${dictNote}${remainingHint}.`,
        });
      }
    } catch (err: any) {
      console.error("Failed to save passport data:", err);
      setFeedback({
        type: "error",
        text: err?.message || "حدث خطأ أثناء حفظ البيانات على الخادم، يرجى المحاولة مرة أخرى.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 font-cairo" dir="rtl">
      {/* Header Banner */}
      <div className="bg-slate-950 text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
            <Languages className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black leading-tight">
              قسم ترجمة واستكمال بيانات الجوازات (الرقم القومي + الاسم الإنجليزي)
            </h2>
            <p className="text-xs text-slate-300 mt-1 max-w-2xl">
              يظهر هنا تلقائياً كل عميل جوازات (# / ##) لتسجيل{" "}
              <strong className="text-emerald-300">الرقم القومي (14 رقماً)</strong> واستكمال{" "}
              <strong className="text-amber-300">الاسم الإنجليزي</strong> لمن اختار «الترجمة مختلفة عن الجواز السابق» أو «من واقع تفويض العميل» بهدوء بعد انصراف العميل، لتظهر كاملة عند طباعة ورقة الجوازات (A5).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenPassportSheets && (
            <button
              type="button"
              onClick={onOpenPassportSheets}
              className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black flex items-center gap-2 shadow-sm transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-4 h-4" />
              <span>طباعة بيانات الجوازات (A5)</span>
            </button>
          )}
        </div>
      </div>

      {/* Quick Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("pending");
            setReasonFilter("all");
          }}
          className={`text-right p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "pending" && reasonFilter === "all"
              ? "bg-rose-50 border-rose-400 ring-2 ring-rose-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>بانتظار الاستكمال (الكل)</span>
            <Clock className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-black font-mono text-rose-600 mt-1">{stats.totalPending}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("pending");
            setReasonFilter("missing_nid");
          }}
          className={`text-right p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "pending" && reasonFilter === "missing_nid"
              ? "bg-orange-50 border-orange-400 ring-2 ring-orange-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>ناقص الرقم القومي</span>
            <CreditCard className="w-4 h-4 text-orange-500" />
          </div>
          <div className="text-2xl font-black font-mono text-orange-700 mt-1">{stats.pendingNationalId}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("pending");
            setReasonFilter("needs_translation");
          }}
          className={`text-right p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "pending" && reasonFilter === "needs_translation"
              ? "bg-amber-50 border-amber-400 ring-2 ring-amber-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>ناقص ترجمة إنجليزية</span>
            <Languages className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-black font-mono text-amber-700 mt-1">{stats.pendingTranslation}</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("completed");
            setReasonFilter("all");
          }}
          className={`text-right p-3.5 rounded-2xl border transition-all cursor-pointer ${
            statusFilter === "completed"
              ? "bg-emerald-50 border-emerald-400 ring-2 ring-emerald-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>مكتمل وجاهز للطباعة</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black font-mono text-emerald-700 mt-1">{stats.totalCompleted}</div>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center gap-2.5">
        {/* Status Filter */}
        <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 gap-1 text-xs font-bold">
          <button
            type="button"
            onClick={() => setStatusFilter("pending")}
            className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
              statusFilter === "pending"
                ? "bg-rose-600 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            مطلوب استكمال ({stats.totalPending})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("completed")}
            className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
              statusFilter === "completed"
                ? "bg-emerald-600 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            المكتملة ({stats.totalCompleted})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`px-3 py-1.5 rounded-lg cursor-pointer transition-colors ${
              statusFilter === "all"
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            الكل ({allRecords.length})
          </button>
        </div>

        {/* Reason Filter */}
        <select
          value={reasonFilter}
          onChange={(e) => setReasonFilter(e.target.value as any)}
          className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-hidden focus:border-indigo-500"
        >
          <option value="all">كل الحالات</option>
          <option value="missing_nid">ناقص الرقم القومي (14 رقم)</option>
          <option value="needs_translation">ناقص الترجمة الإنجليزية</option>
          <option value="different_from_previous">الترجمة مختلفة عن الجواز السابق</option>
          <option value="client_authorization">من واقع تفويض العميل</option>
          <option value="previous">نفس الجواز السابق</option>
        </select>

        {/* Date Filter */}
        <div className="inline-flex items-center gap-1 bg-white border border-slate-200 rounded-xl p-1 text-xs font-bold">
          <Calendar className="w-3.5 h-3.5 text-slate-400 mr-1.5" />
          {(
            [
              { id: "all", label: "كل التواريخ" },
              { id: "today", label: "اليوم" },
              { id: "yesterday", label: "أمس" },
              { id: "range", label: "فترة" },
            ] as const
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDateMode(d.id)}
              className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                dateMode === d.id
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>

        {dateMode === "range" && (
          <div className="flex items-center gap-1.5 text-xs font-bold">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono"
            />
            <span className="text-slate-500">إلى</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono"
            />
          </div>
        )}

        {/* Search Input */}
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالاسم، رقم الفاتورة، الرقم القومي، أو الهاتف..."
            className="w-full bg-white border border-slate-200 rounded-xl pr-9 pl-3 py-2 text-xs font-bold text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Main Split Workspace */}
      {filteredRecords.length === 0 ? (
        <div className="bg-slate-50 border border-dashed border-slate-300 rounded-2xl py-16 px-6 text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h3 className="text-base font-black text-slate-900">
            {statusFilter === "pending"
              ? "ممتاز! لا يوجد عملاء بانتظار استكمال الرقم القومي أو الترجمة حالياً"
              : "لا توجد نتائج مطابقة لخيارات البحث الحالية"}
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {statusFilter === "pending"
              ? "جميع عملاء الجوازات تم تسجيل أرقامهم القومية وترجماتهم الإنجليزية بالكامل وجاهزون لطباعة A5."
              : "جرّب تغيير الفلتر أو البحث باسم آخر."}
          </p>
          {statusFilter === "pending" && stats.totalCompleted > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter("completed")}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              عرض العملاء المكتملين ({stats.totalCompleted})
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Right List: Customers Queue (5 cols) */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-black text-slate-800">
                قائمة العملاء ({filteredRecords.length})
              </span>
              <span className="text-[11px] font-bold text-slate-500">
                اختر عميلاً للكتابة والحفظ
              </span>
            </div>

            <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
              {filteredRecords.map((rec, idx) => {
                const isSelected = activeRecord?.key === rec.key;
                const isDiff = rec.englishNameOption === "different_from_previous";

                return (
                  <button
                    key={rec.key}
                    type="button"
                    onClick={() => setSelectedKey(rec.key)}
                    className={`w-full text-right p-3.5 transition-all cursor-pointer flex flex-col gap-1.5 ${
                      isSelected
                        ? "bg-indigo-50/90 border-r-4 border-indigo-600"
                        : "hover:bg-slate-50 border-r-4 border-transparent"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-black text-slate-900 truncate">
                          {idx + 1}. {rec.arabicName}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500 font-bold">
                          <span className="font-mono text-slate-700">فاتورة #{rec.invoiceId}</span>
                          {rec.invoiceDate && <span className="font-mono">{rec.invoiceDate}</span>}
                          {rec.serviceNamesClean[0] && (
                            <span className="truncate max-w-[160px] text-slate-600">
                              • {rec.serviceNamesClean.join(" + ")}
                            </span>
                          )}
                        </div>
                      </div>

                      {rec.isCompleted ? (
                        <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-[10px] font-black">
                          <Check className="w-3 h-3" />
                          <span>مكتمل</span>
                        </span>
                      ) : (
                        <div className="shrink-0 flex flex-wrap items-center justify-end gap-1">
                          {rec.needsNationalId && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-orange-100 text-orange-900 text-[10px] font-black">
                              <CreditCard className="w-3 h-3" />
                              <span>ناقص القومي</span>
                            </span>
                          )}
                          {rec.needsTranslation && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-black">
                              <Clock className="w-3 h-3" />
                              <span>ناقص ترجمة</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span
                        className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md border ${
                          isDiff
                            ? "bg-amber-50 border-amber-200 text-amber-900"
                            : rec.englishNameOption === "client_authorization"
                              ? "bg-indigo-50 border-indigo-200 text-indigo-900"
                              : "bg-slate-100 border-slate-200 text-slate-700"
                        }`}
                      >
                        {getOptionLabel(rec.englishNameOption)}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {rec.nationalId.length === 14 && (
                          <span dir="ltr" className="text-[10.5px] font-mono font-bold text-slate-600">
                            {rec.nationalId}
                          </span>
                        )}
                        {rec.requiresCustomTranslation && !rec.needsTranslation && (
                          <span
                            dir="ltr"
                            className="text-[11px] font-mono font-extrabold text-emerald-800 truncate max-w-[160px]"
                          >
                            {rec.englishName}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Left Pane: Active Customer National ID & Translation Editor (7 cols) */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
            {activeRecord && (
              <>
                {/* Customer Metadata Header */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-bold text-slate-500">الاسم العربي للعميل</div>
                      <h3 className="text-lg sm:text-xl font-black text-slate-950 mt-0.5">
                        {activeRecord.arabicName}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-mono font-black flex items-center gap-1">
                        <Hash className="w-3.5 h-3.5 text-amber-400" />
                        <span>{activeRecord.invoiceId}</span>
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-lg text-xs font-extrabold border ${
                          activeRecord.englishNameOption === "different_from_previous"
                            ? "bg-amber-100 border-amber-300 text-amber-950"
                            : activeRecord.englishNameOption === "client_authorization"
                              ? "bg-indigo-100 border-indigo-300 text-indigo-950"
                              : "bg-slate-200 border-slate-300 text-slate-900"
                        }`}
                      >
                        {getOptionLabel(activeRecord.englishNameOption)}
                      </span>
                    </div>
                  </div>

                  {/* Reference info row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200/80 text-xs text-slate-700 font-bold">
                    <div className="flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">المهنة: {activeRecord.profession || "—"}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-mono" dir="ltr">{activeRecord.phone || "—"}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-bold">
                    <span className="flex items-center gap-1">
                      <User className="w-3.5 h-3.5" />
                      <span>الموظف: {activeRecord.employeeName || "—"}</span>
                    </span>
                    <span>الخدمة: {activeRecord.serviceNamesClean.join(" + ")}</span>
                    <span className="font-mono">{activeRecord.invoiceDate}</span>
                  </div>
                </div>

                {/* National ID Input Card (14 Digits — Required for Passport Services) */}
                <div
                  className={`rounded-2xl border-2 p-4 space-y-2 transition-all ${
                    cleanDraftNationalId.length === 14
                      ? "bg-emerald-50/60 border-emerald-300"
                      : "bg-orange-50/70 border-orange-300"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="passport-translation-national-id"
                      className="text-sm font-black text-slate-950 flex items-center gap-1.5"
                    >
                      <CreditCard className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>الرقم القومي للعميل (14 رقماً)</span>
                      <span className="text-rose-500 font-mono">*</span>
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {derivedBirthDate && (
                        <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-emerald-900">
                          الميلاد: {derivedBirthDate}
                        </span>
                      )}
                      {derivedAgeInfo && (
                        <span
                          className={`text-[11px] font-black px-2 py-0.5 rounded-lg border ${
                            derivedAgeInfo.isMinor
                              ? "bg-amber-100 border-amber-300 text-amber-950"
                              : "bg-emerald-600 border-emerald-600 text-white"
                          }`}
                        >
                          السن: {derivedAgeInfo.label}
                          {derivedAgeInfo.isMinor ? " (قاصر)" : ""}
                        </span>
                      )}
                      <span
                        className={`text-xs font-mono font-black px-2.5 py-0.5 rounded-lg border ${
                          cleanDraftNationalId.length === 14
                            ? "bg-emerald-600 border-emerald-600 text-white"
                            : "bg-white border-orange-300 text-orange-800"
                        }`}
                      >
                        {cleanDraftNationalId.length}/14
                      </span>
                    </div>
                  </div>

                  <input
                    id="passport-translation-national-id"
                    ref={nationalIdInputRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={14}
                    dir="ltr"
                    value={draftNationalId}
                    onChange={(e) => {
                      const val = normalizeDigits(e.target.value).replace(/\D/g, "").slice(0, 14);
                      setDraftNationalId(val);
                      if (feedback) setFeedback(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (activeRecord.requiresCustomTranslation && !draftEnglish.trim()) {
                          if (slotInputRefs.current[0]) {
                            slotInputRefs.current[0]?.focus();
                          } else {
                            inputRef.current?.focus();
                          }
                        } else {
                          void handleSaveTranslation(true);
                        }
                      }
                    }}
                    placeholder="اكتب الـ 14 رقماً للرقم القومي..."
                    className={`w-full bg-white border-2 rounded-xl px-4 py-3 text-lg sm:text-xl font-mono font-black tracking-widest text-right text-slate-950 placeholder:text-slate-300 focus:outline-hidden transition-all ${
                      cleanDraftNationalId.length === 14
                        ? "border-emerald-400 focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100"
                        : "border-orange-300 focus:border-indigo-600 focus:ring-4 focus:ring-indigo-100"
                    }`}
                  />
                  {cleanDraftNationalId.length > 0 && cleanDraftNationalId.length < 14 && (
                    <p className="text-[11px] font-bold text-orange-900">
                      متبقي ({14 - cleanDraftNationalId.length}) أرقام لإكمال الرقم القومي (14 رقماً).
                    </p>
                  )}
                </div>

                {/* If customer selected "نفس الجواز السابق", no English typing is required */}
                {!activeRecord.requiresCustomTranslation && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center gap-3 text-xs sm:text-sm font-bold text-emerald-950">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <div className="font-black">الاسم الإنجليزي: نفس الجواز السابق</div>
                      <p className="text-xs text-emerald-800 mt-0.5">
                        هذا العميل لا يحتاج لكتابة ترجمة إنجليزية جديدة — أدخل الرقم القومي (14 رقماً) أعلاه ثم اضغط حفظ أو Enter للانتقال للعميل التالي.
                      </p>
                    </div>
                  </div>
                )}

                {/* Interactive Word-by-Word Dictionary Suggestions & Custom Input Grid */}
                {activeRecord.requiresCustomTranslation && activeTokens.length > 0 && (
                  <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="space-y-1">
                        <div className="text-xs sm:text-sm font-black text-blue-950 flex items-center gap-1.5">
                          <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                          <span>مقترحات القاموس وتفصيل مقاطع الاسم ({activeTokens.length})</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                          {foundTokensCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-900 border border-blue-200">
                              {foundTokensCount} مسجل بالقاموس (اضغط لاستخدامه أو عدّله لهذا العميل)
                            </span>
                          )}
                          {missingTokensCount > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300">
                              {missingTokensCount} اسم جديد سيُحفظ تلقائياً في القاموس
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {foundTokensCount > 0 && (
                          <button
                            type="button"
                            onClick={handleApplyAllSuggestions}
                            className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>استخدام مقترحات القاموس</span>
                          </button>
                        )}
                        {draftEnglish.trim() && (
                          <button
                            type="button"
                            onClick={handleClearAllInputs}
                            className="px-2.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                            title="مسح الخانات للبدء من جديد"
                          >
                            <Eraser className="w-3.5 h-3.5" />
                            <span>مسح</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Word Cards */}
                    <div
                      className={`grid gap-2.5 ${
                        activeTokens.length <= 2
                          ? "grid-cols-1 sm:grid-cols-2"
                          : activeTokens.length === 3
                            ? "grid-cols-1 sm:grid-cols-3"
                            : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"
                      }`}
                    >
                      {activeTokens.map((token, idx) => {
                        const slotVal = slotValues[idx] || "";
                        const cleanSlot = slotVal.replace(/\s+/g, " ").trim().toUpperCase();
                        const slotHasArabic = /[\u0600-\u06FF]/.test(slotVal);
                        const isUsingDictSuggestion = token.found && cleanSlot === token.english;
                        const isModifiedFromDict =
                          token.found && cleanSlot.length > 0 && cleanSlot !== token.english && !slotHasArabic;
                        const isNewReadyToSave =
                          !token.found &&
                          !slotHasArabic &&
                          cleanSlot.replace(/[^A-Z]/g, "").length >= 2;

                        return (
                          <div
                            key={`${token.word}-${idx}`}
                            className={`rounded-xl border p-2.5 space-y-2 transition-all ${
                              slotHasArabic
                                ? "bg-amber-50 border-amber-400"
                                : isNewReadyToSave
                                  ? "bg-emerald-50/70 border-emerald-300"
                                  : isUsingDictSuggestion
                                    ? "bg-white border-blue-300 ring-1 ring-blue-100"
                                    : isModifiedFromDict
                                      ? "bg-indigo-50/50 border-indigo-300"
                                      : "bg-white border-slate-200"
                            }`}
                          >
                            {/* Arabic Segment Header */}
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs sm:text-sm font-black text-slate-900 truncate">
                                <span className="text-[10px] font-mono text-slate-400 ml-1">{idx + 1}.</span>
                                {token.word}
                              </span>
                              {token.found ? (
                                <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-blue-100 text-blue-800 text-[10px] font-extrabold">
                                  بالقاموس
                                </span>
                              ) : (
                                <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-extrabold">
                                  جديد
                                </span>
                              )}
                            </div>

                            {/* Dictionary Suggestion Chip(s) */}
                            {token.found ? (
                              <button
                                type="button"
                                onClick={() => handleUseSuggestionForSlot(idx, token.english)}
                                className={`w-full px-2 py-1.5 rounded-lg border text-xs font-mono font-black flex items-center justify-between gap-1.5 cursor-pointer transition-all ${
                                  isUsingDictSuggestion
                                    ? "bg-blue-600 border-blue-600 text-white"
                                    : "bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-900"
                                }`}
                                title={`اضغط لاستخدام مقترح القاموس: ${token.english}`}
                              >
                                <span className="text-[10px] font-cairo font-bold shrink-0">
                                  {isUsingDictSuggestion ? "مُختار:" : "مقترح:"}
                                </span>
                                <span dir="ltr" className="truncate">
                                  {token.english}
                                </span>
                                {isUsingDictSuggestion ? (
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <RotateCcw className="w-3 h-3 shrink-0 opacity-75" />
                                )}
                              </button>
                            ) : token.relatedSuggestions.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[10px] font-bold text-slate-500">مقارب:</span>
                                {token.relatedSuggestions.map((rel) => (
                                  <button
                                    key={rel}
                                    type="button"
                                    onClick={() => handleUseSuggestionForSlot(idx, rel)}
                                    dir="ltr"
                                    className="px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-blue-100 border border-slate-300 hover:border-blue-300 text-[11px] font-mono font-extrabold text-slate-800 hover:text-blue-900 cursor-pointer transition-colors"
                                  >
                                    {rel}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-1">
                                غير مسجل — اكتب الترجمة ليُحفظ بالقاموس
                              </div>
                            )}

                            {/* Direct Per-Word English Input */}
                            <input
                              ref={(el) => {
                                slotInputRefs.current[idx] = el;
                              }}
                              type="text"
                              dir="ltr"
                              value={slotVal}
                              onChange={(e) => handleSlotChange(idx, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleSaveTranslation(true);
                                }
                              }}
                              placeholder={token.found ? token.english : "ENGLISH..."}
                              className={`w-full rounded-lg border px-2.5 py-2 text-sm font-mono font-black tracking-wide uppercase focus:outline-hidden transition-colors ${
                                slotHasArabic
                                  ? "bg-amber-100/70 border-amber-500 text-amber-950"
                                  : "bg-white border-slate-300 text-slate-950 placeholder:text-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100"
                              }`}
                            />

                            {/* Bottom Status / Optional Dictionary Update */}
                            {isNewReadyToSave && (
                              <div className="text-[10.5px] font-extrabold text-emerald-800 flex items-center gap-1">
                                <Plus className="w-3 h-3 text-emerald-600 shrink-0" />
                                <span>سيُحفظ جديداً في القاموس</span>
                              </div>
                            )}

                            {isModifiedFromDict && (
                              <div className="space-y-1">
                                <div className="text-[10px] font-bold text-indigo-800">
                                  مُعدّل لهذا العميل (عن {token.english})
                                </div>
                                <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-600 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(overrideDictIndices[idx])}
                                    onChange={(e) =>
                                      setOverrideDictIndices((prev) => ({
                                        ...prev,
                                        [idx]: e.target.checked,
                                      }))
                                    }
                                    className="w-3.5 h-3.5 rounded accent-indigo-600 cursor-pointer"
                                  />
                                  <span>تحديث القاموس أيضاً إلى {cleanSlot}</span>
                                </label>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Main Full English Name Input (Synced Two-Way with Word Slots) */}
                {activeRecord.requiresCustomTranslation && (
                  <>
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-sm font-black text-slate-900">
                          الاسم الإنجليزي الكامل المعتمد للعميل (يمكنك الكتابة هنا مباشرة أو من المقاطع أعلاه):
                        </label>
                        <span
                          className={`text-xs font-bold px-2.5 py-0.5 rounded-lg border ${
                            draftEnglishWords.length === 0
                              ? "bg-slate-100 border-slate-200 text-slate-600"
                              : draftEnglishWords.length === activeTokens.length
                                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                : "bg-amber-50 border-amber-300 text-amber-900"
                          }`}
                        >
                          عدد المقاطع: {draftEnglishWords.length} إنجليزي / {activeTokens.length} عربي
                        </span>
                      </div>

                      <input
                        ref={inputRef}
                        type="text"
                        dir="ltr"
                        value={draftEnglish}
                        onChange={(e) => handleFullEnglishChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleSaveTranslation(true);
                          }
                        }}
                        placeholder="MOHAMED AHMED MAHMOUD ALI"
                        className={`w-full bg-white border-2 rounded-2xl px-4 py-3.5 text-lg sm:text-xl font-mono font-black tracking-wider text-slate-950 placeholder:text-slate-300 focus:outline-hidden transition-all ${
                          hasArabicInDraft
                            ? "border-amber-500 bg-amber-50/40 ring-4 ring-amber-100"
                            : "border-slate-300 focus:border-indigo-600 focus:ring-4 focus:ring-indigo-100"
                        }`}
                      />

                      {hasArabicInDraft && (
                        <div className="bg-amber-100 border border-amber-300 text-amber-950 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>تم رصد حروف عربية! حوّل لوحة المفاتيح إلى الإنجليزية (Alt + Shift).</span>
                        </div>
                      )}

                      {/* Live Dictionary Save Summary Strip */}
                      {(dictionarySyncPlan.newWordsToSave.length > 0 ||
                        dictionarySyncPlan.updatedWordsToSave.length > 0) && (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 space-y-1.5">
                          <div className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
                            <BookOpen className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>
                              سيتم حفظ الأسماء الجديدة تلقائياً في القاموس عند الحفظ (
                              {dictionarySyncPlan.newWordsToSave.length +
                                dictionarySyncPlan.updatedWordsToSave.length}
                              ):
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {dictionarySyncPlan.newWordsToSave.map((item) => (
                              <span
                                key={`new-${item.tokenIndex}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-xs font-bold text-emerald-950"
                              >
                                <span>{item.arabic}</span>
                                <span className="text-emerald-500">←</span>
                                <span dir="ltr" className="font-mono font-black text-emerald-700">
                                  {item.english}
                                </span>
                                <span className="text-[10px] px-1 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                  جديد
                                </span>
                              </span>
                            ))}
                            {dictionarySyncPlan.updatedWordsToSave.map((item) => (
                              <span
                                key={`upd-${item.tokenIndex}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-indigo-300 text-xs font-bold text-indigo-950"
                              >
                                <span>{item.arabic}</span>
                                <span className="text-indigo-500">←</span>
                                <span dir="ltr" className="font-mono font-black text-indigo-700">
                                  {item.english}
                                </span>
                                <span className="text-[10px] px-1 py-0.5 rounded bg-indigo-100 text-indigo-800">
                                  تحديث
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {dictionarySyncPlan.customerOnlyOverrides.length > 0 && (
                        <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl px-3.5 py-2 text-[11px] font-bold text-indigo-900">
                          التعديل على (
                          {dictionarySyncPlan.customerOnlyOverrides
                            .map((o) => `${o.arabic}: ${o.english}`)
                            .join(" ، ")}
                          ) سيُسجَّل لفاتورة هذا العميل فقط مع بقاء المسجل بالقاموس كما هو (يمكنك تفعيل «تحديث القاموس أيضاً» أسفل المقطع إذا أردت تغييره للجميع).
                        </div>
                      )}

                      {dictionarySyncPlan.newWordsToSave.length === 0 &&
                        dictionarySyncPlan.updatedWordsToSave.length === 0 &&
                        dictionarySyncPlan.customerOnlyOverrides.length === 0 && (
                          <p className="text-[11px] text-slate-500 font-semibold">
                            الأسماء الجديدة غير الموجودة بالقاموس تُحفظ تلقائياً في القاموس فور الضغط على حفظ لتظهر كمقترح جاهز في العملاء التاليين.
                          </p>
                        )}
                    </div>

                    {/* Live A5 Sheet English Row Preview */}
                    <div className="border-2 border-slate-900 rounded-xl p-3 bg-slate-50/50 space-y-1">
                      <div className="text-[11px] font-black text-slate-700 flex items-center justify-between gap-2">
                        <span>
                          معاينة سطر الاسم الإنجليزي في ورقة الجوازات (A5):{" "}
                          <span className="text-black">({getOptionLabel(activeRecord.englishNameOption)})</span>
                        </span>
                        <span className="text-[10px] font-bold text-slate-500">معاينة حية</span>
                      </div>
                      <div
                        dir="ltr"
                        className="border-2 border-black bg-white rounded-lg px-3 py-2 text-base sm:text-lg font-mono font-black uppercase tracking-wider text-black text-left break-words min-h-[42px] flex items-center"
                      >
                        {draftEnglish.trim() || (
                          <span dir="rtl" className="font-cairo font-bold text-xs text-slate-400 ml-auto">
                            سيظهر الاسم الإنجليزي هنا فور كتابته...
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {/* Feedback Notice */}
                {feedback && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                      feedback.type === "success"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                        : "bg-rose-50 border-rose-300 text-rose-900"
                    }`}
                  >
                    {feedback.type === "success" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    )}
                    <span>{feedback.text}</span>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!canSubmitCurrentRecord}
                      onClick={() => void handleSaveTranslation(true)}
                      className="px-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 shadow-md disabled:opacity-50 cursor-pointer transition-all"
                    >
                      <Save className="w-4 h-4" />
                      <span>{saving ? "جاري الحفظ..." : "حفظ والانتقال للعميل التالي"}</span>
                      <ArrowLeft className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      disabled={!canSubmitCurrentRecord}
                      onClick={() => void handleSaveTranslation(false)}
                      className="px-4 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <Check className="w-4 h-4" />
                      <span>حفظ فقط</span>
                    </button>
                  </div>

                  <span className="text-[11px] text-slate-400 font-bold">
                    اختصار سريع: اضغط <kbd className="px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded font-mono text-slate-700">Enter</kbd> للحفظ والانتقال للتالي
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
