import React, { useMemo, useState, useEffect, useRef } from "react";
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
  Eye,
  Languages,
  X,
  ShieldAlert,
  Save,
  BookOpen,
  Sparkles,
  Check,
  CheckCircle2,
  CreditCard,
  Eraser,
  Edit3,
  Trash2,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Plus,
  History,
  RotateCcw,
  Keyboard,
} from "lucide-react";
import {
  AppSettings,
  CustomerInput,
  DEFAULT_APPLICANT_CAPACITIES,
  DictionaryItem,
  Employee,
  GovernmentFine,
  Invoice,
  InvoiceStatus,
  PassportCustomerReview,
  PassportReviewRulesConfig,
  Service,
} from "../types";
import { playDeferredDeliveryBlockedSound, playLanguageWarningSound } from "../lib/audio";
import {
  analyzeArabicNameForTranslation,
  normalizeArabic,
  splitEnglishAcrossTokens,
} from "../lib/dictionary";
import { saveDictionaryBatch, updateInvoiceOnServer } from "../lib/api";
import { extractBirthDateFromNationalId as extractBirthDateSmart, normalizeDigits } from "../lib/fastCustomerParser";
import { recalculateCustomerServicesDeliveryDates } from "../lib/businessDays";
import { getArabicOrdinalLabel, getCustomerTheme, getServiceItemTheme } from "../lib/customerVisualThemes";
import { getInvoiceDeferredSummary } from "../lib/deferred";
import PassportReviewSelector from "./PassportReviewSelector";
import OnScreenEnglishKeyboard from "./OnScreenEnglishKeyboard";
import {
  evaluatePassportRequirements,
  formatPassportReviewLabels,
  getAutoProfessionForAge,
  parseEgyptianNationalId,
  resolvePassportReviewRules,
  syncPassportReviewForDemographics,
  validatePassportCustomerReview,
} from "../lib/passportReviewRules";

interface PassportDataSheetPrintProps {
  invoices: Invoice[];
  services: Service[];
  settings?: AppSettings;
  dictionary?: DictionaryItem[];
  governmentFines?: GovernmentFine[];
  activeEmployee?: Employee;
  onInvoiceUpdated?: (updatedInv: Invoice) => void;
  onDictionaryUpdated?: (updatedDict: DictionaryItem[]) => void;
}

export interface PassportCustomerSheetRecord {
  key: string;
  invoiceId: number;
  invoiceDate: string; // normalized YYYY-MM-DD
  rawInvoiceDate: string;
  employeeName: string;
  customerIndex: number;
  arabicName: string;
  englishName: string;
  englishNameOption: "previous" | "different_from_previous" | "client_authorization";
  requiresCustomTranslation: boolean;
  needsTranslation: boolean;
  needsNationalId: boolean;
  isCompleted: boolean;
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
  passportReview?: PassportCustomerReview;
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
  const digits = normalizeDigits(nid || "").replace(/\D/g, "");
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

export function extractPassportCustomerSheetRecords(
  invoices: Invoice[],
  services: Service[]
): PassportCustomerSheetRecord[] {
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
        applicantCapacity: (cust.applicantCapacity || "").trim(),
        serviceNamesRaw: matchedRawNames,
        serviceNamesClean: Array.from(new Set(matchedCleanNames)),
        hasSingleHash,
        hasDoubleHash,
        finesSummary: Array.from(new Set(fineParts)).join(" + "),
        passportReview: cust.passportReview,
      });
    });
  }
  return list;
}

export function countPendingPassportRecords(
  invoices: Invoice[],
  services: Service[]
): number {
  return extractPassportCustomerSheetRecords(invoices, services).filter((r) => !r.isCompleted).length;
}

interface A5SheetCardProps {
  record: PassportCustomerSheetRecord;
  officeName: string;
  pageNumber: number;
  totalPages: number;
  printTimestamp: { dateText: string; timeText: string };
  passportRules: PassportReviewRulesConfig;
  isPrintMode?: boolean;
}

/**
 * High-contrast, ultra-bold A5 Landscape (210 x 148 mm) customer reference sheet
 * for Egyptian Passports Office with a fixed 2 cm (20 mm) right-side stapling margin.
 */
