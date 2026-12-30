import React, { useMemo, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  Printer,
  Calendar,
  Search,
  CheckSquare,
  Square,
  FileText,
  Clock,
  User,
  Hash,
  AlertTriangle,
  Grid3X3,
  Eye,
  Languages,
  X,
  ShieldAlert,
} from "lucide-react";
import { AppSettings, CustomerInput, Invoice, Service } from "../types";

interface PassportDataSheetPrintProps {
  invoices: Invoice[];
  services: Service[];
  settings?: AppSettings;
  onOpenTranslationsTab?: () => void;
}

interface PassportCustomerSheetRecord {
  key: string;
  invoiceId: number;
  invoiceDate: string; // normalized YYYY-MM-DD
  rawInvoiceDate: string;
  employeeName: string;
  customerIndex: number;
  arabicName: string;
  englishName: string;
  englishNameOption?: CustomerInput["englishNameOption"];
  nationalId: string;
  birthDate: string;
  profession: string;
  phone: string;
  applicantCapacity: string;
  serviceNamesRaw: string[];
  serviceNamesClean: string[];
  hasSingleHash: boolean;
  hasDoubleHash: boolean;
  finesSummary: string;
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

function formatArabicPrintDateTime(d: Date): { dateText: string; timeText: string } {
  const dateText = formatLocalYMD(d);
  let hours = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, "0");
  const period = hours >= 12 ? "م" : "ص";
  hours = hours % 12 || 12;
  const timeText = `${String(hours).padStart(2, "0")}:${mins} ${period}`;
  return { dateText, timeText };
}

function extractBirthDateFromNationalId(nid: string): string {
  const digits = (nid || "").replace(/\D/g, "");
  if (digits.length !== 14) return "";
  const century = digits[0] === "2" ? "19" : digits[0] === "3" ? "20" : "";
  if (!century) return "";
  const yy = digits.slice(1, 3);
  const mm = digits.slice(3, 5);
  const dd = digits.slice(5, 7);
  return `${century}${yy}-${mm}-${dd}`;
}

function calculateAgeFromBirthDate(birthDateStr: string): number | null {
  const ymd = normalizeToYMD(birthDateStr);
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const now = new Date();
  let age = now.getFullYear() - year;
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();
  if (currentMonth < month || (currentMonth === month && currentDay < day)) {
    age -= 1;
  }
  if (age < 0 || age > 130) return null;
  return age;
}

interface A5SheetCardProps {
  record: PassportCustomerSheetRecord;
  officeName: string;
  pageNumber: number;
  totalPages: number;
  printTimestamp: { dateText: string; timeText: string };
  showCharGrid: boolean;
  isPrintMode?: boolean;
}

/**
 * High-contrast, ultra-bold A5 Landscape (210 x 148 mm) customer reference sheet
 * for Egyptian Passports Office with a fixed 2 cm (20 mm) right-side stapling margin.
 */
function PassportA5SheetCard({
  record,
  officeName,
  pageNumber,
  totalPages,
  printTimestamp,
  showCharGrid,
  isPrintMode = false,
}: A5SheetCardProps) {
  const professionChars = Array.from(record.profession || "");
  const charCount = professionChars.length;
  const isOverLimit = charCount > 32;
  const remainingChars = Math.max(0, 32 - charCount);
  const nationalIdDigits = (record.nationalId || "").replace(/\D/g, "");
  const paddedDigits = Array.from({ length: 14 }, (_, idx) => nationalIdDigits[idx] || "");
  const resolvedBirthDate = record.birthDate || extractBirthDateFromNationalId(record.nationalId);
  const citizenAge = calculateAgeFromBirthDate(resolvedBirthDate);
  const arabicNameLen = Array.from(record.arabicName || "").length;

  const primaryServiceText = record.serviceNamesClean.join(" + ");
  const englishNameNoteText =
    record.englishNameOption === "different_from_previous"
      ? "الترجمة مختلفة عن الجواز السابق"
      : record.englishNameOption === "client_authorization"
        ? "من واقع تفويض العميل"
        : "";

  return (
    <div
      dir="rtl"
      className={
        isPrintMode
          ? "passport-a5-page bg-white text-black font-cairo flex flex-row"
          : "bg-white text-black font-cairo border border-slate-300 rounded-xl shadow-md w-full max-w-[760px] mx-auto sm:aspect-[210/148] overflow-hidden flex flex-row"
      }
    >
      {/* FIXED 2 CM (20 MM) RIGHT-SIDE STAPLING MARGIN ZONE */}
      <div
        className={
          isPrintMode
            ? "passport-staple-zone-right shrink-0 flex items-center justify-center border-l border-dashed border-slate-300"
            : "w-[9.52%] min-w-[34px] shrink-0 bg-slate-50/90 border-l-2 border-dashed border-slate-300 flex items-center justify-center px-1 select-none"
        }
      >
        <span
          className={
            isPrintMode
              ? "text-[8px] font-bold text-slate-400 [writing-mode:vertical-rl] rotate-180 whitespace-nowrap"
              : "text-[11px] font-black text-slate-500 [writing-mode:vertical-rl] rotate-180 whitespace-nowrap"
          }
        >
          منطقة التدبيس — هامش 2 سم
        </span>
      </div>

      {/* PRINTABLE CONTENT AREA OUTSIDE THE 2 CM RIGHT STAPLING MARGIN */}
      <div
        className={
          isPrintMode
            ? "flex-1 min-h-0 min-w-0 flex flex-col py-[5mm] pl-[6mm] pr-[3mm]"
            : "flex-1 min-h-0 min-w-0 flex flex-col p-2.5"
        }
      >
        <div className="flex-1 min-h-0 border-[2.2px] border-black rounded-lg px-3.5 py-2.5 flex flex-col justify-between bg-white">
          {/* ROW 1: LARGE SUMMARY TITLE + SERVICE (# / ##) + INVOICE & DATE/TIME */}
          <div className="border-b-2 border-black pb-1.5 space-y-1 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[17px] font-black text-black leading-tight">
                ملخص بيانات العميل المطلوبة لكتابتها بالاستمارة
              </div>

              <div className="text-left shrink-0 flex items-center gap-2">
                <div className="text-[10.5px] font-extrabold text-black font-mono leading-none" dir="ltr">
                  {record.invoiceDate || printTimestamp.dateText} · {printTimestamp.timeText}
                </div>
                <div className="inline-flex items-center gap-1.5 bg-black text-white px-2.5 py-0.5 rounded text-[11px] font-black font-mono leading-none">
                  <span>#{record.invoiceId}</span>
                  <span className="opacity-70">|</span>
                  <span>
                    {pageNumber}/{totalPages}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 border-[1.8px] border-black bg-slate-100 rounded px-2 py-0.5 text-[13.5px] font-black text-black leading-tight">
                <span>{primaryServiceText || "خدمة جواز سفر"}</span>
                <span className="font-mono text-[10.5px] font-black">
                  (
                  {record.hasDoubleHash && record.hasSingleHash
                    ? "# / ##"
                    : record.hasDoubleHash
                      ? "##"
                      : "#"}
                  )
                </span>
              </span>
              {record.applicantCapacity && (
                <span className="border border-black bg-white px-1.5 py-0.5 rounded text-[10px] font-black leading-none">
                  صفة التقديم: {record.applicantCapacity}
                </span>
              )}
              {record.finesSummary && (
                <span className="text-[10.5px] font-extrabold text-black">
                  ملاحظات / غرامات: {record.finesSummary}
                </span>
              )}
            </div>
          </div>

          {/* MAIN BODY: Evenly distributed vertical rhythm filling the A5 sheet with crisp dividers */}
          <div className="flex-1 min-h-0 flex flex-col justify-evenly py-1.5 gap-1.5">
            {/* ROW 2 (FIRST): "قومي رقم:" + 14 DIGITS + "تاريخ الميلاد:" + AGE ALL ON ONE SINGLE LINE */}
            <div className="border-[1.8px] border-black rounded-md px-2.5 py-1.5 bg-slate-50/70 flex items-center justify-between gap-1.5 flex-nowrap">
              <span className="text-[11px] font-black text-black shrink-0 whitespace-nowrap">
                قومي رقم:
              </span>
              <div dir="ltr" className="grid grid-cols-[repeat(14,minmax(0,1fr))] gap-[2px] flex-1 min-w-0">
                {paddedDigits.map((digit, idx) => (
                  <div
                    key={idx}
                    className="border-[1.8px] border-black rounded-[3px] py-0.5 text-center font-mono font-black text-[17px] leading-none text-black bg-white"
                  >
                    {digit || "·"}
                  </div>
                ))}
              </div>

              {(resolvedBirthDate || citizenAge !== null) && (
                <div className="flex items-center gap-1 shrink-0">
                  {resolvedBirthDate && (
                    <span className="text-[10.5px] font-black text-black border border-black bg-white rounded px-1.5 py-1 leading-none whitespace-nowrap">
                      تاريخ الميلاد:{" "}
                      <span dir="ltr" className="font-mono">
                        {normalizeToYMD(resolvedBirthDate)}
                      </span>
                    </span>
                  )}
                  {citizenAge !== null && (
                    <span className="bg-black text-white rounded px-2 py-1 text-[11px] font-black leading-none whitespace-nowrap">
                      {citizenAge === 0 ? "السن: أقل من سنة" : `السن: ${citizenAge} سنة`}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* ROW 3: "الاسم بالعربي" LABEL ABOVE + CLEAN FULL-WIDTH SINGLE-LINE RECTANGLE */}
            <div className="space-y-1">
              <div className="text-[12px] font-black text-black leading-none pr-0.5">
                الاسم بالعربي
              </div>
              <div className="border-[2px] border-black rounded-md px-3 py-1.5 bg-white">
                <div
                  className={`${
                    arabicNameLen > 42
                      ? "text-[16.5px]"
                      : arabicNameLen > 34
                        ? "text-[19px]"
                        : arabicNameLen > 26
                          ? "text-[21.5px]"
                          : "text-[24px]"
                  } font-black text-black leading-tight whitespace-nowrap overflow-hidden text-ellipsis`}
                >
                  {record.arabicName || "—"}
                </div>
              </div>
            </div>

            {/* DIVIDER BETWEEN ARABIC NAME AND ENGLISH NAME */}
            <div className="border-t-[1.5px] border-dashed border-black/35" />

            {/* ROW 4: "الاسم بالإنجليزي" LABEL ABOVE (+ OPTIONAL PARENTHETICAL NOTE) + ENGLISH NAME RECTANGLE */}
            <div className="space-y-1">
              <div className="text-[12px] font-black text-black leading-none pr-0.5 flex flex-wrap items-center gap-1.5">
                <span>الاسم بالإنجليزي</span>
                {englishNameNoteText && (
                  <span className="text-[12px] font-black text-black">
                    ({englishNameNoteText})
                  </span>
                )}
              </div>
              <div className="border-[2px] border-black rounded-md px-3 py-1.5 bg-white">
                {(() => {
                  const engText = (record.englishName || "").trim();
                  const isArabicText = /[\u0600-\u06FF]/.test(engText);
                  return (
                    <div
                      dir={isArabicText ? "rtl" : "ltr"}
                      className={
                        isArabicText
                          ? "text-[20px] font-black text-black leading-snug text-right break-words"
                          : "text-[20px] font-black font-mono text-black uppercase tracking-[0.06em] leading-snug text-left break-words"
                      }
                    >
                      {engText ? (isArabicText ? engText : engText.toUpperCase()) : "—"}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* DIVIDER BETWEEN ENGLISH NAME AND PROFESSION */}
            <div className="border-t-[1.5px] border-dashed border-black/35" />

            {/* ROW 5: "المهنة المطلوبة:" + PROFESSION (SINGLE LINE) -> COUNTER LINE -> 2x16 CHAR GRID */}
            <div className="border-[2.2px] border-black rounded-md px-3 py-2 bg-white space-y-1.5">
              {/* Line 1: "المهنة المطلوبة:" + Profession on a single full-width line */}
              <div className="flex items-baseline gap-2 flex-nowrap">
                <span className="text-[12.5px] font-black text-black shrink-0 whitespace-nowrap">
                  المهنة المطلوبة:
                </span>
                <div
                  className={`${
                    charCount > 30
                      ? "text-[16.5px]"
                      : charCount > 24
                        ? "text-[18.5px]"
                        : "text-[21px]"
                  } font-black text-black leading-tight whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0`}
                >
                  {record.profession || "— غير مسجلة —"}
                </div>
              </div>

              {/* Line 2: Character Counter */}
              <div className="flex items-center justify-between gap-2 border-t border-black/20 pt-1">
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded text-[11px] font-black font-mono bg-black text-white leading-none whitespace-nowrap">
                    عدد الحروف: {charCount} / 32
                  </span>
                  {!isOverLimit ? (
                    <span className="text-[10.5px] font-extrabold text-black border border-black px-1.5 py-0.5 rounded leading-none whitespace-nowrap">
                      المتبقي: {remainingChars}
                    </span>
                  ) : (
                    <span className="text-[10.5px] font-black text-black border-2 border-black px-1.5 py-0.5 rounded leading-none whitespace-nowrap">
                      تجاوز الحد!
                    </span>
                  )}
                </div>
                {showCharGrid && (
                  <span className="text-[9px] font-bold text-black">
                    العلامة (␣) تمثل مسافة محسوبة ضمن الـ 32 حرفاً
                  </span>
                )}
              </div>

              {showCharGrid && (
                <div className="space-y-1">
                  {[0, 16].map((rowOffset) => (
                    <div
                      key={rowOffset}
                      dir="rtl"
                      className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-0.5"
                    >
                      {Array.from({ length: 16 }, (_, colIdx) => {
                        const pos = rowOffset + colIdx;
                        const ch = professionChars[pos];
                        const isFilled = ch !== undefined;
                        const isSpace = ch === " ";
                        return (
                          <div
                            key={pos}
                            className={`flex flex-col items-center justify-between rounded-[2px] py-0.5 leading-none ${
                              isFilled
                                ? "border-[1.5px] border-black bg-white"
                                : "border border-dashed border-slate-400 bg-slate-50/40"
                            }`}
                          >
                            <span className="text-[7px] font-mono font-bold text-slate-600 leading-none">
                              {pos + 1}
                            </span>
                            <span className="text-[12px] font-black text-black leading-none h-[15px] flex items-center justify-center">
                              {isFilled ? (isSpace ? "␣" : ch) : ""}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* FOOTER */}
          <div className="border-t-[1.8px] border-black pt-1 mt-1 shrink-0 flex items-center justify-between gap-2 text-[9.5px] font-extrabold text-black leading-none">
            <span>الموظف: {record.employeeName || "—"}</span>
            {record.phone && (
              <span className="font-mono" dir="ltr">
                {record.phone}
              </span>
            )}
            <span>
              تاريخ الطباعة: {printTimestamp.dateText} ({printTimestamp.timeText})
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function PassportDataSheetPrint({
  invoices,
  services,
  settings,
  onOpenTranslationsTab,
}: PassportDataSheetPrintProps) {
  const todayYMD = useMemo(() => formatLocalYMD(new Date()), []);
  const yesterdayYMD = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return formatLocalYMD(d);
  }, []);

  const [dateMode, setDateMode] = useState<"today" | "yesterday" | "range">("today");
  const [fromDate, setFromDate] = useState<string>(todayYMD);
  const [toDate, setToDate] = useState<string>(todayYMD);
  const [hashFilter, setHashFilter] = useState<"all" | "single" | "double">("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [showCharGrid, setShowCharGrid] = useState<boolean>(true);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [printTargets, setPrintTargets] = useState<PassportCustomerSheetRecord[]>([]);
  const [printBlockWarning, setPrintBlockWarning] = useState<{
    mode: "single" | "batch";
    missingRecords: PassportCustomerSheetRecord[];
    totalRequested: number;
  } | null>(null);
  const [printTimestamp, setPrintTimestamp] = useState<{ dateText: string; timeText: string }>(() =>
    formatArabicPrintDateTime(new Date())
  );

  // Extract all customers with passport services starting with # or ##
  const allPassportCustomers = useMemo<PassportCustomerSheetRecord[]>(() => {
    const list: PassportCustomerSheetRecord[] = [];
    for (const inv of invoices) {
      const normDate = normalizeToYMD(inv.date);
      const customers = Array.isArray(inv.customers) ? inv.customers : [];
      customers.forEach((cust, cIdx) => {
        const custServices = Array.isArray(cust.services) ? cust.services : [];
        const matchedRawNames: string[] = [];
        const matchedCleanNames: string[] = [];
        const fineParts: string[] = [];
        let hasSingleHash = false;
        let hasDoubleHash = false;

        for (const s of custServices) {
          const srvId = String(s.serviceId || "").trim();
          const catalogMatch = services.find((srv) => srv.id === srvId || srv.name === srvId);
          const fullName = (catalogMatch?.name || srvId).trim();
          if (!fullName.startsWith("#")) continue;

          if (fullName.startsWith("##")) {
            hasDoubleHash = true;
          } else {
            hasSingleHash = true;
          }

          matchedRawNames.push(fullName);
          const cleanName = fullName.replace(/^#+\s*/, "").trim() || fullName;
          matchedCleanNames.push(cleanName);

          if (Array.isArray(s.fines) && s.fines.length > 0) {
            s.fines.forEach((f) => {
              if (f.name?.trim()) fineParts.push(f.name.trim());
            });
          } else if (s.fineName?.trim()) {
            fineParts.push(s.fineName.trim());
          }
        }

        if (matchedRawNames.length === 0) return;

        list.push({
          key: `${inv.invoiceId}-${cIdx}`,
          invoiceId: inv.invoiceId,
          invoiceDate: normDate,
          rawInvoiceDate: inv.date || "",
          employeeName: inv.employeeName || "",
          customerIndex: cIdx,
          arabicName: (cust.arabicName || "").trim(),
          englishName: (cust.englishName || "").trim(),
          englishNameOption: cust.englishNameOption,
          nationalId: (cust.nationalId || "").trim(),
          birthDate: (cust.birthDate || "").trim(),
          profession: (cust.profession || "").trim(),
          phone: (cust.phone || "").trim(),
          applicantCapacity: (cust.applicantCapacity || "").trim(),
          serviceNamesRaw: matchedRawNames,
          serviceNamesClean: Array.from(new Set(matchedCleanNames)),
          hasSingleHash,
          hasDoubleHash,
          finesSummary: Array.from(new Set(fineParts)).join(" + "),
        });
      });
    }
    return list;
  }, [invoices, services]);

  // Apply date preset, hash filter (# / ##), and search query
  const filteredRecords = useMemo(() => {
    const startYMD = dateMode === "today" ? todayYMD : dateMode === "yesterday" ? yesterdayYMD : fromDate;
    const endYMD = dateMode === "today" ? todayYMD : dateMode === "yesterday" ? yesterdayYMD : toDate;
    const q = searchQuery.trim().toLowerCase();

    return allPassportCustomers.filter((rec) => {
      if (startYMD && rec.invoiceDate && rec.invoiceDate < startYMD) return false;
      if (endYMD && rec.invoiceDate && rec.invoiceDate > endYMD) return false;
      if (!rec.invoiceDate && (startYMD || endYMD)) return false;

      if (hashFilter === "single" && !rec.hasSingleHash) return false;
      if (hashFilter === "double" && !rec.hasDoubleHash) return false;

      if (q) {
        const hay = [
          rec.arabicName,
          rec.englishName,
          rec.nationalId,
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
  }, [allPassportCustomers, dateMode, todayYMD, yesterdayYMD, fromDate, toDate, hashFilter, searchQuery]);

  // Auto-select all filtered records whenever filters change
  useEffect(() => {
    setSelectedKeys(new Set(filteredRecords.map((r) => r.key)));
    setPreviewKey((prev) => {
      if (prev && filteredRecords.some((r) => r.key === prev)) return prev;
      return filteredRecords[0]?.key || null;
    });
  }, [filteredRecords]);

  const selectedRecords = useMemo(
    () => filteredRecords.filter((r) => selectedKeys.has(r.key)),
    [filteredRecords, selectedKeys]
  );

  const activePreviewRecord = useMemo(
    () => filteredRecords.find((r) => r.key === previewKey) || filteredRecords[0] || null,
    [filteredRecords, previewKey]
  );

  const toggleSelectOne = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedKeys(new Set(filteredRecords.map((r) => r.key)));
  };

  const handleClearSelection = () => {
    setSelectedKeys(new Set());
  };

  const isRecordPendingTranslation = (r: PassportCustomerSheetRecord) => {
    const eng = (r.englishName || "").trim();
    const needsCustom =
      r.englishNameOption === "different_from_previous" ||
      r.englishNameOption === "client_authorization" ||
      eng === "الترجمة مختلفة عن الجواز السابق" ||
      eng === "من واقع تفويض العميل";
    if (!needsCustom) return false;
    return !eng || /[\u0600-\u06FF]/.test(eng) || !/[A-Za-z]/.test(eng);
  };

  const isRecordMissingNationalId = (r: PassportCustomerSheetRecord) =>
    (r.nationalId || "").replace(/\D/g, "").length !== 14;

  const isRecordIncompleteForPrint = (r: PassportCustomerSheetRecord) =>
    isRecordPendingTranslation(r) || isRecordMissingNationalId(r);

  const getPendingReasonLabel = (r: PassportCustomerSheetRecord) => {
    const missingNid = isRecordMissingNationalId(r);
    const missingEng = isRecordPendingTranslation(r);
    const eng = (r.englishName || "").trim();
    const engLabel =
      r.englishNameOption === "client_authorization" || eng === "من واقع تفويض العميل"
        ? "من واقع تفويض العميل"
        : "الترجمة مختلفة عن الجواز السابق";

    if (missingNid && missingEng) {
      return `ناقص الرقم القومي + ${engLabel}`;
    }
    if (missingNid) {
      return "ناقص الرقم القومي (14 رقم)";
    }
    return engLabel;
  };

  // Trigger exact A5 Landscape Print (210 x 148 mm) with a fixed 2 cm (20 mm) right-side stapling margin
  // Strictly enforces completed 14-digit National ID and English translation for all records before printing
  const triggerPrintRecords = (
    recordsToPrint: PassportCustomerSheetRecord[],
    mode: "single" | "batch" = "batch"
  ) => {
    if (recordsToPrint.length === 0) return;

    const missingRecords = recordsToPrint.filter(isRecordIncompleteForPrint);
    if (missingRecords.length > 0) {
      setPrintBlockWarning({
        mode,
        missingRecords,
        totalRequested: recordsToPrint.length,
      });
      return;
    }

    const nowStamp = formatArabicPrintDateTime(new Date());
    setPrintTimestamp(nowStamp);
    setPrintTargets(recordsToPrint);

    const existingStyle = document.getElementById("passport-a5-print-style");
    if (existingStyle) existingStyle.remove();

    const style = document.createElement("style");
    style.id = "passport-a5-print-style";
    style.textContent = `
      @media print {
        @page {
          size: A5 landscape;
          margin: 0;
        }
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          color: #000000 !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        body > *:not(#passport-a5-print-root) {
          display: none !important;
        }
        #passport-a5-print-root {
          display: block !important;
          width: 210mm !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        .passport-a5-page {
          width: 210mm !important;
          height: 147mm !important;
          box-sizing: border-box !important;
          margin: 0 !important;
          padding: 0 !important;
          page-break-after: always !important;
          break-after: page !important;
          page-break-inside: avoid !important;
          break-inside: avoid !important;
          overflow: hidden !important;
        }
        .passport-a5-page:last-child {
          page-break-after: auto !important;
          break-after: auto !important;
        }
        .passport-staple-zone-right {
          width: 20mm !important;
          min-width: 20mm !important;
          max-width: 20mm !important;
          height: 100% !important;
          box-sizing: border-box !important;
        }
      }
    `;
    document.head.appendChild(style);

    const cleanup = () => {
      const el = document.getElementById("passport-a5-print-style");
      if (el) el.remove();
      setPrintTargets([]);
      window.removeEventListener("afterprint", cleanup);
    };

    window.addEventListener("afterprint", cleanup);
    setTimeout(() => {
      window.print();
      // Fallback cleanup in case afterprint does not fire in some iframe environments
      setTimeout(() => {
        const el = document.getElementById("passport-a5-print-style");
        if (el) el.remove();
      }, 2500);
    }, 180);
  };

  const officeName = settings?.headerText?.trim() || "مكتب مزايا للجوازات";
  const over32Count = filteredRecords.filter((r) => Array.from(r.profession).length > 32).length;
  const pendingTranslationInListCount = filteredRecords.filter(isRecordIncompleteForPrint).length;
  const pendingTranslationInSelectedCount = selectedRecords.filter(isRecordIncompleteForPrint).length;

  return (
    <div dir="rtl" className="space-y-4 font-cairo">
      {/* Header Banner */}
      <div className="bg-slate-900 text-white rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <span>طباعة صفحة بيانات عملاء الجوازات (A5 بالعرض · هامش تدبيس 2 سم يمين)</span>
          </h2>
          <p className="text-xs text-slate-300 mt-0.5">
            صفحة A5 بالعرض مستقلة لكل عميل مع هامش ثابت 2 سم جهة اليمين للتدبيس بالاستمارة اليدوية، بخط عريض وكبير لتوضيح الاسم والرقم القومي وعدد حروف المهنة (32 حرف).
          </p>
        </div>

        <button
          type="button"
          disabled={selectedRecords.length === 0}
          onClick={() => triggerPrintRecords(selectedRecords, "batch")}
          className={`px-5 py-2.5 disabled:bg-slate-700 disabled:text-slate-400 rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:cursor-not-allowed ${
            pendingTranslationInSelectedCount > 0
              ? "bg-rose-500 hover:bg-rose-400 text-white"
              : "bg-amber-400 hover:bg-amber-300 text-slate-950"
          }`}
          title={
            pendingTranslationInSelectedCount > 0
              ? `يوجد ${pendingTranslationInSelectedCount} عميل ينقصه الرقم القومي أو الترجمة الإنجليزية`
              : "طباعة الصفحات المحددة"
          }
        >
          {pendingTranslationInSelectedCount > 0 ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <Printer className="w-4 h-4 shrink-0" />
          )}
          <span>
            طباعة المحدد ({selectedRecords.length} {selectedRecords.length === 1 ? "صفحة A5" : "صفحة A5"})
            {pendingTranslationInSelectedCount > 0 ? ` · ${pendingTranslationInSelectedCount} ناقص بيانات` : ""}
          </span>
        </button>
      </div>

      {pendingTranslationInListCount > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              يوجد <strong className="font-mono">{pendingTranslationInListCount}</strong> عميل في هذه القائمة لم يُستوفَ رقمه القومي (14 رقم) أو ترجمته الإنجليزية بعد.
            </span>
          </div>
          {onOpenTranslationsTab && (
            <button
              type="button"
              onClick={onOpenTranslationsTab}
              className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-black cursor-pointer transition-colors"
            >
              الانتقال لقسم ترجمة واستكمال الجوازات
            </button>
          )}
        </div>
      )}

      {/* Filters Toolbar: Today / Yesterday / Date Range + #/## + Search + 32-char Grid Toggle */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-black text-slate-700 flex items-center gap-1">
              <Calendar className="w-4 h-4 text-slate-600" />
              <span>الفترة:</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setDateMode("today");
                setFromDate(todayYMD);
                setToDate(todayYMD);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                dateMode === "today"
                  ? "bg-slate-950 text-white border-slate-950 shadow-xs"
                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
              }`}
            >
              اليوم ({todayYMD})
            </button>
            <button
              type="button"
              onClick={() => {
                setDateMode("yesterday");
                setFromDate(yesterdayYMD);
                setToDate(yesterdayYMD);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                dateMode === "yesterday"
                  ? "bg-slate-950 text-white border-slate-950 shadow-xs"
                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
              }`}
            >
              أمس ({yesterdayYMD})
            </button>
            <button
              type="button"
              onClick={() => setDateMode("range")}
              className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                dateMode === "range"
                  ? "bg-slate-950 text-white border-slate-950 shadow-xs"
                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
              }`}
            >
              من تاريخ – إلى تاريخ
            </button>
          </div>

          {/* Hash Type Filter (# / ##) */}
          <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-xl p-1">
            {[
              { id: "all", label: "الكل (# و ##)" },
              { id: "single", label: "جوازات (#)" },
              { id: "double", label: "خدمات (##)" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setHashFilter(opt.id as "all" | "single" | "double")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
                  hashFilter === opt.id
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Custom Date Range Inputs */}
        {dateMode === "range" && (
          <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-700">من تاريخ:</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-hidden focus:border-slate-900"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-700">إلى تاريخ:</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-hidden focus:border-slate-900"
              />
            </div>
          </div>
        )}

        {/* Search + Grid Toggle + Counters */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم العربي أو الإنجليزي أو الرقم القومي أو رقم الفاتورة..."
              className="w-full bg-white border border-slate-300 rounded-xl pr-9 pl-3 py-2 text-xs font-bold text-slate-900 placeholder-slate-400 focus:outline-hidden focus:border-slate-900"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showCharGrid}
                onChange={(e) => setShowCharGrid(e.target.checked)}
                className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
              />
              <Grid3X3 className="w-3.5 h-3.5 text-slate-700" />
              <span>إظهار مربعات عد الـ 32 حرف للمهنة</span>
            </label>

            <div className="text-xs font-black text-slate-700 bg-white border border-slate-300 rounded-xl px-3 py-1.5">
              إجمالي العملاء: <span className="font-mono text-slate-950">{filteredRecords.length}</span> · المحدد للطباعة:{" "}
              <span className="font-mono text-emerald-700">{selectedRecords.length} صفحة A5</span>
            </div>
          </div>
        </div>

        {over32Count > 0 && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              تنبيه: يوجد عدد ({over32Count}) عميل تتجاوز مهنتهم 32 حرفاً — يرجى مراجعتهم قبل تقديم الاستمارة للجوازات.
            </span>
          </div>
        )}
      </div>

      {/* Main Workspace: Customers List (Left/Right) + Live A5 Print Preview */}
      {filteredRecords.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-slate-300 rounded-2xl py-16 px-6 text-center space-y-2">
          <FileText className="w-10 h-10 text-slate-400 mx-auto" />
          <p className="text-sm font-black text-slate-800">
            لا توجد معاملات جوازات (# أو ##) مطابقة للتاريخ المحدد حالياً
          </p>
          <p className="text-xs text-slate-500">
            يمكنك اختيار «أمس» أو تحديد نطاق تاريخ «من – إلى» بالأعلى لعرض وطباعة صفحات العملاء.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Customer Queue List (5 cols) */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-slate-700" />
                <span className="text-xs font-black text-slate-900">
                  قائمة عملاء الجوازات ({filteredRecords.length} عميل = {filteredRecords.length} صفحة A5)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="text-[11px] font-bold text-slate-800 hover:underline cursor-pointer"
                >
                  تحديد الكل
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                >
                  إلغاء التحديد
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
              {filteredRecords.map((rec, idx) => {
                const isSelected = selectedKeys.has(rec.key);
                const isPreviewed = activePreviewRecord?.key === rec.key;
                const profLen = Array.from(rec.profession).length;
                const overLimit = profLen > 32;

                return (
                  <div
                    key={rec.key}
                    onClick={() => setPreviewKey(rec.key)}
                    className={`p-3.5 transition-colors cursor-pointer ${
                      isPreviewed
                        ? "bg-indigo-50/70 border-r-4 border-r-slate-950"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectOne(rec.key);
                          }}
                          className="mt-0.5 text-slate-900 cursor-pointer shrink-0"
                          title={isSelected ? "إلغاء التحديد للطباعة" : "تحديد للطباعة"}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5 text-slate-950" />
                          ) : (
                            <Square className="w-5 h-5 text-slate-400" />
                          )}
                        </button>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-mono font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                              #{rec.invoiceId}
                            </span>
                            <span className="text-xs font-black text-slate-950">
                              {idx + 1}. {rec.arabicName || "عميل بدون اسم"}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">
                              ({rec.invoiceDate})
                            </span>
                          </div>

                          {rec.englishName && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <div
                                dir={/[\u0600-\u06FF]/.test(rec.englishName) ? "rtl" : "ltr"}
                                className={`text-xs font-bold text-right ${
                                  /[\u0600-\u06FF]/.test(rec.englishName)
                                    ? "font-cairo text-amber-800"
                                    : "font-mono text-slate-700 uppercase"
                                }`}
                              >
                                {rec.englishName}
                              </div>
                              {isRecordPendingTranslation(rec) && (
                                <span className="text-[10px] font-black bg-amber-100 text-amber-950 border border-amber-300 px-1.5 py-0.5 rounded">
                                  بانتظار كتابة الترجمة
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                            <span className="text-indigo-900 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                              {rec.serviceNamesClean.join(" + ")}
                            </span>
                            {rec.nationalId.replace(/\D/g, "").length === 14 ? (
                              <span dir="ltr" className="font-mono text-slate-800 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                                {rec.nationalId}
                              </span>
                            ) : (
                              <span className="text-[10px] font-black bg-orange-100 text-orange-950 border border-orange-300 px-2 py-0.5 rounded-md">
                                ناقص الرقم القومي
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs pt-0.5">
                            <span className="font-bold text-slate-800">
                              المهنة: <strong className="text-black">{rec.profession || "—"}</strong>
                            </span>
                            <span
                              className={`text-[11px] font-mono font-black px-2 py-0.5 rounded-md border ${
                                overLimit
                                  ? "bg-rose-100 text-rose-900 border-rose-300"
                                  : "bg-emerald-50 text-emerald-900 border-emerald-200"
                              }`}
                            >
                              {profLen} / 32 حرف
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerPrintRecords([rec], "single");
                          }}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-black flex items-center gap-1.5 cursor-pointer transition-colors ${
                            isRecordIncompleteForPrint(rec)
                              ? "bg-rose-600 hover:bg-rose-700 text-white"
                              : "bg-slate-900 hover:bg-slate-800 text-white"
                          }`}
                          title={
                            isRecordIncompleteForPrint(rec)
                              ? "بيانات العميل ناقصة (الرقم القومي أو الترجمة الإنجليزية) — يلزم الاستكمال قبل الطباعة"
                              : "طباعة صفحة A5 لهذا العميل فقط"
                          }
                        >
                          {isRecordIncompleteForPrint(rec) ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : (
                            <Printer className="w-3.5 h-3.5" />
                          )}
                          <span>طباعة A5</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewKey(rec.key);
                          }}
                          className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>معاينة</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live A5 Landscape Sheet Preview (7 cols) */}
          <div className="xl:col-span-7 bg-slate-100 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                <Hash className="w-4 h-4 text-slate-700" />
                <span>معاينة حية لورقة A5 بالعرض (هامش تدبيس 2 سم يمين الورقة)</span>
              </div>
              {activePreviewRecord && (
                <button
                  type="button"
                  onClick={() => triggerPrintRecords([activePreviewRecord], "single")}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-black flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isRecordIncompleteForPrint(activePreviewRecord)
                      ? "bg-rose-600 hover:bg-rose-700 text-white"
                      : "bg-slate-950 hover:bg-slate-800 text-white"
                  }`}
                >
                  {isRecordIncompleteForPrint(activePreviewRecord) ? (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  ) : (
                    <Printer className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isRecordIncompleteForPrint(activePreviewRecord)
                      ? "يلزم استكمال البيانات قبل الطباعة"
                      : "طباعة هذه الورقة"}
                  </span>
                </button>
              )}
            </div>

            {activePreviewRecord && (
              <PassportA5SheetCard
                record={activePreviewRecord}
                officeName={officeName}
                pageNumber={
                  Math.max(
                    1,
                    filteredRecords.findIndex((r) => r.key === activePreviewRecord.key) + 1
                  )
                }
                totalPages={filteredRecords.length}
                printTimestamp={printTimestamp}
                showCharGrid={showCharGrid}
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-600 px-1">
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  مقاس الطباعة المضبوط تلقائياً: A5 بالعرض (21 × 14.8 سم) + هامش تدبيس ثابت 2 سم جهة اليمين
                </span>
              </span>
              <span>صفحة لكل عميل</span>
            </div>
          </div>
        </div>
      )}

      {/* Blocking Warning Modal when untranslated names exist */}
      {printBlockWarning && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 font-cairo"
          onClick={() => setPrintBlockWarning(null)}
        >
          <div
            className="bg-white border-2 border-rose-500 rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden animate-fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-rose-600 text-white px-5 py-4 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-6 h-6 text-white" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black leading-tight">
                    لا يمكن الطباعة — يلزم استكمال الرقم القومي والترجمة أولاً
                  </h3>
                  <p className="text-xs text-rose-100 font-bold mt-1">
                    {printBlockWarning.mode === "single"
                      ? "بيانات الرقم القومي أو الترجمة الإنجليزية لهذا العميل غير مكتملة بعد."
                      : `تم إيقاف طباعة (${printBlockWarning.totalRequested}) صفحة لوجود (${printBlockWarning.missingRecords.length}) عميل بدون رقم قومي أو ترجمة إنجليزية مكتملة.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPrintBlockWarning(null)}
                className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer shrink-0"
                title="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 text-xs sm:text-sm font-bold text-amber-950 leading-relaxed">
                لضمان عدم طباعة ورقة بيانات الجوازات (A5) ببيانات ناقصة، يجب أولاً استكمال{" "}
                <strong className="text-amber-900">الرقم القومي (14 رقماً)</strong> و{" "}
                <strong className="text-amber-900">الاسم الإنجليزي</strong> المطلوب لجميع العملاء من شاشة ترجمة واستكمال الجوازات.
              </div>

              <div className="space-y-2">
                <div className="text-xs font-black text-slate-700 flex items-center justify-between">
                  <span>العملاء المطلوب استكمال بياناتهم ({printBlockWarning.missingRecords.length}):</span>
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-2xl bg-slate-50">
                  {printBlockWarning.missingRecords.map((rec, idx) => {
                    const reasonText = getPendingReasonLabel(rec);
                    const isAuth = reasonText === "من واقع تفويض العميل";
                    return (
                      <div
                        key={rec.key}
                        className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white"
                      >
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-black text-slate-900 flex items-center gap-1.5">
                            <span className="text-[11px] font-mono font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                              #{rec.invoiceId}
                            </span>
                            <span className="truncate">
                              {idx + 1}. {rec.arabicName || "عميل بدون اسم"}
                            </span>
                          </div>
                          {rec.serviceNamesClean.length > 0 && (
                            <div className="text-[11px] font-bold text-slate-500 mt-0.5 truncate">
                              {rec.serviceNamesClean.join(" + ")} · {rec.invoiceDate}
                            </div>
                          )}
                        </div>
                        <span
                          className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                            isAuth
                              ? "bg-indigo-50 border-indigo-200 text-indigo-900"
                              : "bg-amber-50 border-amber-300 text-amber-950"
                          }`}
                        >
                          {reasonText}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              {onOpenTranslationsTab ? (
                <button
                  type="button"
                  onClick={() => {
                    setPrintBlockWarning(null);
                    onOpenTranslationsTab();
                  }}
                  className="flex-1 sm:flex-none px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                >
                  <Languages className="w-4 h-4 shrink-0" />
                  <span>الانتقال إلى قسم ترجمة واستكمال الجوازات</span>
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={() => setPrintBlockWarning(null)}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-colors"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden Print-Only Portal mounted directly on document.body during print */}
      {printTargets.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          <div id="passport-a5-print-root" className="hidden print:block bg-white">
            {printTargets.map((rec, idx) => (
              <React.Fragment key={rec.key}>
                <PassportA5SheetCard
                  record={rec}
                  officeName={officeName}
                  pageNumber={idx + 1}
                  totalPages={printTargets.length}
                  printTimestamp={printTimestamp}
                  showCharGrid={showCharGrid}
                  isPrintMode
                />
              </React.Fragment>
            ))}
          </div>,
          document.body
        )}
    </div>
  );
}