function PassportA5SheetCard({
  record,
  pageNumber,
  totalPages,
  printTimestamp,
  passportRules,
  isPrintMode = false,
}: A5SheetCardProps) {
  const professionChars = Array.from(record.profession || "");
  const charCount = professionChars.length;
  const isOverLimit = charCount > 32;
  const nationalIdDigits = (record.nationalId || "").replace(/\D/g, "");
  const paddedDigits = Array.from({ length: 14 }, (_, idx) => nationalIdDigits[idx] || "");
  const resolvedBirthDate = record.birthDate || extractBirthDateFromNationalId(record.nationalId);
  const citizenAge = calculateAgeFromBirthDate(resolvedBirthDate);
  const arabicNameLen = Array.from(record.arabicName || "").length;

  const reviewLabels = formatPassportReviewLabels(
    {
      nationalId: record.nationalId,
      birthDate: resolvedBirthDate,
      passportReview: record.passportReview,
    },
    passportRules
  );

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
                ملخص بيانات العميل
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

            {/* ROW 4: "الاسم بالإنجليزي" SINGLE COMPACT LINE + ENGLISH NAME RECTANGLE */}
            <div className="space-y-1">
              <div className="text-[12px] font-black text-black leading-none pr-0.5 flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
                <span>الاسم بالإنجليزي</span>
                {englishNameNoteText && (
                  <span className="text-[11px] font-black text-black truncate">
                    ({englishNameNoteText})
                  </span>
                )}
              </div>
              <div className="border-[2px] border-black rounded-md px-3 py-1.5 bg-white">
                {(() => {
                  const engText = (record.englishName || "").trim();
                  const isArabicText = /[\u0600-\u06FF]/.test(engText);
                  const engLen = engText.length;
                  const sizeClass =
                    engLen > 42
                      ? "text-[14px]"
                      : engLen > 34
                        ? "text-[16px]"
                        : engLen > 26
                          ? "text-[18px]"
                          : "text-[20px]";
                  return (
                    <div
                      dir={isArabicText ? "rtl" : "ltr"}
                      className={
                        isArabicText
                          ? `${sizeClass} font-black text-black leading-tight text-right whitespace-nowrap overflow-hidden text-ellipsis`
                          : `${sizeClass} font-black font-mono text-black uppercase tracking-[0.04em] leading-tight text-left whitespace-nowrap overflow-hidden text-ellipsis`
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

            {/* ROW 5: COMPACT PROFESSION ROW + 4-ITEM LEGAL & DOCUMENT REVIEW GRID (Replaced 32-char boxes) */}
            <div className="space-y-1.5">
              {/* Profession Single Line */}
              <div className="border-[2px] border-black rounded-md px-3 py-1.5 bg-white flex items-center justify-between gap-2 flex-nowrap">
                <div className="flex items-baseline gap-2 flex-nowrap flex-1 min-w-0">
                  <span className="text-[12px] font-black text-black shrink-0 whitespace-nowrap">
                    المهنة المطلوبة:
                  </span>
                  <div
                    className={`${
                      charCount > 30
                        ? "text-[15.5px]"
                        : charCount > 24
                          ? "text-[17.5px]"
                          : "text-[19.5px]"
                    } font-black text-black leading-tight whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0`}
                  >
                    {record.profession || "— غير مسجلة —"}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-black font-mono leading-none whitespace-nowrap shrink-0 ${
                    isOverLimit
                      ? "border-2 border-black bg-white text-black"
                      : "bg-black text-white"
                  }`}
                >
                  {charCount} / 32{isOverLimit ? " !" : ""}
                </span>
              </div>

              {/* 4-Item Employee Document & Legal Status Review Box */}
              <div className="border-[2px] border-black rounded-md p-2 bg-slate-50/70 space-y-1">
                <div className="flex items-center justify-between border-b border-black/30 pb-0.5">
                  <span className="text-[11px] font-black text-black leading-none">
                    مراجعة المستندات والموقف القانوني للعميل
                  </span>
                  <span className="text-[9.5px] font-extrabold text-black leading-none">
                    {reviewLabels.isComplete ? "✓ مكتملة ومراجعة" : "⚠ يرجى استكمال المراجعة"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="border-[1.5px] border-black rounded bg-white px-2 py-1 leading-tight">
                    <div className="text-[9px] font-extrabold text-slate-700">1. مستند الضمان المالي:</div>
                    <div className="text-[11.5px] font-black text-black truncate" title={reviewLabels.educationLabel}>
                      {reviewLabels.educationLabel}
                    </div>
                  </div>

                  <div className="border-[1.5px] border-black rounded bg-white px-2 py-1 leading-tight">
                    <div className="text-[9px] font-extrabold text-slate-700">2. صلاحية السفر:</div>
                    <div className="text-[11.5px] font-black text-black truncate" title={reviewLabels.travelValidityLabel}>
                      {reviewLabels.travelValidityLabel}
                    </div>
                  </div>

                  <div className="border-[1.5px] border-black rounded bg-white px-2 py-1 leading-tight">
                    <div className="text-[9px] font-extrabold text-slate-700">
                      3. مواليد الخارج (كود {passportRules.abroadGovCode}):
                    </div>
                    <div className="text-[11.5px] font-black text-black truncate" title={reviewLabels.abroadBirthLabel}>
                      {reviewLabels.abroadBirthLabel}
                    </div>
                  </div>

                  <div className="border-[1.5px] border-black rounded bg-white px-2 py-1 leading-tight">
                    <div className="text-[9px] font-extrabold text-slate-700">4. إثبات التجنيد:</div>
                    <div className="text-[11.5px] font-black text-black truncate" title={reviewLabels.militaryLabel}>
                      {reviewLabels.militaryLabel}
                    </div>
                  </div>
                </div>
              </div>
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
  dictionary = [],
  governmentFines = [],
  activeEmployee,
  onInvoiceUpdated,
  onDictionaryUpdated,
}: PassportDataSheetPrintProps) {
  const applicantCapacityOptions =
    settings?.applicantCapacities && settings.applicantCapacities.length > 0
      ? settings.applicantCapacities
      : DEFAULT_APPLICANT_CAPACITIES;
  const passportRules = useMemo(() => resolvePassportReviewRules(settings), [settings]);

  const todayYMD = useMemo(() => formatLocalYMD(new Date()), []);
  const yesterdayYMD = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return formatLocalYMD(d);
  }, []);

  // Filters
  const [dateMode, setDateMode] = useState<"all" | "today" | "yesterday" | "range">("today");
  const [fromDate, setFromDate] = useState<string>(todayYMD);
  const [toDate, setToDate] = useState<string>(todayYMD);
  const [hashFilter, setHashFilter] = useState<"all" | "single" | "double">("all");
  const [completionFilter, setCompletionFilter] = useState<
    "all" | "pending" | "missing_nid" | "needs_translation" | "completed"
  >("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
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

  // Inline National ID, Translation & Document Review Editor State
  const [showInlineCompletion, setShowInlineCompletion] = useState<boolean>(true);
  const [draftNationalId, setDraftNationalId] = useState<string>("");
  const [draftEnglishOption, setDraftEnglishOption] = useState<
    "previous" | "different_from_previous" | "client_authorization"
  >("previous");
  const [draftEnglish, setDraftEnglish] = useState<string>("");
  const [draftProfession, setDraftProfession] = useState<string>("");
  const [draftPassportReview, setDraftPassportReview] = useState<PassportCustomerReview>({});
  const [slotValues, setSlotValues] = useState<string[]>([]);
  const [lastEditSource, setLastEditSource] = useState<"slots" | "full">("slots");
  const [showOnScreenEnglishKeyboard, setShowOnScreenEnglishKeyboard] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("mazaya_show_onscreen_en_kbd_v1");
      return saved === "false" ? false : true;
    } catch {
      return true;
    }
  });
  const [activeEnglishTarget, setActiveEnglishTarget] = useState<
    { type: "slot"; index: number } | { type: "full" }
  >({ type: "slot", index: 0 });
  const [editModalKeyboardIdx, setEditModalKeyboardIdx] = useState<number | null>(null);
  const [savingCompletion, setSavingCompletion] = useState<boolean>(false);
  const [completionFeedback, setCompletionFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const nationalIdInputRef = useRef<HTMLInputElement | null>(null);
  const fullEnglishInputRef = useRef<HTMLInputElement | null>(null);
  const slotInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const preserveFeedbackRef = useRef<boolean>(false);
  const completionBoxRef = useRef<HTMLDivElement | null>(null);

  // Full Invoice Edit Modal State
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [editCustomers, setEditCustomers] = useState<CustomerInput[]>([]);
  const [editStatus, setEditStatus] = useState<InvoiceStatus>(InvoiceStatus.NEW);
  const [editArchiveDrawer, setEditArchiveDrawer] = useState<string>("");
  const [editDeferredAmount, setEditDeferredAmount] = useState<string>("");
  const [editDeferredNotes, setEditDeferredNotes] = useState<string>("");
  const [savingInvoiceEdit, setSavingInvoiceEdit] = useState<boolean>(false);
  const [invoiceEditError, setInvoiceEditError] = useState<string | null>(null);

  // Persistent Printed Sheets Log (prevents accidental double printing)
  const PRINTED_SHEETS_STORAGE_KEY = "mazaya_printed_passport_sheets_v1";
  interface PrintedSheetLogEntry {
    key: string;
    invoiceId: number;
    customerIndex: number;
    arabicName: string;
    englishName: string;
    nationalId: string;
    serviceNames: string;
    printCount: number;
    lastPrintedAt: string;
    lastPrintedTimestamp: number;
    printedBy: string;
  }

  const [printedLogMap, setPrintedLogMap] = useState<Record<string, PrintedSheetLogEntry>>(() => {
    try {
      const raw = localStorage.getItem(PRINTED_SHEETS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  });
  const [printStatusFilter, setPrintStatusFilter] = useState<"all" | "unprinted" | "printed">("all");
  const [showPrintedLogModal, setShowPrintedLogModal] = useState(false);
  const [printedLogSearch, setPrintedLogSearch] = useState("");
  const [confirmClearPrintedLog, setConfirmClearPrintedLog] = useState(false);
  const [duplicatePrintWarning, setDuplicatePrintWarning] = useState<{
    mode: "single" | "batch";
    recordsToPrint: PassportCustomerSheetRecord[];
    alreadyPrinted: { rec: PassportCustomerSheetRecord; entry: PrintedSheetLogEntry }[];
    unprintedRecords: PassportCustomerSheetRecord[];
  } | null>(null);

  const persistPrintedLog = (next: Record<string, PrintedSheetLogEntry>) => {
    setPrintedLogMap(next);
    try {
      localStorage.setItem(PRINTED_SHEETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const recordSheetsAsPrinted = (records: PassportCustomerSheetRecord[], stamp: string) => {
    const nowTs = Date.now();
    const next: Record<string, PrintedSheetLogEntry> = { ...printedLogMap };
    records.forEach((rec) => {
      const existing = next[rec.key];
      next[rec.key] = {
        key: rec.key,
        invoiceId: rec.invoiceId,
        customerIndex: rec.customerIndex,
        arabicName: rec.arabicName || "عميل بدون اسم",
        englishName: rec.englishName || "",
        nationalId: rec.nationalId || "",
        serviceNames: rec.serviceNamesClean.join(" + "),
        printCount: (existing?.printCount || 0) + 1,
        lastPrintedAt: stamp,
        lastPrintedTimestamp: nowTs,
        printedBy: activeEmployee?.name || activeEmployee?.username || "موظف",
      };
    });
    persistPrintedLog(next);
  };

  const handleUnmarkPrinted = (key: string) => {
    const next = { ...printedLogMap };
    delete next[key];
    persistPrintedLog(next);
  };

  const handleClearAllPrintedLog = () => {
    persistPrintedLog({});
    setConfirmClearPrintedLog(false);
  };

  const printedLogEntries = useMemo(() => {
    const q = printedLogSearch.trim().toLowerCase();
    return (Object.values(printedLogMap) as PrintedSheetLogEntry[])
      .sort((a, b) => (b.lastPrintedTimestamp || 0) - (a.lastPrintedTimestamp || 0))
      .filter((entry) => {
        if (!q) return true;
        return [
          entry.arabicName,
          entry.englishName,
          entry.nationalId,
          String(entry.invoiceId),
          entry.serviceNames,
          entry.printedBy,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q);
      });
  }, [printedLogMap, printedLogSearch]);

  const totalPrintedCount = useMemo(() => Object.keys(printedLogMap).length, [printedLogMap]);

  // Extract all passport customers across all invoices
  const allPassportCustomers = useMemo(
    () => extractPassportCustomerSheetRecords(invoices, services),
    [invoices, services]
  );

  // Global stats across all dates
  const globalStats = useMemo(() => {
    const pending = allPassportCustomers.filter((r) => !r.isCompleted);
    const completed = allPassportCustomers.filter((r) => r.isCompleted);
    return {
      totalAll: allPassportCustomers.length,
      totalPending: pending.length,
      pendingNationalId: pending.filter((r) => r.needsNationalId).length,
      pendingTranslation: pending.filter((r) => r.needsTranslation).length,
      totalCompleted: completed.length,
    };
  }, [allPassportCustomers]);

  // Apply date preset, completion filter, print status filter, hash filter (# / ##), and search query
  const filteredRecords = useMemo(() => {
    const startYMD =
      dateMode === "today"
        ? todayYMD
        : dateMode === "yesterday"
          ? yesterdayYMD
          : dateMode === "range"
            ? fromDate
            : "";
    const endYMD =
      dateMode === "today"
        ? todayYMD
        : dateMode === "yesterday"
          ? yesterdayYMD
          : dateMode === "range"
            ? toDate
            : "";
    const q = searchQuery.trim().toLowerCase();

    return allPassportCustomers.filter((rec) => {
      if (startYMD && rec.invoiceDate && rec.invoiceDate < startYMD) return false;
      if (endYMD && rec.invoiceDate && rec.invoiceDate > endYMD) return false;
      if (!rec.invoiceDate && (startYMD || endYMD)) return false;

      if (hashFilter === "single" && !rec.hasSingleHash) return false;
      if (hashFilter === "double" && !rec.hasDoubleHash) return false;

      if (completionFilter === "pending" && rec.isCompleted) return false;
      if (completionFilter === "missing_nid" && !rec.needsNationalId) return false;
      if (completionFilter === "needs_translation" && !rec.needsTranslation) return false;
      if (completionFilter === "completed" && !rec.isCompleted) return false;

      const isAlreadyPrinted = Boolean(printedLogMap[rec.key]);
      if (printStatusFilter === "unprinted" && isAlreadyPrinted) return false;
      if (printStatusFilter === "printed" && !isAlreadyPrinted) return false;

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
  }, [
    allPassportCustomers,
    dateMode,
    todayYMD,
    yesterdayYMD,
    fromDate,
    toDate,
    hashFilter,
    completionFilter,
    printStatusFilter,
    printedLogMap,
    searchQuery,
  ]);

  // Keep selection & active preview synchronized (default selection skips already-printed sheets to prevent duplicates)
  useEffect(() => {
    const defaultSelectList =
      printStatusFilter === "printed"
        ? filteredRecords
        : filteredRecords.filter((r) => !printedLogMap[r.key]);
    setSelectedKeys(new Set(defaultSelectList.map((r) => r.key)));
    setPreviewKey((prev) => {
      if (prev && filteredRecords.some((r) => r.key === prev)) return prev;
      return filteredRecords[0]?.key || null;
    });
  }, [filteredRecords, printStatusFilter]);

  const selectedRecords = useMemo(
    () => filteredRecords.filter((r) => selectedKeys.has(r.key)),
    [filteredRecords, selectedKeys]
  );

  const activePreviewRecord = useMemo(
    () => filteredRecords.find((r) => r.key === previewKey) || filteredRecords[0] || null,
    [filteredRecords, previewKey]
  );

  const activeTokens = useMemo(
    () => analyzeArabicNameForTranslation(activePreviewRecord?.arabicName || "", dictionary),
    [activePreviewRecord?.arabicName, dictionary]
  );

  // Sync inline completion editor drafts whenever active customer changes
  useEffect(() => {
    if (!activePreviewRecord) {
      setDraftNationalId("");
      setDraftEnglishOption("previous");
      setDraftEnglish("");
      setDraftProfession("");
      setDraftPassportReview({});
      setSlotValues([]);
      return;
    }

    setDraftNationalId(activePreviewRecord.nationalId || "");
    setDraftEnglishOption(activePreviewRecord.englishNameOption || "previous");
    setDraftProfession(activePreviewRecord.profession || "");
    setDraftPassportReview(
      syncPassportReviewForDemographics(
        {
          nationalId: activePreviewRecord.nationalId,
          birthDate: activePreviewRecord.birthDate,
          passportReview: activePreviewRecord.passportReview,
        },
        passportRules
      )
    );

    const tokens = analyzeArabicNameForTranslation(activePreviewRecord.arabicName, dictionary);
    const hasLatin =
      Boolean(activePreviewRecord.englishName) &&
      /[A-Za-z]/.test(activePreviewRecord.englishName) &&
      !/[\u0600-\u06FF]/.test(activePreviewRecord.englishName);

    if (hasLatin) {
      const upper = activePreviewRecord.englishName.toUpperCase();
      const splitSlots = splitEnglishAcrossTokens(upper, tokens.length);
      setDraftEnglish(upper);
      setSlotValues(splitSlots);
      setLastEditSource("full");
      const firstEmpty = splitSlots.findIndex((s) => !s.trim());
      setActiveEnglishTarget(
        tokens.length > 0 ? { type: "slot", index: firstEmpty >= 0 ? firstEmpty : 0 } : { type: "full" }
      );
    } else {
      setDraftEnglish("");
      setSlotValues(tokens.map(() => ""));
      setLastEditSource("slots");
      setActiveEnglishTarget(tokens.length > 0 ? { type: "slot", index: 0 } : { type: "full" });
    }

    if (preserveFeedbackRef.current) {
      preserveFeedbackRef.current = false;
    } else {
      setCompletionFeedback(null);
    }
  }, [
    activePreviewRecord?.key,
    activePreviewRecord?.nationalId,
    activePreviewRecord?.englishName,
    activePreviewRecord?.englishNameOption,
    activePreviewRecord?.profession,
  ]);

  useEffect(() => {
    if (!activePreviewRecord) return;
    setSlotValues((prev) => {
      if (prev.length === activeTokens.length) return prev;
      return splitEnglishAcrossTokens(draftEnglish, activeTokens.length);
    });
  }, [activeTokens.length]);

  const cleanDraftNationalId = useMemo(
    () => normalizeDigits(draftNationalId).replace(/\D/g, "").slice(0, 14),
    [draftNationalId]
  );

  const derivedBirthDate = useMemo(
    () =>
      cleanDraftNationalId.length === 14
        ? extractBirthDateSmart(cleanDraftNationalId)
        : activePreviewRecord?.birthDate || "",
    [cleanDraftNationalId, activePreviewRecord?.birthDate]
  );

  const derivedAge = useMemo(
    () => calculateAgeFromBirthDate(derivedBirthDate),
    [derivedBirthDate]
  );

  const hasArabicInDraft = /[\u0600-\u06FF]/.test(draftEnglish);

  // Plan which Arabic->English pairs to save as new words OR as alternate spellings (suggestions)
  const dictionarySyncPlan = useMemo(() => {
    const newWordsToSave: Array<{ arabic: string; english: string; tokenIndex: number }> = [];
    const alternateSpellingsToSave: Array<{
      arabic: string;
      english: string;
      existingPrimary: string;
      tokenIndex: number;
    }> = [];

    if (!activeTokens.length || hasArabicInDraft || !draftEnglish.trim()) {
      return { newWordsToSave, alternateSpellingsToSave };
    }

    const rawWords = draftEnglish.trim().split(/\s+/).filter(Boolean);
    const canMapFromFull = rawWords.length === activeTokens.length;
    const shouldMap = lastEditSource === "slots" || canMapFromFull;
    if (!shouldMap) return { newWordsToSave, alternateSpellingsToSave };

    const seenNorm = new Set<string>();

    activeTokens.forEach((token, idx) => {
      const rawSlot = (lastEditSource === "slots" ? slotValues[idx] : rawWords[idx]) || "";
      const cleanEn = rawSlot.replace(/\s+/g, " ").trim().toUpperCase();
      const lettersOnly = cleanEn.replace(/[^A-Z]/g, "");
      if (!cleanEn || /[\u0600-\u06FF]/.test(cleanEn) || lettersOnly.length < 2) return;

      const cleanAr = token.word.trim();
      const normAr = normalizeArabic(cleanAr);
      if (cleanAr.length < 2 || seenNorm.has(normAr)) return;
      seenNorm.add(normAr);

      if (!token.found) {
        newWordsToSave.push({ arabic: cleanAr, english: cleanEn, tokenIndex: idx });
      } else {
        const knownVariantsUpper = (token.variants && token.variants.length > 0
          ? token.variants
          : [token.english]
        ).map((v) => v.trim().toUpperCase());
        if (!knownVariantsUpper.includes(cleanEn)) {
          alternateSpellingsToSave.push({
            arabic: cleanAr,
            english: cleanEn,
            existingPrimary: token.english,
            tokenIndex: idx,
          });
        }
      }
    });

    return { newWordsToSave, alternateSpellingsToSave };
  }, [activeTokens, slotValues, draftEnglish, lastEditSource, hasArabicInDraft]);

  const handleSlotChange = (idx: number, value: string) => {
    const upper = value.toUpperCase();
    const nextSlots = activeTokens.map((_, i) => (i === idx ? upper : slotValues[i] || ""));
    setSlotValues(nextSlots);
    setLastEditSource("slots");
    setDraftEnglish(nextSlots.map((s) => s.trim()).filter(Boolean).join(" "));
    if (draftEnglishOption === "previous" && upper.trim()) {
      setDraftEnglishOption("different_from_previous");
    }
    if (completionFeedback) setCompletionFeedback(null);
  };

  const handleUseSuggestionForSlot = (idx: number, suggestedWord: string) => {
    const clean = suggestedWord.trim().toUpperCase();
    const nextSlots = activeTokens.map((_, i) => (i === idx ? clean : slotValues[i] || ""));
    setSlotValues(nextSlots);
    setLastEditSource("slots");
    setDraftEnglish(nextSlots.map((s) => s.trim()).filter(Boolean).join(" "));
    if (draftEnglishOption === "previous") {
      setDraftEnglishOption("different_from_previous");
    }
    if (completionFeedback) setCompletionFeedback(null);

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
    if (draftEnglishOption === "previous") {
      setDraftEnglishOption("different_from_previous");
    }
    if (completionFeedback) setCompletionFeedback(null);
  };

  const handleClearEnglishInputs = () => {
    setSlotValues(activeTokens.map(() => ""));
    setDraftEnglish("");
    setLastEditSource("slots");
    if (completionFeedback) setCompletionFeedback(null);
    setTimeout(() => slotInputRefs.current[0]?.focus(), 10);
  };

  const handleFullEnglishChange = (value: string) => {
    const upper = value.toUpperCase();
    setDraftEnglish(upper);
    setLastEditSource("full");
    setSlotValues(splitEnglishAcrossTokens(upper, activeTokens.length));
    if (draftEnglishOption === "previous" && upper.trim()) {
      setDraftEnglishOption("different_from_previous");
    }
    if (completionFeedback) setCompletionFeedback(null);
  };

  const toggleOnScreenEnglishKeyboard = () => {
    setShowOnScreenEnglishKeyboard((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("mazaya_show_onscreen_en_kbd_v1", String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleOnScreenInsertChar = (char: string) => {
    if (activeEnglishTarget.type === "slot" && activeEnglishTarget.index < activeTokens.length) {
      const idx = activeEnglishTarget.index;
      const current = slotValues[idx] || "";
      const inputEl = slotInputRefs.current[idx];
      if (inputEl && document.activeElement === inputEl) {
        const start = inputEl.selectionStart ?? current.length;
        const end = inputEl.selectionEnd ?? current.length;
        const nextVal = current.slice(0, start) + char + current.slice(end);
        handleSlotChange(idx, nextVal);
        const caret = start + char.length;
        window.requestAnimationFrame(() => {
          try {
            inputEl.setSelectionRange(caret, caret);
          } catch {
            // ignore
          }
        });
      } else {
        handleSlotChange(idx, current + char);
      }
    } else {
      const current = draftEnglish || "";
      const inputEl = fullEnglishInputRef.current;
      if (inputEl && document.activeElement === inputEl) {
        const start = inputEl.selectionStart ?? current.length;
        const end = inputEl.selectionEnd ?? current.length;
        const nextVal = current.slice(0, start) + char + current.slice(end);
        handleFullEnglishChange(nextVal);
        const caret = start + char.length;
        window.requestAnimationFrame(() => {
          try {
            inputEl.setSelectionRange(caret, caret);
          } catch {
            // ignore
          }
        });
      } else {
        handleFullEnglishChange(current + char);
      }
    }
  };

  const handleOnScreenBackspace = () => {
    if (activeEnglishTarget.type === "slot" && activeEnglishTarget.index < activeTokens.length) {
      const idx = activeEnglishTarget.index;
      const current = slotValues[idx] || "";
      if (!current) return;
      const inputEl = slotInputRefs.current[idx];
      if (inputEl && document.activeElement === inputEl) {
        const start = inputEl.selectionStart ?? current.length;
        const end = inputEl.selectionEnd ?? current.length;
        if (end > start) {
          const nextVal = current.slice(0, start) + current.slice(end);
          handleSlotChange(idx, nextVal);
          window.requestAnimationFrame(() => {
            try {
              inputEl.setSelectionRange(start, start);
            } catch {
              // ignore
            }
          });
        } else if (start > 0) {
          const nextVal = current.slice(0, start - 1) + current.slice(end);
          handleSlotChange(idx, nextVal);
          window.requestAnimationFrame(() => {
            try {
              inputEl.setSelectionRange(start - 1, start - 1);
            } catch {
              // ignore
            }
          });
        }
      } else {
        handleSlotChange(idx, current.slice(0, -1));
      }
    } else {
      const current = draftEnglish || "";
      if (!current) return;
      const inputEl = fullEnglishInputRef.current;
      if (inputEl && document.activeElement === inputEl) {
        const start = inputEl.selectionStart ?? current.length;
        const end = inputEl.selectionEnd ?? current.length;
        if (end > start) {
          const nextVal = current.slice(0, start) + current.slice(end);
          handleFullEnglishChange(nextVal);
          window.requestAnimationFrame(() => {
            try {
              inputEl.setSelectionRange(start, start);
            } catch {
              // ignore
            }
          });
        } else if (start > 0) {
          const nextVal = current.slice(0, start - 1) + current.slice(end);
          handleFullEnglishChange(nextVal);
          window.requestAnimationFrame(() => {
            try {
              inputEl.setSelectionRange(start - 1, start - 1);
            } catch {
              // ignore
            }
          });
        }
      } else {
        handleFullEnglishChange(current.slice(0, -1));
      }
    }
  };

  const handleOnScreenClearActive = () => {
    if (activeEnglishTarget.type === "slot" && activeEnglishTarget.index < activeTokens.length) {
      handleSlotChange(activeEnglishTarget.index, "");
    } else {
      handleFullEnglishChange("");
    }
  };

  const handleOnScreenNextSlot = () => {
    if (activeTokens.length === 0) return;
    if (activeEnglishTarget.type === "slot") {
      const nextIdx = (activeEnglishTarget.index + 1) % activeTokens.length;
      setActiveEnglishTarget({ type: "slot", index: nextIdx });
      slotInputRefs.current[nextIdx]?.focus();
    } else {
      setActiveEnglishTarget({ type: "slot", index: 0 });
      slotInputRefs.current[0]?.focus();
    }
  };

  const handleSaveInlineCompletion = async (advanceToNext: boolean) => {
    if (!activePreviewRecord || savingCompletion) return;

    const cleanNid = normalizeDigits(draftNationalId).replace(/\D/g, "").slice(0, 14);
    const cleanEnglish = draftEnglish.replace(/\s+/g, " ").trim().toUpperCase();
    const resolvedProfession = (draftProfession.trim() || activePreviewRecord.profession || "").trim();

    // STRICT VALIDATION: Block saving and alert if ANY required field or translation word is missing
    const missingItems: string[] = [];
    let firstFocusTarget: "nid" | "english" | number | null = null;

    const parsedNid = parseEgyptianNationalId(cleanNid, passportRules.abroadGovCode);
    if (cleanNid.length !== 14) {
      missingItems.push(
        cleanNid.length === 0
          ? "الرقم القومي (14 رقماً)"
          : `الرقم القومي غير مكتمل (${cleanNid.length}/14 رقم)`
      );
      if (firstFocusTarget === null) firstFocusTarget = "nid";
    } else if (!parsedNid.valid) {
      missingItems.push("الرقم القومي غير صحيح (تأكد من القرن وتاريخ الميلاد)");
      if (firstFocusTarget === null) firstFocusTarget = "nid";
    }

    if (cleanEnglish && /[\u0600-\u06FF]/.test(cleanEnglish)) {
      missingItems.push("الاسم الإنجليزي يحتوي على حروف عربية (يجب كتابته بالإنجليزية فقط)");
      if (firstFocusTarget === null) firstFocusTarget = "english";
    } else if (draftEnglishOption !== "previous") {
      if (!cleanEnglish) {
        missingItems.push("الترجمة الإنجليزية للاسم");
        if (firstFocusTarget === null) firstFocusTarget = activeTokens.length > 0 ? 0 : "english";
      } else if (activeTokens.length > 0) {
        const englishWords = cleanEnglish.split(/\s+/).filter(Boolean);
        const missingSlotIndices: number[] = [];
        activeTokens.forEach((_, idx) => {
          const slotWord = (slotValues[idx] || "").trim();
          if (!slotWord) {
            missingSlotIndices.push(idx);
          }
        });
        if (missingSlotIndices.length > 0 || englishWords.length < activeTokens.length) {
          const missingArabicWords =
            missingSlotIndices.length > 0
              ? missingSlotIndices.map((idx) => activeTokens[idx]?.word).filter(Boolean)
              : activeTokens.slice(englishWords.length).map((t) => t.word);
          missingItems.push(
            missingArabicWords.length > 0
              ? `ترجمة إنجليزية ناقصة لـ (${missingArabicWords.join("، ")})`
              : `الترجمة الإنجليزية غير مكتملة (${englishWords.length}/${activeTokens.length} كلمات)`
          );
          if (firstFocusTarget === null) {
            firstFocusTarget = missingSlotIndices[0] ?? englishWords.length;
          }
        }
      }
    }

    if (!resolvedProfession) {
      missingItems.push("المهنة المطلوبة");
    }

    const previewBirthDate =
      cleanNid.length === 14 ? extractBirthDateSmart(cleanNid) : activePreviewRecord.birthDate || "";
    const syncedReviewCheck = syncPassportReviewForDemographics(
      {
        nationalId: cleanNid,
        birthDate: previewBirthDate,
        passportReview: draftPassportReview,
      },
      passportRules
    );
    const reviewValidationErrors = validatePassportCustomerReview(
      {
        nationalId: cleanNid,
        birthDate: previewBirthDate,
        passportReview: syncedReviewCheck,
      },
      passportRules
    );
    if (reviewValidationErrors.length > 0) {
      missingItems.push(...reviewValidationErrors);
    }

    if (missingItems.length > 0) {
      playLanguageWarningSound(true);
      setCompletionFeedback({
        type: "error",
        text: `⚠️ يوجد بيان ناقص — لم يتم الحفظ! يرجى استكمال الآتي أولاً: ${missingItems.join(" • ")}`,
      });
      if (firstFocusTarget === "nid") {
        nationalIdInputRef.current?.focus();
      } else if (typeof firstFocusTarget === "number") {
        slotInputRefs.current[firstFocusTarget]?.focus();
      } else if (firstFocusTarget === "english") {
        fullEnglishInputRef.current?.focus();
      }
      return;
    }

    const parentInvoice = invoices.find((inv) => inv.invoiceId === activePreviewRecord.invoiceId);
    if (!parentInvoice) {
      setCompletionFeedback({
        type: "error",
        text: "تعذر العثور على الفاتورة الأصلية في قاعدة البيانات.",
      });
      return;
    }

    // Collect BOTH new Arabic words AND alternate English spellings for existing Arabic words!
    const itemsToPersistToDict = cleanEnglish
      ? [
          ...dictionarySyncPlan.newWordsToSave.map((w) => ({ arabic: w.arabic, english: w.english })),
          ...dictionarySyncPlan.alternateSpellingsToSave.map((w) => ({
            arabic: w.arabic,
            english: w.english,
          })),
        ]
      : [];

    const currentIdx = filteredRecords.findIndex((r) => r.key === activePreviewRecord.key);
    const nextRecord =
      currentIdx >= 0 && currentIdx + 1 < filteredRecords.length
        ? filteredRecords[currentIdx + 1]
        : currentIdx > 0
          ? filteredRecords[currentIdx - 1]
          : null;

    setSavingCompletion(true);
    setCompletionFeedback(null);

    try {
      const computedBirthDate = cleanNid.length === 14 ? extractBirthDateSmart(cleanNid) : "";

      const updatedCustomers = parentInvoice.customers.map((c, idx) => {
        if (idx !== activePreviewRecord.customerIndex) return c;
        let finalEnglishName = c.englishName || "";
        let translationCompleted = c.translationCompleted;

        if (draftEnglishOption === "previous") {
          finalEnglishName = cleanEnglish || "نفس الجواز السابق";
          translationCompleted = true;
        } else if (cleanEnglish) {
          finalEnglishName = cleanEnglish;
          translationCompleted = true;
        } else {
          finalEnglishName =
            draftEnglishOption === "client_authorization"
              ? "من واقع تفويض العميل"
              : "الترجمة مختلفة عن الجواز السابق";
          translationCompleted = false;
        }

        const syncedReview = syncPassportReviewForDemographics(
          {
            nationalId: cleanNid || c.nationalId || "",
            birthDate: computedBirthDate || c.birthDate || "",
            passportReview: draftPassportReview,
          },
          passportRules
        );

        return {
          ...c,
          nationalId: cleanNid || c.nationalId || "",
          birthDate: computedBirthDate || c.birthDate || "",
          profession: draftProfession.trim() || c.profession || "",
          englishNameOption: draftEnglishOption,
          englishName: finalEnglishName,
          translationCompleted,
          passportReview: syncedReview,
        };
      });

      const savedInvoice = await updateInvoiceOnServer(parentInvoice.invoiceId, {
        ...parentInvoice,
        customers: updatedCustomers,
      });

      onInvoiceUpdated?.(savedInvoice);

      let dictNote = "";
      if (itemsToPersistToDict.length > 0) {
        try {
          // mode="suggest" saves new words AND adds different spellings as alternate suggestions!
          const updatedDict = await saveDictionaryBatch(itemsToPersistToDict, "suggest");
          onDictionaryUpdated?.(updatedDict);
          const altCount = dictionarySyncPlan.alternateSpellingsToSave.length;
          const newCount = dictionarySyncPlan.newWordsToSave.length;
          const parts: string[] = [];
          if (newCount > 0) parts.push(`${newCount} اسم جديد`);
          if (altCount > 0) parts.push(`${altCount} مقترح إنجليزي بديل`);
          dictNote = ` • وتم حفظ (${parts.join(" + ")}) بالقاموس تلقائياً`;
        } catch (dictErr) {
          console.error("Failed to save dictionary variants:", dictErr);
        }
      }

      const savedParts: string[] = [];
      if (cleanNid.length === 14) savedParts.push(`الرقم القومي (${cleanNid})`);
      if (cleanEnglish) savedParts.push(`الترجمة (${cleanEnglish})`);
      if (savedParts.length === 0) savedParts.push("بيانات العميل");

      if (advanceToNext && nextRecord && nextRecord.key !== activePreviewRecord.key) {
        preserveFeedbackRef.current = true;
        setPreviewKey(nextRecord.key);
        setCompletionFeedback({
          type: "success",
          text: `تم حفظ ${savedParts.join(" و")} للعميل (${activePreviewRecord.arabicName})${dictNote}. وتم الانتقال للعميل التالي.`,
        });
      } else {
        setCompletionFeedback({
          type: "success",
          text: `تم حفظ ${savedParts.join(" و")} للعميل (${activePreviewRecord.arabicName})${dictNote}.`,
        });
      }
    } catch (err: any) {
      console.error("Failed to save passport completion:", err);
      setCompletionFeedback({
        type: "error",
        text: err?.message || "حدث خطأ أثناء حفظ البيانات على الخادم.",
      });
    } finally {
      setSavingCompletion(false);
    }
  };

  // FULL INVOICE EDIT MODAL LOGIC
  const handleOpenFullInvoiceEdit = (invoiceId: number) => {
    const targetInv = invoices.find((inv) => inv.invoiceId === invoiceId);
    if (!targetInv) return;
    if (activeEmployee && !activeEmployee.permissions.canEditInvoices) {
      setCompletionFeedback({
        type: "error",
        text: "عذراً، ليست لديك صلاحية تعديل مدخلات الفواتير.",
      });
      return;
    }
    setEditingInvoice(targetInv);
    setEditCustomers(JSON.parse(JSON.stringify(targetInv.customers || [])));
    setEditStatus(targetInv.status || InvoiceStatus.NEW);
    setEditArchiveDrawer(targetInv.archiveDrawer || "");
    const defSummary = getInvoiceDeferredSummary(targetInv);
    setEditDeferredAmount(defSummary.originalDeferred > 0 ? String(defSummary.originalDeferred) : "");
    setEditDeferredNotes(targetInv.deferredNotes || "");
    setInvoiceEditError(null);
  };

  const handleEditCustomerField = (cIdx: number, field: keyof CustomerInput, value: any) => {
    setEditCustomers((prev) => {
      const updated = [...prev];
      const nextCust: CustomerInput = { ...updated[cIdx], [field]: value };
      if (field === "nationalId") {
        const digits = normalizeDigits(String(value || "")).replace(/\D/g, "").slice(0, 14);
        nextCust.nationalId = digits;
        if (digits.length === 14) {
          const autoBd = extractBirthDateSmart(digits);
          if (autoBd) nextCust.birthDate = autoBd;
          nextCust.passportReview = syncPassportReviewForDemographics(nextCust, passportRules);
          const evalRes = evaluatePassportRequirements(nextCust, passportRules);
          const autoProf = getAutoProfessionForAge(evalRes.demographics.age, passportRules);
          if (autoProf) {
            nextCust.profession = autoProf;
          }
        }
      }
      updated[cIdx] = nextCust;
      return updated;
    });
  };

  const handleSaveFullInvoiceEdit = async () => {
    if (!editingInvoice || savingInvoiceEdit) return;
    setSavingInvoiceEdit(true);
    setInvoiceEditError(null);

    try {
      let totalGov = 0;
      let totalOffice = 0;
      let totalAmount = 0;

      const customHolidays = settings?.customHolidays || [];
      const includeSaturday = settings?.includeSaturdayAsWeekend !== false;

      const clonedCustomers: CustomerInput[] = JSON.parse(JSON.stringify(editCustomers));

      // Validate that all required fields & translations are complete before saving full invoice edits
      const missingEditIssues: string[] = [];
      clonedCustomers.forEach((cust, cIdx) => {
        const custLabel = cust.arabicName?.trim() || `العميل #${cIdx + 1}`;
        const hasPassportSrv = (cust.services || []).some((s) => {
          const matched = services.find((srv) => srv.id === s.serviceId || srv.name === s.serviceId);
          return (matched?.name || s.serviceId || "").trim().startsWith("#");
        });
        if (!cust.arabicName?.trim()) {
          missingEditIssues.push(`${custLabel}: الاسم بالعربي`);
        }
        if (hasPassportSrv) {
          const cleanNid = normalizeDigits(cust.nationalId || "").replace(/\D/g, "");
          const parsedNid = parseEgyptianNationalId(cleanNid, passportRules.abroadGovCode);
          if (cleanNid.length !== 14 || !parsedNid.valid) {
            missingEditIssues.push(`${custLabel}: الرقم القومي (14 رقماً صحيحاً)`);
          }
          if (!cust.profession?.trim()) {
            missingEditIssues.push(`${custLabel}: المهنة`);
          }
          const engOpt = cust.englishNameOption || "different_from_previous";
          const engVal = (cust.englishName || "").trim();
          const isPlaceholderEng =
            !engVal ||
            engVal === "الترجمة مختلفة عن الجواز السابق" ||
            engVal === "من واقع تفويض العميل" ||
            /[\u0600-\u06FF]/.test(engVal);
          if (engOpt !== "previous" && isPlaceholderEng) {
            missingEditIssues.push(`${custLabel}: الترجمة الإنجليزية للاسم`);
          }
          const revErrs = validatePassportCustomerReview(cust, passportRules);
          if (revErrs.length > 0) {
            missingEditIssues.push(`${custLabel}: ${revErrs[0]}`);
          }
        }
      });

      if (missingEditIssues.length > 0) {
        playLanguageWarningSound(true);
        setInvoiceEditError(
          `⚠️ يوجد بيان ناقص — لم يتم الحفظ! يرجى استكمال: ${missingEditIssues.join(" • ")}`
        );
        setSavingInvoiceEdit(false);
        return;
      }

      clonedCustomers.forEach((cust) => {
        cust.services.forEach((s) => {
          const matched = services.find((srv) => srv.id === s.serviceId || srv.name === s.serviceId);
          const resolvedName = matched?.name || s.serviceId || "";
          if (resolvedName.trim().startsWith("#")) {
            s.quantity = 1;
          }
          if (matched) {
            const fine = s.fineAmount || 0;
            totalGov += (matched.govPrice + fine) * s.quantity;
            totalOffice += matched.officeFee * s.quantity;
            totalAmount += (matched.govPrice + fine + matched.officeFee) * s.quantity;
            s.price = (matched.govPrice + fine + matched.officeFee) * s.quantity;
          }
        });

        cust.services = recalculateCustomerServicesDeliveryDates(
          cust.services,
          editingInvoice.date || new Date(),
          services,
          customHolidays,
          includeSaturday
        );
      });

      const oldDef = getInvoiceDeferredSummary(editingInvoice);
      const parsedDeferred = Math.max(0, Math.round((Number(editDeferredAmount) || 0) * 100) / 100);
      if (parsedDeferred > totalAmount) {
        setInvoiceEditError(`المبلغ الآجل لا يمكن أن يتجاوز إجمالي الفاتورة (${totalAmount} ج.م).`);
        setSavingInvoiceEdit(false);
        return;
      }
      const nextDeferredPaid = Math.min(parsedDeferred, oldDef.paidDeferred);
      const nextDeferredRemaining = Math.max(
        0,
        Math.round((parsedDeferred - nextDeferredPaid) * 100) / 100
      );

      if (editStatus === InvoiceStatus.DELIVERED && nextDeferredRemaining > 0.009) {
        playDeferredDeliveryBlockedSound(true);
        setInvoiceEditError(
          `تنبيه هام: لا يمكن تحويل الفاتورة إلى (تم التسليم للعميل) قبل سداد وتقفيل المبلغ الآجل المتبقي (${nextDeferredRemaining.toFixed(2)} ج.م) بالكامل.`
        );
        setSavingInvoiceEdit(false);
        return;
      }

      const updatedInvoice: Invoice = {
        ...editingInvoice,
        customers: clonedCustomers,
        totalGov,
        totalOffice,
        totalAmount,
        status: editStatus,
        archiveDrawer: editArchiveDrawer.trim() || undefined,
        deferredAmount: parsedDeferred,
        deferredPaidAmount: nextDeferredPaid,
        deferredRemaining: nextDeferredRemaining,
        deferredNotes: editDeferredNotes.trim(),
        deferredRecordedBy:
          parsedDeferred > 0
            ? editingInvoice.deferredRecordedBy || activeEmployee?.name || editingInvoice.employeeName
            : editingInvoice.deferredRecordedBy,
        employeeName: activeEmployee?.name || editingInvoice.employeeName,
      };

      const saved = await updateInvoiceOnServer(editingInvoice.invoiceId, updatedInvoice);
      onInvoiceUpdated?.(saved);
      setEditingInvoice(null);
      setCompletionFeedback({
        type: "success",
        text: `تم حفظ جميع تعديلات الفاتورة #${saved.invoiceId} بنجاح.`,
      });
    } catch (err: any) {
      console.error("Failed to save full invoice edits:", err);
      setInvoiceEditError(err?.message || "حدث خطأ أثناء حفظ تعديلات الفاتورة.");
    } finally {
      setSavingInvoiceEdit(false);
    }
  };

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

  const isRecordIncompleteForPrint = (r: PassportCustomerSheetRecord) => !r.isCompleted;

  const getPendingReasonLabel = (r: PassportCustomerSheetRecord) => {
    const missingNid = r.needsNationalId;
    const missingEng = r.needsTranslation;
    const engLabel =
      r.englishNameOption === "client_authorization"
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
  const triggerPrintRecords = (
    recordsToPrint: PassportCustomerSheetRecord[],
    mode: "single" | "batch" = "batch",
    forceReprint = false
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

    // Prevent accidental double printing: warn clearly if any requested customer was already printed
    if (!forceReprint) {
      const alreadyPrinted = recordsToPrint
        .map((rec) => {
          const entry = printedLogMap[rec.key];
          return entry ? { rec, entry } : null;
        })
        .filter((x): x is { rec: PassportCustomerSheetRecord; entry: PrintedSheetLogEntry } => Boolean(x));

      if (alreadyPrinted.length > 0) {
        const unprintedRecords = recordsToPrint.filter((r) => !printedLogMap[r.key]);
        setDuplicatePrintWarning({
          mode,
          recordsToPrint,
          alreadyPrinted,
          unprintedRecords,
        });
        return;
      }
    }

    const nowStamp = formatArabicPrintDateTime(new Date());
    setPrintTimestamp(nowStamp);
    setPrintTargets(recordsToPrint);
    recordSheetsAsPrinted(recordsToPrint, `${nowStamp.dateText} · ${nowStamp.timeText}`);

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
      setTimeout(() => {
        const el = document.getElementById("passport-a5-print-style");
        if (el) el.remove();
      }, 2500);
    }, 180);
  };

  const officeName = settings?.headerText?.trim() || "مكتب مزايا للجوازات";
  const over32Count = filteredRecords.filter((r) => Array.from(r.profession).length > 32).length;
  const pendingTranslationInSelectedCount = selectedRecords.filter(isRecordIncompleteForPrint).length;

  // Live preview record reflects unsaved draft edits immediately for visual confirmation
  const livePreviewRecord: PassportCustomerSheetRecord | null = useMemo(() => {
    if (!activePreviewRecord) return null;
    const cleanNid = cleanDraftNationalId;
    const cleanEng = draftEnglish.trim().toUpperCase();
    return {
      ...activePreviewRecord,
      nationalId: cleanNid || activePreviewRecord.nationalId,
      birthDate: derivedBirthDate || activePreviewRecord.birthDate,
      profession: draftProfession || activePreviewRecord.profession,
      passportReview: draftPassportReview,
      englishNameOption: draftEnglishOption,
      englishName:
        cleanEng ||
        (draftEnglishOption === "previous"
          ? "نفس الجواز السابق"
          : draftEnglishOption === "client_authorization"
            ? "من واقع تفويض العميل"
            : "الترجمة مختلفة عن الجواز السابق"),
    };
  }, [
    activePreviewRecord,
    cleanDraftNationalId,
    derivedBirthDate,
    draftProfession,
    draftPassportReview,
    draftEnglishOption,
    draftEnglish,
  ]);

  const focusIncompleteRecord = (rec: PassportCustomerSheetRecord) => {
    setDateMode("all");
    setCompletionFilter("all");
    setPreviewKey(rec.key);
    setShowInlineCompletion(true);
    setTimeout(() => {
      completionBoxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (rec.needsNationalId) {
        nationalIdInputRef.current?.focus();
      } else {
        slotInputRefs.current[0]?.focus() || fullEnglishInputRef.current?.focus();
      }
    }, 80);
  };

  return (
    <div dir="rtl" className="space-y-4 font-cairo">
      {/* Header Banner */}
      <div className="bg-slate-900 text-white rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <span>بيانات واستكمال وترجمة الجوازات + طباعة A5 (هامش تدبيس 2 سم)</span>
          </h2>
          <p className="text-xs text-slate-300 mt-0.5">
            قسم موحد لاستكمال الرقم القومي (14 رقم)، كتابة وتعديل الترجمة الإنجليزية مع مقترحات القاموس، تعديل كافة بيانات الفاتورة، وطباعة أوراق A5 بالعرض.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setPrintedLogSearch("");
              setConfirmClearPrintedLog(false);
              setShowPrintedLogModal(true);
            }}
            className="px-4 py-2.5 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-100 rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 transition-all cursor-pointer"
            title="عرض سجل جميع الكشوف المطبوعة لمنع تكرار الطباعة"
          >
            <History className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>الكشوف المطبوعة</span>
            <span className="px-2 py-0.5 rounded-lg bg-emerald-400 text-slate-950 font-mono text-[11px] font-black">
              {totalPrintedCount}
            </span>
          </button>

          <button
            type="button"
            disabled={selectedRecords.length === 0}
            onClick={() => triggerPrintRecords(selectedRecords, "batch")}
            className={`px-5 py-2.5 disabled:bg-slate-700 disabled:text-slate-400 rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:cursor-not-allowed ${
              pendingTranslationInSelectedCount > 0
                ? "bg-rose-500 hover:bg-rose-400 text-white"
                : "bg-amber-400 hover:bg-amber-300 text-slate-950"
            }`}
          >
            {pendingTranslationInSelectedCount > 0 ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <Printer className="w-4 h-4 shrink-0" />
            )}
            <span>
              طباعة المحدد ({selectedRecords.length} صفحة A5)
              {pendingTranslationInSelectedCount > 0
                ? ` · ${pendingTranslationInSelectedCount} ناقص بيانات`
                : ""}
            </span>
          </button>
        </div>
      </div>

      {/* Quick Global Completion Status Cards (replaces old separate Translations tab!) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => {
            setDateMode("all");
            setCompletionFilter("pending");
          }}
          className={`text-right p-3 rounded-2xl border transition-all cursor-pointer ${
            completionFilter === "pending"
              ? "bg-rose-50 border-rose-500 ring-2 ring-rose-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>بانتظار الاستكمال (الكل)</span>
            <Clock className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl font-black font-mono text-rose-600 mt-0.5">
            {globalStats.totalPending}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setDateMode("all");
            setCompletionFilter("missing_nid");
          }}
          className={`text-right p-3 rounded-2xl border transition-all cursor-pointer ${
            completionFilter === "missing_nid"
              ? "bg-orange-50 border-orange-500 ring-2 ring-orange-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>ناقص الرقم القومي (14 رقم)</span>
            <CreditCard className="w-4 h-4 text-orange-500" />
          </div>
          <div className="text-xl font-black font-mono text-orange-700 mt-0.5">
            {globalStats.pendingNationalId}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setDateMode("all");
            setCompletionFilter("needs_translation");
          }}
          className={`text-right p-3 rounded-2xl border transition-all cursor-pointer ${
            completionFilter === "needs_translation"
              ? "bg-amber-50 border-amber-500 ring-2 ring-amber-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>ناقص ترجمة إنجليزية</span>
            <Languages className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-black font-mono text-amber-700 mt-0.5">
            {globalStats.pendingTranslation}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setCompletionFilter("completed");
          }}
          className={`text-right p-3 rounded-2xl border transition-all cursor-pointer ${
            completionFilter === "completed"
              ? "bg-emerald-50 border-emerald-500 ring-2 ring-emerald-100"
              : "bg-white border-slate-200 hover:border-slate-300"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>مكتمل وجاهز للطباعة</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl font-black font-mono text-emerald-700 mt-0.5">
            {globalStats.totalCompleted}
          </div>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Date Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-black text-slate-700 flex items-center gap-1">
              <Calendar className="w-4 h-4 text-slate-600" />
              <span>الفترة:</span>
            </span>
            <button
              type="button"
              onClick={() => setDateMode("all")}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                dateMode === "all"
                  ? "bg-slate-950 text-white border-slate-950 shadow-xs"
                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
              }`}
            >
              كل التواريخ
            </button>
            <button
              type="button"
              onClick={() => {
                setDateMode("today");
                setFromDate(todayYMD);
                setToDate(todayYMD);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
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
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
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
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                dateMode === "range"
                  ? "bg-slate-950 text-white border-slate-950 shadow-xs"
                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
              }`}
            >
              فترة مخصصة
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Completion Filter */}
            <select
              value={completionFilter}
              onChange={(e) => setCompletionFilter(e.target.value as any)}
              className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-black text-slate-800 cursor-pointer"
            >
              <option value="all">كل حالات الاستكمال</option>
              <option value="pending">بانتظار الاستكمال فقط</option>
              <option value="missing_nid">ناقص الرقم القومي</option>
              <option value="needs_translation">ناقص الترجمة الإنجليزية</option>
              <option value="completed">جاهز للطباعة (مكتمل)</option>
            </select>

            {/* Print Status Filter */}
            <select
              value={printStatusFilter}
              onChange={(e) => setPrintStatusFilter(e.target.value as "all" | "unprinted" | "printed")}
              className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-black text-slate-800 cursor-pointer"
            >
              <option value="all">الكل (مطبوع وغير مطبوع)</option>
              <option value="unprinted">غير مطبوع فقط</option>
              <option value="printed">تمت طباعته فقط</option>
            </select>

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
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-colors cursor-pointer ${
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
                className="bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-slate-900"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-bold text-slate-700">إلى تاريخ:</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs font-mono font-bold text-slate-900"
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
            <div className="text-xs font-black text-slate-700 bg-white border border-slate-300 rounded-xl px-3 py-1.5">
              المعروض: <span className="font-mono text-slate-950">{filteredRecords.length}</span> ·
              المحدد للطباعة:{" "}
              <span className="font-mono text-emerald-700">{selectedRecords.length}</span>
            </div>
          </div>
        </div>

        {over32Count > 0 && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              تنبيه: يوجد ({over32Count}) عميل تتجاوز مهنتهم 32 حرفاً — يمكنك تعديل المهنة من زر «تعديل كل بيانات الفاتورة».
            </span>
          </div>
        )}
      </div>

      {/* Main Workspace: Customers List (4 cols) + Inline Completion/Translation + Live A5 Preview (8 cols) */}
      {filteredRecords.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-slate-300 rounded-2xl py-16 px-6 text-center space-y-3">
          <FileText className="w-10 h-10 text-slate-400 mx-auto" />
          <p className="text-sm font-black text-slate-800">
            لا توجد معاملات جوازات (# أو ##) مطابقة للفلاتر المحددة حالياً
          </p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setDateMode("all");
                setCompletionFilter("all");
                setPrintStatusFilter("all");
                setHashFilter("all");
                setSearchQuery("");
              }}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
            >
              عرض كل معاملات الجوازات ({allPassportCustomers.length})
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Customer Queue List (4 cols) */}
          <div className="xl:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-slate-700" />
                <span className="text-xs font-black text-slate-900">
                  قائمة العملاء ({filteredRecords.length})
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
                  إلغاء
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200 max-h-[820px] overflow-y-auto">
              {filteredRecords.map((rec, idx) => {
                const isSelected = selectedKeys.has(rec.key);
                const isPreviewed = activePreviewRecord?.key === rec.key;
                const profLen = Array.from(rec.profession).length;
                const overLimit = profLen > 32;

                return (
                  <div
                    key={rec.key}
                    onClick={() => setPreviewKey(rec.key)}
                    className={`p-3 transition-colors cursor-pointer ${
                      isPreviewed
                        ? "bg-indigo-50/80 border-r-4 border-r-slate-950"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectOne(rec.key);
                          }}
                          className="mt-0.5 text-slate-900 cursor-pointer shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-slate-950" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </button>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10.5px] font-mono font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                              #{rec.invoiceId}
                            </span>
                            <span className="text-xs font-black text-slate-950">
                              {idx + 1}. {rec.arabicName || "عميل بدون اسم"}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            {rec.isCompleted ? (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black">
                                <Check className="w-3 h-3" />
                                مكتمل
                              </span>
                            ) : (
                              <>
                                {rec.needsNationalId && (
                                  <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-950 border border-orange-300 text-[10px] font-black">
                                    ناقص القومي
                                  </span>
                                )}
                                {rec.needsTranslation && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-black">
                                    ناقص ترجمة
                                  </span>
                                )}
                              </>
                            )}
                            {printedLogMap[rec.key] && (
                              <span
                                title={`طُبع آخر مرة: ${printedLogMap[rec.key].lastPrintedAt} (${printedLogMap[rec.key].printCount} مرة)`}
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-300 text-[10px] font-black"
                              >
                                <Printer className="w-2.5 h-2.5" />
                                <span>
                                  تمت الطباعة
                                  {printedLogMap[rec.key].printCount > 1
                                    ? ` ×${printedLogMap[rec.key].printCount}`
                                    : " ✓"}
                                </span>
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-slate-500">
                              {rec.invoiceDate}
                            </span>
                          </div>

                          {rec.englishName && (
                            <div
                              dir={/[\u0600-\u06FF]/.test(rec.englishName) ? "rtl" : "ltr"}
                              className={`text-[11px] font-bold truncate ${
                                /[\u0600-\u06FF]/.test(rec.englishName)
                                  ? "font-cairo text-amber-800"
                                  : "font-mono text-slate-700 uppercase"
                              }`}
                            >
                              {rec.englishName}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
                            <span className="text-indigo-900 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                              {rec.serviceNamesClean.join(" + ")}
                            </span>
                            <span
                              className={`font-mono px-1.5 py-0.5 rounded border ${
                                overLimit
                                  ? "bg-rose-100 text-rose-900 border-rose-300"
                                  : "bg-slate-100 text-slate-700 border-slate-200"
                              }`}
                            >
                              {profLen}/32
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerPrintRecords([rec], "single");
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black flex items-center gap-1 cursor-pointer ${
                            isRecordIncompleteForPrint(rec)
                              ? "bg-rose-600 hover:bg-rose-700 text-white"
                              : "bg-slate-900 hover:bg-slate-800 text-white"
                          }`}
                        >
                          <Printer className="w-3 h-3" />
                          <span>A5</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenFullInvoiceEdit(rec.invoiceId);
                          }}
                          className="px-2 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                          title="تعديل جميع بيانات الفاتورة"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>تعديل</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right/Main Workspace (8 cols): Inline Completion & Translation + Full Edit Button + Live A5 Preview */}
          <div className="xl:col-span-8 space-y-4">
            {activePreviewRecord && (
              <>
                {/* Top Customer Action Bar */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-slate-950 text-white text-xs font-mono font-black">
                        فاتورة #{activePreviewRecord.invoiceId}
                      </span>
                      <h3 className="text-base font-black text-slate-950">
                        {activePreviewRecord.arabicName}
                      </h3>
                      {activePreviewRecord.isCompleted ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-black">
                          ✓ مكتمل وجاهز للطباعة
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 text-[11px] font-black">
                          {getPendingReasonLabel(activePreviewRecord)}
                        </span>
                      )}
                      {printedLogMap[activePreviewRecord.key] && (
                        <span
                          title={`آخر طباعة: ${printedLogMap[activePreviewRecord.key].lastPrintedAt}`}
                          className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 text-[11px] font-black inline-flex items-center gap-1"
                        >
                          <Printer className="w-3 h-3" />
                          <span>
                            تمت الطباعة ({printedLogMap[activePreviewRecord.key].printCount})
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-bold text-slate-500 flex flex-wrap items-center gap-2">
                      <span>الخدمة: {activePreviewRecord.serviceNamesClean.join(" + ")}</span>
                      {activePreviewRecord.profession && (
                        <span>• المهنة: {activePreviewRecord.profession}</span>
                      )}
                      {activePreviewRecord.phone && (
                        <span dir="ltr" className="font-mono">
                          • {activePreviewRecord.phone}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenFullInvoiceEdit(activePreviewRecord.invoiceId)}
                      className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
                    >
                      <Edit3 className="w-4 h-4" />
                      <span>تعديل كل بيانات الفاتورة</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => triggerPrintRecords([activePreviewRecord], "single")}
                      className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isRecordIncompleteForPrint(activePreviewRecord)
                          ? "bg-rose-600 hover:bg-rose-700 text-white"
                          : "bg-slate-950 hover:bg-slate-800 text-white"
                      }`}
                    >
                      {isRecordIncompleteForPrint(activePreviewRecord) ? (
                        <AlertTriangle className="w-4 h-4" />
                      ) : (
                        <Printer className="w-4 h-4" />
                      )}
                      <span>
                        {isRecordIncompleteForPrint(activePreviewRecord)
                          ? "استكمل البيانات للطباعة"
                          : "طباعة ورقة A5"}
                      </span>
                    </button>
                  </div>
                </div>

                {/* INLINE PASSPORT COMPLETION & ENGLISH TRANSLATION PANEL (Merged from PendingTranslationsPanel!) */}
                <div
                  ref={completionBoxRef}
                  className="bg-white border-2 border-indigo-200 rounded-2xl overflow-hidden shadow-2xs"
                >
                  <button
                    type="button"
                    onClick={() => setShowInlineCompletion((v) => !v)}
                    className="w-full px-4 py-3 bg-indigo-50/80 border-b border-indigo-100 flex items-center justify-between gap-2 text-right cursor-pointer hover:bg-indigo-50 transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      <Languages className="w-4 h-4 text-indigo-700" />
                      <span className="text-xs sm:text-sm font-black text-indigo-950">
                        استكمال الرقم القومي وكتابة / تعديل الترجمة الإنجليزية ومقترحات القاموس
                      </span>
                    </div>
                    <span className="text-xs font-bold text-indigo-700 flex items-center gap-1">
                      <span>{showInlineCompletion ? "طي القسم" : "فتح للاستكمال والترجمة"}</span>
                      {showInlineCompletion ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </span>
                  </button>

                  {showInlineCompletion && (
                    <div className="p-4 space-y-4">
                      {completionFeedback && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs font-bold border flex items-center justify-between gap-2 ${
                            completionFeedback.type === "success"
                              ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                              : "bg-rose-50 border-rose-300 text-rose-900"
                          }`}
                        >
                          <span>{completionFeedback.text}</span>
                          <button
                            type="button"
                            onClick={() => setCompletionFeedback(null)}
                            className="p-0.5 hover:bg-black/5 rounded cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      {/* STEP 1: National ID (14 digits) + Auto Birth Date & Age */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                            <CreditCard className="w-4 h-4 text-indigo-600" />
                            <span>1. الرقم القومي للعميل (14 رقماً):</span>
                          </label>
                          <div className="flex items-center gap-2 text-[11px] font-bold">
                            <span
                              className={`font-mono px-2 py-0.5 rounded-md border ${
                                cleanDraftNationalId.length === 14
                                  ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                  : "bg-orange-100 text-orange-900 border-orange-300"
                              }`}
                            >
                              {cleanDraftNationalId.length} / 14 رقم
                            </span>
                            {derivedBirthDate && (
                              <span className="bg-white border border-slate-200 px-2 py-0.5 rounded-md text-slate-700">
                                الميلاد:{" "}
                                <strong dir="ltr" className="font-mono text-slate-950">
                                  {normalizeToYMD(derivedBirthDate)}
                                </strong>
                                {derivedAge !== null ? ` (${derivedAge} سنة)` : ""}
                              </span>
                            )}
                          </div>
                        </div>

                        <input
                          ref={nationalIdInputRef}
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          maxLength={14}
                          value={draftNationalId}
                          onChange={(e) => {
                            const digits = normalizeDigits(e.target.value)
                              .replace(/\D/g, "")
                              .slice(0, 14);
                            setDraftNationalId(digits);
                            if (digits.length === 14) {
                              const nextBd = extractBirthDateSmart(digits);
                              const synced = syncPassportReviewForDemographics(
                                {
                                  nationalId: digits,
                                  birthDate: nextBd,
                                  passportReview: draftPassportReview,
                                },
                                passportRules
                              );
                              setDraftPassportReview(synced);
                              const evalRes = evaluatePassportRequirements(
                                {
                                  nationalId: digits,
                                  birthDate: nextBd,
                                  passportReview: synced,
                                },
                                passportRules
                              );
                              const autoProf = getAutoProfessionForAge(
                                evalRes.demographics.age,
                                passportRules
                              );
                              if (autoProf) {
                                setDraftProfession(autoProf);
                              }
                            }
                            if (completionFeedback) setCompletionFeedback(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              if (slotInputRefs.current[0]) {
                                slotInputRefs.current[0]?.focus();
                              } else {
                                void handleSaveInlineCompletion(true);
                              }
                            }
                          }}
                          placeholder="اكتب الـ 14 رقماً للرقم القومي هنا..."
                          className="w-full bg-white border-2 border-slate-300 focus:border-indigo-600 rounded-xl px-3.5 py-2.5 text-sm font-mono font-black tracking-widest text-slate-950 outline-hidden"
                        />
                      </div>

                      {/* STEP 2: English Translation Option + Word-by-Word Suggestions + Auto-Save Variants */}
                      <div className="bg-indigo-50/40 border border-indigo-200 rounded-xl p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                            <BookOpen className="w-4 h-4 text-indigo-600" />
                            <span>2. الترجمة الإنجليزية للاسم ومقترحات القاموس:</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={toggleOnScreenEnglishKeyboard}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-black flex items-center gap-1 border cursor-pointer transition-colors ${
                                showOnScreenEnglishKeyboard
                                  ? "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600"
                                  : "bg-white hover:bg-indigo-50 text-indigo-900 border-indigo-300"
                              }`}
                              title="إظهار أو إخفاء لوحة الحروف الإنجليزية على الشاشة بدون تغيير لغة الكيبورد"
                            >
                              <Keyboard className="w-3.5 h-3.5" />
                              <span>{showOnScreenEnglishKeyboard ? "إخفاء لوحة الحروف A-Z" : "لوحة الحروف A-Z"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleApplyAllSuggestions}
                              className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-black flex items-center gap-1 cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>تطبيق كل المقترحات</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleClearEnglishInputs}
                              className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Eraser className="w-3.5 h-3.5" />
                              <span>مسح</span>
                            </button>
                          </div>
                        </div>

                        {/* English Option Selector */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: "previous", label: "نفس الجواز السابق" },
                              { id: "different_from_previous", label: "الترجمة مختلفة عن الجواز السابق" },
                              { id: "client_authorization", label: "من واقع تفويض العميل" },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setDraftEnglishOption(opt.id)}
                              className={`px-2.5 py-2 rounded-xl text-[11px] font-extrabold border transition-all cursor-pointer text-center ${
                                draftEnglishOption === opt.id
                                  ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {/* Word-by-Word Interactive Slots on ONE SINGLE HORIZONTAL ROW */}
                        {activeTokens.length > 0 && (
                          <div className="flex flex-nowrap items-stretch gap-1.5 overflow-x-auto pb-1">
                            {activeTokens.map((token, idx) => {
                              const currentVal = slotValues[idx] || "";
                              const variants =
                                token.variants && token.variants.length > 0
                                  ? token.variants
                                  : token.found && token.english
                                    ? [token.english]
                                    : [];
                              const cleanTyped = currentVal.trim().toUpperCase();
                              const isSlotMissing = draftEnglishOption !== "previous" && !cleanTyped;
                              const isNewAltSpelling =
                                token.found &&
                                cleanTyped.length >= 2 &&
                                !/[\u0600-\u06FF]/.test(cleanTyped) &&
                                !variants.map((v) => v.toUpperCase()).includes(cleanTyped);

                              const isActiveTarget =
                                showOnScreenEnglishKeyboard &&
                                activeEnglishTarget.type === "slot" &&
                                activeEnglishTarget.index === idx;

                              return (
                                <div
                                  key={`${token.word}-${idx}`}
                                  onClick={() => setActiveEnglishTarget({ type: "slot", index: idx })}
                                  className={`flex-1 min-w-[112px] p-1.5 rounded-lg border bg-white space-y-1 transition-all ${
                                    isActiveTarget
                                      ? "border-indigo-600 ring-2 ring-indigo-200 bg-indigo-50/20"
                                      : isNewAltSpelling
                                        ? "border-amber-400 ring-1 ring-amber-200"
                                        : isSlotMissing
                                          ? "border-rose-300 bg-rose-50/20"
                                          : token.found
                                            ? "border-emerald-200"
                                            : "border-slate-200"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[11px] font-black text-slate-900 truncate" title={token.word}>
                                      {idx + 1}. {token.word}
                                    </span>
                                    {token.found ? (
                                      <span className="text-[9px] font-black px-1 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                        {variants.length > 1 ? `${variants.length}` : "✓"}
                                      </span>
                                    ) : (
                                      <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                                        جديد
                                      </span>
                                    )}
                                  </div>

                                  <input
                                    ref={(el) => {
                                      slotInputRefs.current[idx] = el;
                                    }}
                                    type="text"
                                    dir="ltr"
                                    value={currentVal}
                                    onFocus={() => setActiveEnglishTarget({ type: "slot", index: idx })}
                                    onChange={(e) => handleSlotChange(idx, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        if (idx + 1 < activeTokens.length) {
                                          setActiveEnglishTarget({ type: "slot", index: idx + 1 });
                                          slotInputRefs.current[idx + 1]?.focus();
                                        } else {
                                          void handleSaveInlineCompletion(true);
                                        }
                                      }
                                    }}
                                    placeholder={variants[0] || "ENGLISH..."}
                                    className="w-full bg-slate-50 focus:bg-white border border-slate-300 focus:border-indigo-600 rounded-md px-2 py-1 text-[11.5px] font-mono font-black uppercase text-slate-950 outline-hidden"
                                  />

                                  {/* Clickable saved English variants + related suggestions */}
                                  {(variants.length > 0 || token.relatedSuggestions.length > 0) && (
                                    <div className="flex flex-wrap gap-1">
                                      {variants.map((variant, vIdx) => (
                                        <button
                                          key={`var-${vIdx}`}
                                          type="button"
                                          onClick={() => handleUseSuggestionForSlot(idx, variant)}
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black border cursor-pointer transition-colors ${
                                            cleanTyped === variant.toUpperCase()
                                              ? "bg-indigo-600 text-white border-indigo-600"
                                              : vIdx === 0
                                                ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300"
                                                : "bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-300"
                                          }`}
                                          title={
                                            vIdx === 0
                                              ? "المقترح الأساسي من القاموس"
                                              : "مقترح بديل محفوظ مسبقاً في القاموس"
                                          }
                                        >
                                          {variant}
                                        </button>
                                      ))}
                                      {token.relatedSuggestions.slice(0, 1).map((rel, rIdx) => (
                                        <button
                                          key={`rel-${rIdx}`}
                                          type="button"
                                          onClick={() => handleUseSuggestionForSlot(idx, rel.english)}
                                          className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
                                          title={`مقترح قريب (${rel.arabic})`}
                                        >
                                          {rel.english}
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {isNewAltSpelling && (
                                    <div className="text-[9.5px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1 py-0.5 truncate" title={`سيُحفظ «${cleanTyped}» كمقترح بديل لـ «${token.word}»`}>
                                      + بديل للقاموس
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Full Assembled English Name Box — Compact Single Row */}
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                          <label className="text-[11px] font-black text-slate-800 shrink-0 whitespace-nowrap">
                            الاسم الإنجليزي الكامل (A5):
                          </label>
                          <input
                            ref={fullEnglishInputRef}
                            type="text"
                            dir="ltr"
                            value={draftEnglish}
                            onFocus={() => setActiveEnglishTarget({ type: "full" })}
                            onChange={(e) => handleFullEnglishChange(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleSaveInlineCompletion(true);
                              }
                            }}
                            placeholder="MOHAMED AHMED ALI..."
                            className={`flex-1 bg-white border-2 rounded-xl px-3 py-1.5 text-sm font-mono font-black uppercase tracking-wider text-slate-950 outline-hidden ${
                              showOnScreenEnglishKeyboard && activeEnglishTarget.type === "full"
                                ? "border-indigo-600 ring-2 ring-indigo-200"
                                : "border-indigo-300 focus:border-indigo-600"
                            }`}
                          />
                        </div>

                        {/* Interactive On-Screen English Keyboard (No OS Keyboard Language Switching Needed) */}
                        {showOnScreenEnglishKeyboard && (
                          <OnScreenEnglishKeyboard
                            compact
                            targetLabel={
                              activeEnglishTarget.type === "slot" &&
                              activeTokens[activeEnglishTarget.index]
                                ? `${activeEnglishTarget.index + 1}. ${activeTokens[activeEnglishTarget.index].word}`
                                : "الاسم الإنجليزي الكامل"
                            }
                            onInsertChar={handleOnScreenInsertChar}
                            onBackspace={handleOnScreenBackspace}
                            onClear={handleOnScreenClearActive}
                            onNextSlot={activeTokens.length > 1 ? handleOnScreenNextSlot : undefined}
                            onClose={toggleOnScreenEnglishKeyboard}
                          />
                        )}

                        {/* STEP 3: Interactive Document & Legal Status Review (Education / Travel Validity / Born Abroad 88 / Military) */}
                        <PassportReviewSelector
                          compact
                          customer={{
                            nationalId: cleanDraftNationalId || activePreviewRecord.nationalId,
                            birthDate: derivedBirthDate || activePreviewRecord.birthDate,
                            profession: draftProfession || activePreviewRecord.profession,
                            passportReview: draftPassportReview,
                          }}
                          rules={passportRules}
                          onChange={(nextReview, suggestedProf) => {
                            setDraftPassportReview(nextReview);
                            if (suggestedProf !== undefined) {
                              setDraftProfession(suggestedProf);
                            }
                            if (completionFeedback) setCompletionFeedback(null);
                          }}
                        />

                        {/* Inline Save Error Alert directly above Save buttons so employee never misses missing-field warning */}
                        {completionFeedback?.type === "error" && (
                          <div className="rounded-xl px-3.5 py-2.5 text-xs font-black bg-rose-50 border-2 border-rose-400 text-rose-900 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2">
                              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                              <span>{completionFeedback.text}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setCompletionFeedback(null)}
                              className="p-0.5 hover:bg-rose-100 rounded cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {/* Save Buttons */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="text-[11px] font-bold text-slate-600">
                            {(dictionarySyncPlan.newWordsToSave.length > 0 ||
                              dictionarySyncPlan.alternateSpellingsToSave.length > 0) && (
                              <span className="text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg inline-block">
                                سيتم تحديث القاموس تلقائياً بـ{" "}
                                {dictionarySyncPlan.newWordsToSave.length +
                                  dictionarySyncPlan.alternateSpellingsToSave.length}{" "}
                                كلمة/مقترح عند الحفظ
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={savingCompletion}
                              onClick={() => void handleSaveInlineCompletion(false)}
                              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <Save className="w-4 h-4" />
                              <span>{savingCompletion ? "جاري الحفظ..." : "حفظ البيانات والترجمة"}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => triggerPrintRecords([activePreviewRecord], "single")}
                              className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors ${
                                printedLogMap[activePreviewRecord.key]
                                  ? "bg-sky-600 hover:bg-sky-700 text-white"
                                  : isRecordIncompleteForPrint(activePreviewRecord)
                                    ? "bg-rose-600 hover:bg-rose-700 text-white"
                                    : "bg-amber-400 hover:bg-amber-300 text-slate-950"
                              }`}
                              title="طباعة كشف A5 لهذا العميل مباشرة"
                            >
                              <Printer className="w-4 h-4" />
                              <span>
                                {printedLogMap[activePreviewRecord.key]
                                  ? "إعادة طباعة هذا العميل"
                                  : "طباعة هذا العميل (A5)"}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenFullInvoiceEdit(activePreviewRecord.invoiceId)}
                              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors"
                              title="تعديل كافة بيانات الفاتورة والعميل"
                            >
                              <Edit3 className="w-4 h-4" />
                              <span>تعديل هذا العميل</span>
                            </button>
                            <button
                              type="button"
                              disabled={savingCompletion}
                              onClick={() => void handleSaveInlineCompletion(true)}
                              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <span>حفظ والعميل التالي</span>
                              <ArrowLeft className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Live A5 Landscape Sheet Preview */}
                <div className="bg-slate-100 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                      <Eye className="w-4 h-4 text-slate-700" />
                      <span>معاينة حية لورقة A5 بالعرض (هامش تدبيس 2 سم يمين الورقة)</span>
                    </div>
                    <span className="text-[11px] font-bold text-slate-600">
                      مقاس A5 بالعرض (21 × 14.8 سم)
                    </span>
                  </div>

                  {livePreviewRecord && (
                    <PassportA5SheetCard
                      record={livePreviewRecord}
                      officeName={officeName}
                      pageNumber={
                        Math.max(
                          1,
                          filteredRecords.findIndex((r) => r.key === activePreviewRecord.key) + 1
                        )
                      }
                      totalPages={filteredRecords.length}
                      printTimestamp={printTimestamp}
                      passportRules={passportRules}
                    />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* FULL INVOICE EDIT MODAL (Edits ALL recorded fields of the displayed invoice!) */}
      {editingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto font-cairo">
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200">
            <div className="px-5 py-4 bg-slate-950 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-amber-400" />
                <div>
                  <h4 className="font-black text-sm sm:text-base leading-tight">
                    تعديل شامل لكافة مدخلات الفاتورة #{editingInvoice.invoiceId}
                  </h4>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    يمكنك تعديل بيانات جميع العملاء، الأسماء، الرقم القومي، المهنة، الخدمات، الغرامات، الحالة، والآجل.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingInvoice(null)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              {invoiceEditError && (
                <div className="bg-rose-50 border border-rose-300 text-rose-900 rounded-xl px-4 py-2.5 text-xs font-bold">
                  {invoiceEditError}
                </div>
              )}

              {/* Invoice-level Metadata (Status, Archive Drawer, Deferred Amount) */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-700">حالة الفاتورة:</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as InvoiceStatus)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold"
                  >
                    <option value={InvoiceStatus.NEW}>جديدة</option>
                    <option value={InvoiceStatus.READY}>جاهزة للتسليم</option>
                    <option value={InvoiceStatus.DELIVERED}>تم التسليم للعميل</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-700">درج الأرشيف:</label>
                  <input
                    type="text"
                    value={editArchiveDrawer}
                    onChange={(e) => setEditArchiveDrawer(e.target.value)}
                    placeholder="اختياري..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-rose-800">المبلغ الآجل (ج.م):</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editDeferredAmount}
                    onChange={(e) => setEditDeferredAmount(e.target.value)}
                    placeholder="0"
                    className="w-full bg-white border border-rose-300 rounded-lg px-2.5 py-2 text-xs font-mono font-black text-rose-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-black text-slate-700">ملاحظة الآجل:</label>
                  <input
                    type="text"
                    value={editDeferredNotes}
                    onChange={(e) => setEditDeferredNotes(e.target.value)}
                    placeholder="ملاحظة..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              {/* All Customers in this Invoice */}
              {editCustomers.map((cust, cIdx) => {
                const theme = getCustomerTheme(cIdx);
                const customerOrdinal = getArabicOrdinalLabel(cIdx);
                const isMultiCustomer = editCustomers.length > 1;
                const profChars = Array.from(cust.profession || "").length;

                return (
                  <React.Fragment key={cIdx}>
                    {isMultiCustomer && cIdx > 0 && (
                      <div className="flex items-center gap-3 py-1 select-none">
                        <div className="flex-1 border-t-[3px] border-black" />
                        <span className="px-3.5 py-0.5 rounded-lg text-[11px] font-extrabold bg-black text-white">
                          العميل {customerOrdinal}
                        </span>
                        <div className="flex-1 border-t-[3px] border-black" />
                      </div>
                    )}

                    <div
                      className={`rounded-2xl p-4 space-y-4 bg-white ${
                        isMultiCustomer
                          ? "border-[3px] border-black shadow-md"
                          : "border-2 border-slate-300"
                      }`}
                    >
                      <div className={`-mx-4 -mt-4 px-4 py-2.5 rounded-t-xl flex items-center justify-between ${theme.headerBg}`}>
                        <div className="flex items-center gap-2">
                          <span className={`w-6 h-6 rounded-lg text-xs font-black font-mono flex items-center justify-center ${theme.badgeBg}`}>
                            {cIdx + 1}
                          </span>
                          <span className={`font-black text-xs ${theme.titleText}`}>
                            بيانات العميل {customerOrdinal} {cust.arabicName ? `— ${cust.arabicName}` : ""}
                          </span>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${theme.pillBg}`}>
                          {cust.services.length} خدمة
                        </span>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">الاسم العربي:</label>
                          <input
                            type="text"
                            value={cust.arabicName}
                            onChange={(e) => handleEditCustomerField(cIdx, "arabicName", e.target.value)}
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-bold"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">رقم الهاتف:</label>
                          <input
                            type="text"
                            dir="ltr"
                            value={cust.phone}
                            onChange={(e) => handleEditCustomerField(cIdx, "phone", e.target.value)}
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono font-bold text-right"
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">نوع الترجمة الإنجليزية:</label>
                          <select
                            value={cust.englishNameOption || "previous"}
                            onChange={(e) =>
                              handleEditCustomerField(cIdx, "englishNameOption", e.target.value)
                            }
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-bold"
                          >
                            <option value="previous">نفس الجواز السابق</option>
                            <option value="different_from_previous">الترجمة مختلفة عن الجواز السابق</option>
                            <option value="client_authorization">من واقع تفويض العميل</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <label className="text-[11px] font-bold text-slate-700">الاسم بالإنجليزي:</label>
                            <button
                              type="button"
                              onClick={() =>
                                setEditModalKeyboardIdx((prev) => (prev === cIdx ? null : cIdx))
                              }
                              className="text-[10px] font-black text-indigo-700 hover:text-indigo-900 flex items-center gap-1 cursor-pointer"
                            >
                              <Keyboard className="w-3 h-3" />
                              <span>{editModalKeyboardIdx === cIdx ? "إخفاء الحروف" : "لوحة الحروف A-Z"}</span>
                            </button>
                          </div>
                          <input
                            type="text"
                            dir="ltr"
                            value={cust.englishName}
                            onChange={(e) =>
                              handleEditCustomerField(cIdx, "englishName", e.target.value.toUpperCase())
                            }
                            placeholder="MOHAMED AHMED..."
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono font-black uppercase"
                          />
                          {editModalKeyboardIdx === cIdx && (
                            <div className="pt-1">
                              <OnScreenEnglishKeyboard
                                compact
                                targetLabel={cust.arabicName || `عميل #${cIdx + 1}`}
                                onInsertChar={(ch) =>
                                  handleEditCustomerField(
                                    cIdx,
                                    "englishName",
                                    ((cust.englishName || "") + ch).toUpperCase()
                                  )
                                }
                                onBackspace={() =>
                                  handleEditCustomerField(
                                    cIdx,
                                    "englishName",
                                    (cust.englishName || "").slice(0, -1)
                                  )
                                }
                                onClear={() => handleEditCustomerField(cIdx, "englishName", "")}
                                onClose={() => setEditModalKeyboardIdx(null)}
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">الرقم القومي (14 رقم):</label>
                          <input
                            type="text"
                            dir="ltr"
                            maxLength={14}
                            value={cust.nationalId}
                            onChange={(e) => handleEditCustomerField(cIdx, "nationalId", e.target.value)}
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono font-bold"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">تاريخ الميلاد:</label>
                          <input
                            type="date"
                            value={normalizeToYMD(cust.birthDate)}
                            onChange={(e) => handleEditCustomerField(cIdx, "birthDate", e.target.value)}
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono font-bold"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">صفة مقدم الطلب:</label>
                          <select
                            value={cust.applicantCapacity || ""}
                            onChange={(e) =>
                              handleEditCustomerField(cIdx, "applicantCapacity", e.target.value)
                            }
                            className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-bold"
                          >
                            <option value="">-- اختر الصفة --</option>
                            {applicantCapacityOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-slate-700">المهنة بالاستمارة:</label>
                          <span
                            className={`text-[10.5px] font-mono font-black px-2 py-0.5 rounded ${
                              profChars > 32
                                ? "bg-rose-100 text-rose-800"
                                : "bg-emerald-50 text-emerald-800"
                            }`}
                          >
                            {profChars} / 32 حرف
                          </span>
                        </div>
                        <input
                          type="text"
                          value={cust.profession}
                          onChange={(e) => handleEditCustomerField(cIdx, "profession", e.target.value)}
                          className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-xs font-bold"
                        />
                      </div>

                      {/* Passport Review Editor inside Full Invoice Edit Modal */}
                      <PassportReviewSelector
                        compact
                        customer={cust}
                        rules={passportRules}
                        onChange={(nextReview, suggestedProf) => {
                          setEditCustomers((prev) => {
                            const updated = [...prev];
                            if (!updated[cIdx]) return prev;
                            updated[cIdx] = {
                              ...updated[cIdx],
                              passportReview: nextReview,
                              ...(suggestedProf !== undefined ? { profession: suggestedProf } : {}),
                            };
                            return updated;
                          });
                        }}
                      />

                      {/* Services inside Full Edit Modal */}
                      <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black text-slate-800">
                            الخدمات المسجلة ({cust.services.length}):
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditCustomers((prev) => {
                                const next = [...prev];
                                next[cIdx] = {
                                  ...next[cIdx],
                                  services: [
                                    ...next[cIdx].services,
                                    {
                                      serviceId: services[0]?.name || "",
                                      quantity: 1,
                                      price: 0,
                                      deliveryDate: "",
                                    },
                                  ],
                                };
                                return next;
                              });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>إضافة خدمة</span>
                          </button>
                        </div>

                        {cust.services.map((s, sIdx) => {
                          const isPass = (s.serviceId || "").trim().startsWith("#");
                          const sTheme = getServiceItemTheme(sIdx);
                          const currentFines: { name: string; amount: number }[] =
                            Array.isArray(s.fines) && s.fines.length > 0
                              ? s.fines
                              : s.fineName || (s.fineAmount && s.fineAmount > 0)
                                ? [{ name: s.fineName || "غرامة حكومية", amount: s.fineAmount || 0 }]
                                : [];

                          const syncFines = (finesArr: { name: string; amount: number }[]) => {
                            setEditCustomers((prev) => {
                              const next = [...prev];
                              const nextServices = [...next[cIdx].services];
                              nextServices[sIdx] = {
                                ...nextServices[sIdx],
                                fines: finesArr,
                                fineAmount: finesArr.reduce((acc, f) => acc + (f.amount || 0), 0),
                                fineName: finesArr.map((f) => f.name).join(" + "),
                              };
                              next[cIdx] = { ...next[cIdx], services: nextServices };
                              return next;
                            });
                          };

                          return (
                            <div key={sIdx} className={`p-2.5 rounded-xl space-y-2 ${sTheme.wrapper}`}>
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={s.serviceId}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEditCustomers((prev) => {
                                      const next = [...prev];
                                      const nextServices = [...next[cIdx].services];
                                      nextServices[sIdx] = {
                                        ...nextServices[sIdx],
                                        serviceId: val,
                                        quantity: val.trim().startsWith("#") ? 1 : nextServices[sIdx].quantity,
                                      };
                                      next[cIdx] = { ...next[cIdx], services: nextServices };
                                      return next;
                                    });
                                  }}
                                  className="flex-1 min-w-[180px] bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-xs font-bold"
                                >
                                  {services.map((srv, idx) => (
                                    <option key={srv.id} value={srv.name}>
                                      {idx + 1}. {srv.name}
                                    </option>
                                  ))}
                                </select>

                                <div className="flex items-center gap-1">
                                  <span className="text-[10px] font-bold text-slate-600">العدد:</span>
                                  <input
                                    type="number"
                                    min="1"
                                    disabled={isPass}
                                    value={isPass ? 1 : s.quantity}
                                    onChange={(e) => {
                                      if (isPass) return;
                                      const qty = Math.max(1, parseInt(e.target.value) || 1);
                                      setEditCustomers((prev) => {
                                        const next = [...prev];
                                        const nextServices = [...next[cIdx].services];
                                        nextServices[sIdx] = { ...nextServices[sIdx], quantity: qty };
                                        next[cIdx] = { ...next[cIdx], services: nextServices };
                                        return next;
                                      });
                                    }}
                                    className="w-14 bg-white border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono font-bold text-center disabled:bg-slate-100"
                                  />
                                </div>

                                {cust.services.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditCustomers((prev) => {
                                        const next = [...prev];
                                        next[cIdx] = {
                                          ...next[cIdx],
                                          services: next[cIdx].services.filter((_, i) => i !== sIdx),
                                        };
                                        return next;
                                      });
                                    }}
                                    className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                                    title="حذف الخدمة"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>

                              {isPass && (
                                <div className="space-y-1.5 pt-1 border-t border-slate-200/70">
                                  {currentFines.map((f, fIdx) => (
                                    <div key={fIdx} className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        value={f.name}
                                        onChange={(e) => {
                                          const next = [...currentFines];
                                          next[fIdx] = { ...next[fIdx], name: e.target.value };
                                          syncFines(next);
                                        }}
                                        className="flex-1 bg-white border border-amber-300 rounded px-2 py-1 text-xs"
                                      />
                                      <input
                                        type="number"
                                        min="0"
                                        value={f.amount}
                                        onChange={(e) => {
                                          const next = [...currentFines];
                                          next[fIdx] = {
                                            ...next[fIdx],
                                            amount: parseFloat(e.target.value) || 0,
                                          };
                                          syncFines(next);
                                        }}
                                        className="w-20 bg-white border border-amber-300 rounded px-2 py-1 text-xs font-mono font-bold"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          syncFines(currentFines.filter((_, i) => i !== fIdx))
                                        }
                                        className="p-1 text-rose-600 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ))}
                                  <select
                                    value=""
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      if (!val) return;
                                      const found = governmentFines.find((gf) => gf.name === val);
                                      syncFines([
                                        ...currentFines,
                                        {
                                          name: val === "__custom__" ? "غرامة مخصصة" : val,
                                          amount: val === "__custom__" ? 500 : found?.amount || 0,
                                        },
                                      ]);
                                      e.target.value = "";
                                    }}
                                    className="w-full bg-white border border-amber-300 rounded-lg px-2 py-1 text-xs font-bold text-amber-950"
                                  >
                                    <option value="">+ إضافة غرامة حكومية...</option>
                                    {governmentFines.map((gf) => (
                                      <option key={gf.id} value={gf.name}>
                                        {gf.name} (+{gf.amount} ج.م)
                                      </option>
                                    ))}
                                    <option value="__custom__">غرامة مخصصة...</option>
                                  </select>
                                </div>
                              )}

                              <input
                                type="text"
                                value={s.executionNote || ""}
                                onChange={(e) => {
                                  const note = e.target.value;
                                  setEditCustomers((prev) => {
                                    const next = [...prev];
                                    const nextServices = [...next[cIdx].services];
                                    nextServices[sIdx] = { ...nextServices[sIdx], executionNote: note };
                                    next[cIdx] = { ...next[cIdx], services: nextServices };
                                    return next;
                                  });
                                }}
                                placeholder="ملاحظة التنفيذ (اختياري)..."
                                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>

            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditingInvoice(null)}
                className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={savingInvoiceEdit}
                onClick={() => void handleSaveFullInvoiceEdit()}
                className="px-5 py-2 bg-slate-950 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{savingInvoiceEdit ? "جاري الحفظ..." : "حفظ جميع تعديلات الفاتورة"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Blocking Warning Modal when incomplete records exist */}
      {printBlockWarning && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4 font-cairo"
          onClick={() => setPrintBlockWarning(null)}
        >
          <div
            className="bg-white border-2 border-rose-500 rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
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
                      : `تم إيقاف طباعة (${printBlockWarning.totalRequested}) صفحة لوجود (${printBlockWarning.missingRecords.length}) عميل ينقصه الرقم القومي أو الترجمة الإنجليزية.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPrintBlockWarning(null)}
                className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-2xl bg-slate-50">
                {printBlockWarning.missingRecords.map((rec, idx) => (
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
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPrintBlockWarning(null);
                        focusIncompleteRecord(rec);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-[11px] font-black cursor-pointer"
                    >
                      {getPendingReasonLabel(rec)} — استكمال الآن
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              {printBlockWarning.missingRecords[0] && (
                <button
                  type="button"
                  onClick={() => {
                    const first = printBlockWarning.missingRecords[0];
                    setPrintBlockWarning(null);
                    focusIncompleteRecord(first);
                  }}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 shadow-sm cursor-pointer"
                >
                  <Languages className="w-4 h-4 shrink-0" />
                  <span>استكمال البيانات الناقصة الآن</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPrintBlockWarning(null)}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Print Prevention Modal (تحذير منع الطباعة المزدوجة) */}
      {duplicatePrintWarning && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDuplicatePrintWarning(null)}
        >
          <div
            className="bg-white border-2 border-amber-500 rounded-2xl shadow-2xl max-w-xl w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-amber-500 text-slate-950 px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-6 h-6 shrink-0" />
                <div>
                  <h3 className="text-sm sm:text-base font-black">
                    تنبيه منع التكرار — تم طباعة هذه الكشوف مسبقاً!
                  </h3>
                  <p className="text-xs font-bold text-slate-900">
                    يوجد ({duplicatePrintWarning.alreadyPrinted.length}) كشف سبق طباعته من أصل ({duplicatePrintWarning.recordsToPrint.length}) كشف محدد.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDuplicatePrintWarning(null)}
                className="p-1.5 rounded-lg bg-slate-950/10 hover:bg-slate-950/20 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-2xl bg-slate-50">
                {duplicatePrintWarning.alreadyPrinted.map(({ rec, entry }, idx) => (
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
                      <div className="text-[11px] font-bold text-slate-500 mt-0.5">
                        آخر طباعة: {entry.lastPrintedAt} · بواسطة: {entry.printedBy}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-sky-100 border border-sky-300 text-sky-900 text-[11px] font-black">
                      طُبع {entry.printCount} مرة
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {duplicatePrintWarning.unprintedRecords.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const onlyUnprinted = duplicatePrintWarning.unprintedRecords;
                      const m = duplicatePrintWarning.mode;
                      setDuplicatePrintWarning(null);
                      triggerPrintRecords(onlyUnprinted, m, true);
                    }}
                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>طباعة غير المطبوع فقط ({duplicatePrintWarning.unprintedRecords.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const allReq = duplicatePrintWarning.recordsToPrint;
                    const m = duplicatePrintWarning.mode;
                    setDuplicatePrintWarning(null);
                    triggerPrintRecords(allReq, m, true);
                  }}
                  className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>إعادة الطباعة على أي حال</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setDuplicatePrintWarning(null)}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printed Sheets Log Window (نافذة سجل الكشوف المطبوعة لمنع الطباعة مرتين) */}
      {showPrintedLogModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setShowPrintedLogModal(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[88vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-emerald-500/20 rounded-xl border border-emerald-400/40">
                  <History className="w-5 h-5 text-emerald-300" />
                </span>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-white">
                    سجل كشوف بيانات الجوازات المطبوعة ({totalPrintedCount})
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    متابعة الكشوف التي تمت طباعتها بالفعل لمنع الطباعة المزدوجة وإمكانية إعادة الطباعة أو إلغاء الحالة.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintedLogModal(false)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search Bar */}
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={printedLogSearch}
                  onChange={(e) => setPrintedLogSearch(e.target.value)}
                  placeholder="بحث في المطبوعات برقم الفاتورة أو اسم العميل أو الرقم القومي..."
                  className="w-full bg-white border border-slate-300 rounded-xl pr-9 pl-3 py-2 text-xs font-bold text-slate-900 focus:outline-hidden focus:border-slate-900"
                />
              </div>
              <span className="text-xs font-black text-slate-600">
                نتائج البحث: <span className="font-mono text-slate-950">{printedLogEntries.length}</span>
              </span>
            </div>

            {/* Printed List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
              {printedLogEntries.length === 0 ? (
                <div className="py-14 px-6 text-center space-y-2">
                  <Printer className="w-9 h-9 text-slate-300 mx-auto" />
                  <p className="text-sm font-black text-slate-700">
                    {totalPrintedCount === 0
                      ? "لم تتم طباعة أي كشوف بيانات جوازات بعد."
                      : "لا توجد كشوف مطبوعة مطابقة لبحثك."}
                  </p>
                </div>
              ) : (
                printedLogEntries.map((entry, idx) => {
                  const matchingRec = allPassportCustomers.find((r) => r.key === entry.key);
                  return (
                    <div
                      key={entry.key}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-mono font-black bg-slate-900 text-white px-2 py-0.5 rounded">
                            #{entry.invoiceId}
                          </span>
                          <span className="text-xs sm:text-sm font-black text-slate-950">
                            {idx + 1}. {entry.arabicName}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10.5px] font-black">
                            طُبع {entry.printCount} مرة
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                          {entry.englishName && (
                            <span dir="ltr" className="font-mono uppercase text-slate-800">
                              {entry.englishName}
                            </span>
                          )}
                          {entry.serviceNames && (
                            <span className="text-indigo-800 bg-indigo-50 px-1.5 py-0.5 rounded">
                              {entry.serviceNames}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] font-bold text-slate-500">
                          آخر طباعة: {entry.lastPrintedAt} · الموظف: {entry.printedBy}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {matchingRec && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setShowPrintedLogModal(false);
                                setDateMode("all");
                                setCompletionFilter("all");
                                setPrintStatusFilter("all");
                                setPreviewKey(matchingRec.key);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>عرض</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowPrintedLogModal(false);
                                triggerPrintRecords([matchingRec], "single", true);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>إعادة طباعة</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleUnmarkPrinted(entry.key)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                          title="إزالة من قائمة المطبوعات وإرجاعه كغير مطبوع"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>إزالة</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                {totalPrintedCount > 0 && (
                  confirmClearPrintedLog ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-rose-700">تأكيد مسح كل السجل؟</span>
                      <button
                        type="button"
                        onClick={handleClearAllPrintedLog}
                        className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-black cursor-pointer"
                      >
                        نعم، مسح الكل
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearPrintedLog(false)}
                        className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg text-xs font-bold cursor-pointer"
                      >
                        تراجع
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearPrintedLog(true)}
                      className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>مسح سجل المطبوعات</span>
                    </button>
                  )
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowPrintedLogModal(false)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black cursor-pointer"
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
                  passportRules={passportRules}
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
