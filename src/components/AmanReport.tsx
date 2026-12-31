import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Invoice, Service, Employee, AppSettings, InvoiceStatus, CustomerInput, AmanPostponedItem, GovernmentFine } from "../types";
import { 
  updateInvoiceOnServer, 
  createInvoiceOnServer, 
  syncAmanReportToGoogleSheets, 
  fetchAmanReportFromGoogleSheets,
  fetchLocalAmanReport,
  saveLocalAmanReport,
  fetchPostponedAmanNames,
  savePostponedAmanNames,
  deletePostponedAmanName,
  syncPostponedAmanToGoogleSheets,
  pullPostponedAmanFromGoogleSheets,
  cutAndPostponeAmanRow,
  insertPostponedAmanRow,
  fetchDB,
  updateSettingsOnServer
} from "../lib/api";
import { playLanguageWarningSound } from "../lib/audio";
import { 
  Calendar, 
  Printer, 
  FileSpreadsheet, 
  Filter, 
  AlertCircle, 
  AlertTriangle,
  Database, 
  Plus, 
  RefreshCw, 
  Check, 
  Save,
  Volume2,
  CloudDownload,
  Scissors,
  FolderInput,
  X,
  Trash2,
  Search,
  Download,
  Clock,
  ArrowRight,
  UserCheck,
  Package
} from "lucide-react";

export interface AmanRowItem {
  id: string;
  invoiceId?: number;
  customerIndex?: number;
  arabicName: string;
  birthDate: string;
  notes: string;
  date: string;
  isCustomManual?: boolean;
  serviceType?: "عادي" | "سريع" | "عاجل" | "مستعجل" | string;
  hasFine?: boolean;
  fineName?: string;
  fineAmount?: number;
  fines?: { name: string; amount: number }[];
  passportSerial?: string;
  isReviewed?: boolean; // علامة صح لتأكيد مراجعة الموظف لهذا العميل
}

interface AmanReportProps {
  invoices: Invoice[];
  services: Service[];
  activeEmployee: Employee;
  settings?: AppSettings;
  onInvoiceUpdated?: (updated: Invoice) => void;
  onInvoiceCreated?: (newInv: Invoice) => void;
  governmentFines?: GovernmentFine[];
  onSettingsUpdated?: (settings: AppSettings) => void;
}

// Helper function to normalize any date format into comparable YYYY-MM-DD
export function normalizeDateToYMD(dStr: string | undefined): string {
  if (!dStr) return "";
  const cleanStr = String(dStr).trim();
  const isoMatch = cleanStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }
  const dmyMatch = cleanStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, "0")}-${dmyMatch[1].padStart(2, "0")}`;
  }
  const parsed = new Date(cleanStr);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return cleanStr.slice(0, 10);
}

// Helper function to resolve Aman customer details: serviceType (عادي / مستعجل), fine status and display label
// User explicit requirement:
// "عمود الملاحظات لا تضع به المهنة وفى حالة عدم وجود غرامات لا تكتب لا توجد غرامة حيث الطبيعى طالما مفيش غرامة لا يذكر لها اسم وتكتب فقط الغرامة فى حالة تواجدها"
export function resolveAmanDetails(
  row: Partial<AmanRowItem>,
  invoices: Invoice[],
  services: Service[],
  governmentFines?: GovernmentFine[]
): {
  serviceType: "عادي" | "سريع";
  hasFine: boolean;
  fineName: string;
  fineAmount: number;
  fines?: { name: string; amount: number }[];
  statusText: string;
} {
  // User explicit requirement: "فى شيت امان غير كلمة عاجل الى سريع"
  let serviceType: "عادي" | "سريع" = (row.serviceType as any) === "مستعجل" || (row.serviceType as any) === "عاجل" || (row.serviceType as any) === "سريع" ? "سريع" : "عادي";
  let hasFine = row.hasFine;
  let fineName = (row.fineName || "").trim();
  let fineAmount = Number(row.fineAmount) || 0;
  let rowFines: { name: string; amount: number }[] = Array.isArray(row.fines) && row.fines.length > 0 ? [...row.fines] : [];
  const rowNotes = (row.notes || "").trim();

  // Find linked customer from fresh invoices list if needed
  let targetInv = row.invoiceId ? invoices.find((i) => i.invoiceId === row.invoiceId) : undefined;
  if (!targetInv && row.arabicName) {
    targetInv = invoices.find((i) => i.customers?.some((c) => c.arabicName?.trim() === row.arabicName?.trim()));
  }

  if (targetInv && Array.isArray(targetInv.customers)) {
    const targetCust = row.customerIndex !== undefined 
      ? targetInv.customers[row.customerIndex] 
      : targetInv.customers.find((c) => c.arabicName?.trim() === row.arabicName?.trim());

    if (targetCust && Array.isArray(targetCust.services)) {
      const amanSrv =
        targetCust.services.find((s) => {
          const srvId = String(s.serviceId || "").trim();
          const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
          const fullName = matched?.name || srvId;
          return fullName.startsWith("#") && !fullName.startsWith("##");
        }) ||
        targetCust.services.find((s) => {
          const srvId = String(s.serviceId || "").trim();
          const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
          const fullName = matched?.name || srvId;
          return fullName.startsWith("##");
        }) ||
        targetCust.services[0];

      if (amanSrv) {
        const srvId = String(amanSrv.serviceId || "").trim();
        const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
        const fullName = matched?.name || srvId;

        const isUrgent = fullName.includes("مستعجل") || fullName.includes("عاجل") || fullName.includes("سريع") || fullName.includes("فورى");
        serviceType = isUrgent ? "سريع" : "عادي";

        // Collect all fines across customer's passport/active services
        const collectedFines: { name: string; amount: number }[] = [];
        targetCust.services.forEach((srvItem) => {
          if (Array.isArray(srvItem.fines) && srvItem.fines.length > 0) {
            srvItem.fines.forEach((f) => {
              if (f.name?.trim() || Number(f.amount) > 0) {
                collectedFines.push({
                  name: (f.name || "حكومية").trim(),
                  amount: Number(f.amount) || 0,
                });
              }
            });
          } else if (srvItem.fineName?.trim() || Number(srvItem.fineAmount) > 0) {
            collectedFines.push({
              name: (srvItem.fineName || "حكومية").trim(),
              amount: Number(srvItem.fineAmount) || 0,
            });
          }
        });

        if (collectedFines.length > 0) {
          rowFines = collectedFines;
          fineAmount = rowFines.reduce((sum, f) => sum + f.amount, 0);
          fineName = rowFines.map((f) => f.name).join(" + ");
          hasFine = true;
        } else if (hasFine === undefined) {
          hasFine = !!(fineName || fineAmount > 0);
        }
      }
    }
  }

  // Fallback checks from notes text if not resolved
  if (hasFine === undefined) {
    if ((rowNotes.includes("غرامة") || rowNotes.includes("غ ")) && !rowNotes.includes("لا توجد غرامة")) {
      hasFine = true;
      const m = rowNotes.match(/(?:غرامة|غ)\s*(?:\(?([^)]+)\)?)?/);
      if (!fineName && m && m[1]) fineName = m[1].replace(/[()]/g, "").trim();
      if (!fineName) fineName = "حكومية";
    } else {
      hasFine = false;
    }
  }

  if (!row.serviceType && (rowNotes.includes("مستعجل") || rowNotes.includes("عاجل") || rowNotes.includes("سريع"))) {
    serviceType = "سريع";
  }

  // Exact matching against configured governmentFines ONLY (never substring match, to prevent reverting custom/renamed fines to old names)
  if (rowFines.length === 0 && governmentFines && Array.isArray(governmentFines) && fineName) {
    // If fineName contains multiple fines e.g. "المؤهل + بدل فاقد" or "غرامة المؤهل + غرامة بدل فاقد"
    if (fineName.includes("+") || fineName.includes("،")) {
      const parts = fineName.split(/\s*[\+\،]\s*/).filter(Boolean);
      rowFines = parts.map((p) => {
        const cleanP = p.trim().replace(/^(?:غرامة|غ)\s*/, "").trim();
        const match = governmentFines.find((f) => {
          const fClean = (f.name || "").replace(/^(?:غرامة|غ)\s*/, "").trim();
          return fClean === cleanP || f.name.trim() === p.trim();
        });
        return {
          name: cleanP,
          amount: match ? match.amount : getFineAmount({ fineName: cleanP }, governmentFines),
        };
      });
      fineAmount = rowFines.reduce((sum, f) => sum + f.amount, 0);
    } else {
      const cleanSingle = fineName.replace(/^(?:غرامة|غ)\s*/, "").trim();
      const matchedFine = governmentFines.find((f) => {
        const fClean = (f.name || "").replace(/^(?:غرامة|غ)\s*/, "").trim();
        return fClean === cleanSingle || f.name.trim() === fineName;
      });
      if (matchedFine) {
        fineName = matchedFine.name.trim();
        if (!fineAmount) fineAmount = matchedFine.amount;
      }
    }
  }

  // User explicit requirement: "اختصر كلمة غرامة الى حرف غ فقط توفيرا فى المساحة"
  // Format each fine name with "غ " instead of "غرامة "
  const formatShortFine = (fName: string): string => {
    const raw = (fName || "حكومية").trim();
    const clean = raw.replace(/^(?:غرامة|غ)\s*/, "").trim();
    return `غ ${clean}`;
  };

  let fineLabel = "";
  if (rowFines.length > 0) {
    fineLabel = rowFines.map((f) => formatShortFine(f.name)).join(" + ");
  } else if (hasFine && (fineName || fineAmount > 0)) {
    fineLabel = formatShortFine(fineName);
  }

  const statusText = fineLabel ? `${serviceType} - ${fineLabel}` : serviceType;

  return {
    serviceType,
    hasFine: !!hasFine || rowFines.length > 0,
    fineName: fineName || (rowFines.length > 0 ? rowFines.map((f) => f.name).join(" + ") : ""),
    fineAmount: fineAmount || (rowFines.length > 0 ? rowFines.reduce((s, f) => s + f.amount, 0) : 0),
    fines: rowFines.length > 0 ? rowFines : undefined,
    statusText,
  };
}

// Helper to resolve unit amount of a fine from GovernmentFine definitions or row details
export function getFineAmount(
  details: { fineName?: string; fineAmount?: number },
  finesList?: GovernmentFine[]
): number {
  if (details.fineAmount && details.fineAmount > 0) {
    return details.fineAmount;
  }
  if (!details.fineName) return 0;
  const raw = details.fineName.trim();
  const clean = raw.replace(/^غرامة\s+/, "").trim().toLowerCase();
  const match = finesList?.find((f) => {
    const fClean = (f.name || "").replace(/^غرامة\s+/, "").trim().toLowerCase();
    return fClean === clean || f.name.trim().toLowerCase() === raw.toLowerCase();
  });
  return match?.amount || 0;
}

// User explicit requirement:
// "عايز فى نهاية تفصيلة الكشف تحط الاجمالى حيث ياخد قيمة العادى وقيمة العاجل من الاعدادات نخصص لها قيمة وباقى الغرامات الموجودة تضرب فى قيمتها المسجلة من قبل فى بند الغرامات علشان يكون واضح فى نهاية الكشف"
export function computeAmanDetailedStats(
  rows: AmanRowItem[],
  invoices: Invoice[],
  services: Service[],
  governmentFines: GovernmentFine[] | undefined,
  normalPrice: number,
  urgentPrice: number
) {
  const activeRows = rows.filter((r) => r.arabicName && r.arabicName.trim().length > 0);
  let normalCount = 0;
  let urgentCount = 0;
  let finesCount = 0;
  let totalFinesAmount = 0;

  // Track fines grouped by name: count, unitPrice, totalAmount
  const fineGroups: Record<string, { name: string; count: number; unitPrice: number; totalAmount: number }> = {};

  activeRows.forEach((row) => {
    const details = resolveAmanDetails(row, invoices, services, governmentFines);
    if (details.serviceType === "سريع" || (details.serviceType as any) === "عاجل" || (details.serviceType as any) === "مستعجل") {
      urgentCount++;
    } else {
      normalCount++;
    }

    if (details.hasFine) {
      // Multiple fines for the same person support
      if (details.fines && details.fines.length > 0) {
        details.fines.forEach((f) => {
          finesCount++;
          const cleanName = f.name.replace(/^(?:غرامة|غ)\s*/, "").trim();
          const displayName = `غ ${cleanName}`;
          const unitPrice = f.amount > 0 ? f.amount : getFineAmount({ fineName: cleanName }, governmentFines);

          if (!fineGroups[displayName]) {
            fineGroups[displayName] = { name: displayName, count: 0, unitPrice, totalAmount: 0 };
          }
          fineGroups[displayName].count++;
          fineGroups[displayName].totalAmount += unitPrice;
          totalFinesAmount += unitPrice;
        });
      } else {
        finesCount++;
        const rawName = (details.fineName || "حكومية").trim();
        const cleanName = rawName.replace(/^(?:غرامة|غ)\s*/, "").trim();
        const displayName = `غ ${cleanName}`;
        const unitPrice = getFineAmount(details, governmentFines);

        if (!fineGroups[displayName]) {
          fineGroups[displayName] = { name: displayName, count: 0, unitPrice, totalAmount: 0 };
        }
        fineGroups[displayName].count++;
        fineGroups[displayName].totalAmount += unitPrice;
        totalFinesAmount += unitPrice;
      }
    }
  });

  const normalTotal = normalCount * normalPrice;
  const urgentTotal = urgentCount * urgentPrice;
  const grandTotal = normalTotal + urgentTotal + totalFinesAmount;

  // Grouped fines array
  const fineGroupsList = Object.values(fineGroups);

  // User explicit requirement:
  // "مش لازم توضح تكلفة كل غرامة الواحدة بكام انما اذكر نوع الغرامة ثم العدد ثم بين قوسين مبلغها الاجمالى زى بالظبط كما هو الحال فى الجواز العادى والعاجل"
  // Format: "غرامة المؤهل: 1 (450ج) | غرامة بدل فاقد: 1 (550ج)"
  const finesDetailedList = fineGroupsList
    .map((g) => `${g.name}: ${g.count} (${g.totalAmount.toLocaleString()}ج)`)
    .join(" | ");

  const finesPrintSummary = fineGroupsList
    .map((g) => `${g.name}: ${g.count} (${g.totalAmount.toLocaleString()}ج)`)
    .join(" | ");

  const finesShortText = fineGroupsList
    .map((g) => `${g.name}: ${g.count}`)
    .join("، ");

  return {
    totalActive: activeRows.length,
    normalCount,
    normalPrice,
    normalTotal,
    urgentCount,
    urgentPrice,
    urgentTotal,
    finesCount,
    totalFinesAmount,
    fineGroups,
    fineGroupsList,
    finesDetailedList,
    finesPrintSummary,
    finesShortText,
    grandTotal,
  };
}

export default function AmanReport({ 
  invoices, 
  services, 
  activeEmployee, 
  settings, 
  onInvoiceUpdated, 
  onInvoiceCreated,
  governmentFines,
  onSettingsUpdated
}: AmanReportProps) {
  // Date filters: from and to
  const todayStr = new Date().toISOString().split("T")[0];
  const [dateFrom, setDateFrom] = useState(todayStr);
  const [dateTo, setDateTo] = useState(todayStr);

  // Quick Stock Management Modal state in Aman Report
  const [isStockModalOpen, setIsStockModalOpen] = useState(false);
  const [stockAddNormalInput, setStockAddNormalInput] = useState<string>("");
  const [stockAddUrgentInput, setStockAddUrgentInput] = useState<string>("");
  const [stockAddNotesInput, setStockAddNotesInput] = useState("");
  const [stockModalFeedback, setStockModalFeedback] = useState("");
  const [stockModalLoading, setStockModalLoading] = useState(false);

  // Auto-save feedback message
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingSheets, setIsLoadingSheets] = useState(true);
  const [isInitialPostponedLoading, setIsInitialPostponedLoading] = useState(true);
  const [isRefreshingFromInvoices, setIsRefreshingFromInvoices] = useState(false);
  const [sheetFetchError, setSheetFetchError] = useState<string | null>(null);

  // Postponed names state (legacy persistence compatibility)
  const [postponedList, setPostponedList] = useState<AmanPostponedItem[]>([]);
  const [isPostponedModalOpen, setIsPostponedModalOpen] = useState(false);
  const [targetInsertRowIndex, setTargetInsertRowIndex] = useState<number | null>(null);
  const [postponedSearchQuery, setPostponedSearchQuery] = useState("");
  const [isLoadingPostponed, setIsLoadingPostponed] = useState(false);
  const [deleteAfterInsert, setDeleteAfterInsert] = useState(true);

  // Direct Insert Customer from Invoices Modal (Search by Invoice Number / Name / Phone / National ID)
  const [isInvoiceInsertModalOpen, setIsInvoiceInsertModalOpen] = useState(false);
  const [invoiceSearchQuery, setInvoiceSearchQuery] = useState("");
  const invoiceSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Track edits pending final Google Sheets sync (all edits auto-save locally immediately without hitting Google Sheets)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [localAutoSavedAt, setLocalAutoSavedAt] = useState<string | null>(null);
  const localDraftKey = `aman_local_draft_v1::${dateFrom}::${dateTo}`;

  // Print Date Dialog states (User requirement: قبل الطباعة يسأل عن تاريخ اليوم أو تاريخ مخصص يحدده يدوياً)
  const [isPrintDateModalOpen, setIsPrintDateModalOpen] = useState(false);
  const [printDateMode, setPrintDateMode] = useState<"today" | "custom">("today");
  const [customPrintDate, setCustomPrintDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().split("T")[0];
  });
  const [selectedPrintDateHeader, setSelectedPrintDateHeader] = useState<string>(() => {
    return new Date().toISOString().split("T")[0].replace(/-/g, "/");
  });

  // Load postponed names on mount
  useEffect(() => {
    setIsInitialPostponedLoading(true);
    fetchPostponedAmanNames()
      .then((items) => {
        if (Array.isArray(items)) setPostponedList(items);
      })
      .catch((err) => console.warn("Failed to load postponed list:", err))
      .finally(() => setIsInitialPostponedLoading(false));
  }, []);

  const reportPrintRef = useRef<HTMLDivElement>(null);

  // Universal clean birth date formatter
  const formatCleanBirthDate = (val: any): string => {
    if (!val) return "";
    let s = String(val).trim();
    if (!s || s === "N/A" || s === "null" || s === "undefined") return "";

    // If GMT timestamp string e.g. "Tue Aug 15 1995 00:00:00 GMT+0300..."
    if (s.includes("GMT") || /^[A-Za-z]{3}\s+[A-Za-z]{3}/.test(s)) {
      const d = new Date(s);
      if (!isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        return `${y}/${m}/${day}`;
      }
    }

    // If ISO string like "1995-08-15T..."
    const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      return `${isoMatch[1]}/${isoMatch[2].padStart(2, "0")}/${isoMatch[3].padStart(2, "0")}`;
    }

    // If DD-MM-YYYY or DD/MM/YYYY
    const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (dmyMatch) {
      return `${dmyMatch[3]}/${dmyMatch[2].padStart(2, "0")}/${dmyMatch[1].padStart(2, "0")}`;
    }

    // If 14 digit National ID
    const cleanDigits = s.replace(/\D/g, "");
    if (cleanDigits.length === 14) {
      const century = parseInt(cleanDigits[0]);
      const yy = cleanDigits.substring(1, 3);
      const mm = cleanDigits.substring(3, 5);
      const dd = cleanDigits.substring(5, 7);
      const year = (century === 3 ? 2000 : 1900) + parseInt(yy);
      return `${year}/${mm}/${dd}`;
    }

    return s;
  };

  const extractBirthDate = (birthDate?: string, nationalId?: string): string => {
    if (birthDate && birthDate.trim() && birthDate !== "N/A") {
      return formatCleanBirthDate(birthDate);
    }
    if (nationalId && nationalId.length >= 7) {
      return formatCleanBirthDate(nationalId);
    }
    return "";
  };

  // Extract base customers from invoices as fallback if Google Sheets is not yet connected
  const baseCustomers = useMemo(() => {
    const list: AmanRowItem[] = [];
    const fromYMD = normalizeDateToYMD(dateFrom);
    const toYMD = normalizeDateToYMD(dateTo);

    invoices.forEach((inv) => {
      // Filter by date range (from and to) using normalized date
      const invYMD = normalizeDateToYMD(inv.date);
      if (fromYMD && toYMD && invYMD) {
        if (invYMD < fromYMD || invYMD > toYMD) return;
      }

      inv.customers.forEach((cust, cIdx) => {
        const amanService = cust.services.find((s) => {
          const srvId = String(s.serviceId || "").trim();
          const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
          const fullName = matched?.name || srvId;
          return fullName.startsWith("#") && !fullName.startsWith("##");
        });

        if (amanService) {
          const srvId = String(amanService.serviceId || "").trim();
          const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
          const fullName = matched?.name || srvId;
          const isUrgent = fullName.includes("مستعجل") || fullName.includes("عاجل") || fullName.includes("سريع") || fullName.includes("فورى");
          const hasFine = !!(amanService.fineName && amanService.fineName.trim().length > 0) || !!(amanService.fineAmount && amanService.fineAmount > 0);

          list.push({
            id: `inv-${inv.invoiceId}-c-${cIdx}`,
            arabicName: cust.arabicName || "",
            birthDate: extractBirthDate(cust.birthDate, cust.nationalId),
            notes: amanService.notes || "",
            date: inv.date,
            invoiceId: inv.invoiceId,
            customerIndex: cIdx,
            serviceType: isUrgent ? "سريع" : "عادي",
            hasFine,
            fineName: amanService.fineName || "",
            fineAmount: amanService.fineAmount || 0,
          });
        }
      });
    });

    return list;
  }, [invoices, dateFrom, dateTo, services]);

  // Table rows loaded and maintained directly from Google Sheets
  const [tableRows, setTableRows] = useState<AmanRowItem[]>([]);

  // Track original values to detect real changes onBlur
  const originalValuesRef = useRef<Map<string, { arabicName: string; birthDate: string; notes: string }>>(new Map());

  // Function to load data directly from the dedicated Aman Sheet / Database
  // User explicit requirement:
  // "عايز بيانات ومحتوى كشف امان تجيبة من ورقة الشيت الخاصة والمسجل بها الكشف وليس من بيانات الفاتورة نفسها"
  const loadDataFromDedicatedSheet = useCallback(async (isSilent = false) => {
    if (!isSilent) setIsLoadingSheets(true);
    setSheetFetchError(null);

    try {
      // 0. Check if there is an unsynced local auto-saved draft for this date range so local edits are never lost on refresh
      try {
        const rawDraft = localStorage.getItem(`aman_local_draft_v1::${dateFrom}::${dateTo}`);
        if (rawDraft) {
          const parsedDraft = JSON.parse(rawDraft);
          if (parsedDraft && Array.isArray(parsedDraft.rows)) {
            const restoredRows: AmanRowItem[] = parsedDraft.rows.map((row: any, idx: number) => {
              const details = resolveAmanDetails(row, invoices, services, governmentFines);
              return {
                id: row.id || `local-draft-${idx}`,
                arabicName: row.arabicName || "",
                birthDate: formatCleanBirthDate(row.birthDate),
                notes: details.statusText,
                date: row.date || dateFrom,
                invoiceId: row.invoiceId,
                customerIndex: row.customerIndex,
                isCustomManual: !row.invoiceId,
                serviceType: details.serviceType,
                hasFine: details.hasFine,
                fineName: details.fineName,
                fineAmount: details.fineAmount,
                passportSerial: row.passportSerial || "",
                isReviewed: Boolean(row.isReviewed),
              };
            });
            setTableRows(restoredRows);
            if (Array.isArray(parsedDraft.postponedList)) {
              setPostponedList(parsedDraft.postponedList);
            }
            setHasUnsavedChanges(true);
            setLocalAutoSavedAt(parsedDraft.savedAtLabel || "محفوظ محلياً");
            if (!isSilent) {
              setSaveStatus(
                `تم استرجاع التعديلات المحفوظة محلياً (${restoredRows.length} عميل) — سيتم الحفظ النهائي على جوجل شيت عند الطباعة 💾`
              );
              setTimeout(() => setSaveStatus(null), 4000);
            }
            return;
          }
        }
      } catch (draftErr) {
        console.warn("Could not read local Aman draft:", draftErr);
      }

      const webhookUrl = settings?.googleSheetWebhookUrl;
      let loadedRows: any[] = [];

      // 1. Try fetching from Google Sheet dedicated tab if webhook is configured
      if (webhookUrl && webhookUrl.startsWith("http")) {
        try {
          const res = await fetchAmanReportFromGoogleSheets({
            dateFrom,
            dateTo,
            webhookUrl,
          });
          if (res && Array.isArray(res.rows) && res.rows.length > 0) {
            loadedRows = res.rows;
          }
        } catch (sheetErr: any) {
          console.warn("Google Sheet pull notice:", sheetErr.message);
        }
      }

      // 2. If Google Sheet tab was empty or webhook not configured, load from dedicated server database
      if (loadedRows.length === 0) {
        const localRows = await fetchLocalAmanReport().catch(() => []);
        if (Array.isArray(localRows) && localRows.length > 0) {
          const fromYMD = normalizeDateToYMD(dateFrom);
          const toYMD = normalizeDateToYMD(dateTo);
          loadedRows = localRows.filter((r: any) => {
            if (!r.date) return true;
            const rYMD = normalizeDateToYMD(r.date);
            if (!rYMD) return true;
            return rYMD >= fromYMD && rYMD <= toYMD;
          });
        }
      }

      // 3. Only if both dedicated sheet and database are empty (first time run), fallback to base customers
      if (loadedRows.length === 0 && baseCustomers.length > 0) {
        loadedRows = baseCustomers;
      }

      const processed: AmanRowItem[] = loadedRows.map((row, idx) => {
        const details = resolveAmanDetails(row, invoices, services, governmentFines);
        return {
          id: row.id || `sheet-${idx}`,
          arabicName: row.arabicName || "",
          birthDate: formatCleanBirthDate(row.birthDate),
          notes: details.statusText,
          date: row.date || dateFrom,
          invoiceId: row.invoiceId,
          customerIndex: row.customerIndex,
          isCustomManual: !row.invoiceId,
          serviceType: details.serviceType,
          hasFine: details.hasFine,
          fineName: details.fineName,
          fineAmount: details.fineAmount,
          passportSerial: row.passportSerial || "",
          isReviewed: Boolean((row as any).isReviewed),
        };
      });

      setTableRows(processed);
      setHasUnsavedChanges(false);
      setLocalAutoSavedAt(null);

      if (!isSilent && processed.length > 0) {
        setSaveStatus(`تم تحميل ${processed.length} عميل من ورقة كشف حركة مواطنين المخصصة بنجاح 📊📥`);
        setTimeout(() => setSaveStatus(null), 3500);
      }
    } catch (err: any) {
      console.warn("Load dedicated Aman sheet error:", err.message);
      setSheetFetchError(err.message || "تعذر جلب بيانات كشف حركة مواطنين");
    } finally {
      setIsLoadingSheets(false);
    }
  }, [dateFrom, dateTo, settings?.googleSheetWebhookUrl, baseCustomers, invoices, services, governmentFines]);

  // Load from dedicated sheet upon opening or date change
  useEffect(() => {
    loadDataFromDedicatedSheet();
  }, [dateFrom, dateTo, loadDataFromDedicatedSheet]);

  // Rows per official A4 print page
  const ROWS_PER_PAGE = 35;
  const totalPages = Math.max(1, Math.ceil(tableRows.length / ROWS_PER_PAGE));
  const totalAllocatedRows = totalPages * ROWS_PER_PAGE;

  // Complete rows array padded with empty editable rows up to totalAllocatedRows
  const displayRows: AmanRowItem[] = useMemo(() => {
    const list = [...tableRows];
    while (list.length < totalAllocatedRows) {
      const idx = list.length;
      list.push({
        id: `empty-row-${idx}`,
        arabicName: "",
        birthDate: "",
        notes: "",
        passportSerial: "",
        isReviewed: false,
        date: dateFrom,
        isCustomManual: true,
      });
    }
    return list;
  }, [tableRows, totalAllocatedRows, dateFrom]);

  // Detect English characters typed into the Arabic Name cell
  const englishRowsIndices = useMemo(() => {
    const list: number[] = [];
    displayRows.forEach((r, idx) => {
      if (/[a-zA-Z]/.test(r.arabicName)) {
        list.push(idx + 1);
      }
    });
    return list;
  }, [displayRows]);

  const hasEnglishInRows = englishRowsIndices.length > 0;

  // Play audible alert chime whenever English characters are detected in Arabic fields
  useEffect(() => {
    if (hasEnglishInRows) {
      playLanguageWarningSound();
    }
  }, [hasEnglishInRows, englishRowsIndices.length]);

  const showSaveNotice = (msg: string) => {
    setSaveStatus(msg);
    setTimeout(() => {
      setSaveStatus((current) => (current === msg ? null : current));
    }, 4000);
  };

  const isAmanBusyLoading = isLoadingSheets || isInitialPostponedLoading || isRefreshingFromInvoices;
  const isAmanFullScreenBlocked = isAmanBusyLoading || isSaving;

  // Handle cell edit (strictly blocked while loading or saving Aman sheet data)
  const handleCellChange = (rowIndex: number, field: "arabicName" | "birthDate" | "notes", value: string) => {
    if (isAmanFullScreenBlocked) return;
    if (field === "arabicName" && /[a-zA-Z]/.test(value)) {
      playLanguageWarningSound();
    }

    setHasUnsavedChanges(true);

    setTableRows((prev) => {
      const copy = [...prev];
      // Expand if typing in an empty padded slot beyond tableRows
      while (copy.length <= rowIndex) {
        copy.push({
          id: `manual-${Date.now()}-${copy.length}`,
          arabicName: "",
          birthDate: "",
          notes: "",
          isReviewed: false,
          date: dateFrom,
          isCustomManual: true,
        });
      }
      copy[rowIndex] = {
        ...copy[rowIndex],
        [field]: value,
      };
      return copy;
    });
  };

  // Toggle employee review checkmark (✓) for a customer row
  const handleToggleRowReviewed = (rowIndex: number) => {
    if (isAmanFullScreenBlocked) return;
    setHasUnsavedChanges(true);

    setTableRows((prev) => {
      const copy = [...prev];
      while (copy.length <= rowIndex) {
        copy.push({
          id: `manual-${Date.now()}-${copy.length}`,
          arabicName: "",
          birthDate: "",
          notes: "",
          isReviewed: false,
          date: dateFrom,
          isCustomManual: true,
        });
      }
      copy[rowIndex] = {
        ...copy[rowIndex],
        isReviewed: !copy[rowIndex].isReviewed,
      };
      return copy;
    });
  };

  // Automatic LOCAL-ONLY save on any change in the movement sheet (never pushes to Google Sheets until Print / Final Save)
  useEffect(() => {
    if (!hasUnsavedChanges || isLoadingSheets || isInitialPostponedLoading || isSaving) return;

    const savedAtLabel = new Date().toLocaleTimeString("ar-EG", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    // 1. Immediate browser localStorage persistence so edits survive instant reload/close
    try {
      localStorage.setItem(
        localDraftKey,
        JSON.stringify({
          rows: tableRows,
          postponedList,
          savedAtLabel,
          updatedAt: Date.now(),
        })
      );
      setLocalAutoSavedAt(savedAtLabel);
    } catch (err) {
      console.warn("Local draft storage failed:", err);
    }

    // 2. Debounced local server database save (syncWithSheets: false — strictly NO Google Sheets sync)
    const timer = window.setTimeout(() => {
      const activeRowsToRecord = tableRows
        .filter((r) => r.arabicName && r.arabicName.trim().length > 0)
        .map((r, idx) => {
          const det = resolveAmanDetails(r, invoices, services, governmentFines);
          return {
            ...r,
            birthDate: formatCleanBirthDate(r.birthDate),
            notes: det.statusText,
            isReviewed: Boolean(r.isReviewed),
            serviceType: det.serviceType,
            hasFine: det.hasFine,
            fineName: det.fineName,
            fineAmount: det.fineAmount,
            fines: det.fines,
            index: idx + 1,
          };
        });

      saveLocalAmanReport(activeRowsToRecord, false, postponedList).catch((err) => {
        console.warn("Local auto-save to server DB notice:", err);
      });
    }, 450);

    return () => window.clearTimeout(timer);
  }, [
    tableRows,
    postponedList,
    hasUnsavedChanges,
    isLoadingSheets,
    isInitialPostponedLoading,
    isSaving,
    localDraftKey,
    invoices,
    services,
    governmentFines,
  ]);

  const handleCellBlur = (_rowIndex: number) => {
    // Auto-saved locally via effect above; Google Sheets sync happens on Print or Final Save.
  };

  // Dedicated Final Save to Google Sheets Handler (called automatically before Print or manually via Save button):
  const handleSaveAmanSheet = async (): Promise<boolean> => {
    setIsSaving(true);
    try {
      const activeRowsToRecord = tableRows
        .filter((r) => r.arabicName && r.arabicName.trim().length > 0)
        .map((r, idx) => {
          const det = resolveAmanDetails(r, invoices, services, governmentFines);
          return {
            ...r,
            birthDate: formatCleanBirthDate(r.birthDate),
            notes: det.statusText,
            isReviewed: Boolean(r.isReviewed),
            serviceType: det.serviceType,
            hasFine: det.hasFine,
            fineName: det.fineName,
            fineAmount: det.fineAmount,
            fines: det.fines,
            index: idx + 1,
          };
        });

      // 1. Save both active rows and postponed list in server database + sync flag
      await saveLocalAmanReport(activeRowsToRecord, true, postponedList);

      // 2. Final push to Google Sheets dedicated tab if webhook configured
      if (settings?.googleSheetWebhookUrl) {
        try {
          await syncAmanReportToGoogleSheets({
            dateFrom,
            dateTo,
            amanRows: activeRowsToRecord,
            webhookUrl: settings.googleSheetWebhookUrl,
          });
        } catch (syncErr: any) {
          console.warn("Aman Sheet direct push notice:", syncErr);
        }
      }

      try {
        localStorage.removeItem(localDraftKey);
      } catch {
        // ignore storage errors
      }
      setHasUnsavedChanges(false);
      setLocalAutoSavedAt(null);
      showSaveNotice(`تم الحفظ النهائي لكشف حركة مواطنين على جوجل شيت بنجاح (${activeRowsToRecord.length} عميل) 💾✅`);
      return true;
    } catch (err: any) {
      console.error("Save aman sheet failed:", err);
      showSaveNotice(`خطأ أثناء الحفظ النهائي لكشف حركة مواطنين: ${err.message} ⚠️`);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  // User explicit requirement:
  // "بالنسبة لشيت امان عايز زرار تحديث من شيت امان يجلب بياناتة من الفواتير نفسها علشان يعمل تحديث لو حصل تغيير بالفاتورة"
  const handleRefreshFromInvoices = async () => {
    setIsRefreshingFromInvoices(true);
    try {
      // 1. Fetch fresh invoices from the server to guarantee we have latest edits across all sessions
      let freshInvoices = invoices;
      try {
        const dbPayload = await fetchDB();
        if (dbPayload && Array.isArray(dbPayload.invoices) && dbPayload.invoices.length > 0) {
          freshInvoices = dbPayload.invoices;
        }
      } catch (err) {
        console.warn("Could not fetch fresh DB, falling back to props invoices:", err);
      }

      const fromYMD = normalizeDateToYMD(dateFrom);
      const toYMD = normalizeDateToYMD(dateTo);

      // 2. Extract customers with # passport services matching the date filter
      const invoiceAmanItems: AmanRowItem[] = [];
      const invoiceAmanMap = new Map<string, AmanRowItem>();

      freshInvoices.forEach((inv) => {
        const invYMD = normalizeDateToYMD(inv.date);
        if (fromYMD && toYMD && invYMD) {
          if (invYMD < fromYMD || invYMD > toYMD) return;
        }

        if (!Array.isArray(inv.customers)) return;

        inv.customers.forEach((cust, cIdx) => {
          if (!cust.services || !Array.isArray(cust.services)) return;

          const amanService = cust.services.find((s) => {
            const srvId = String(s.serviceId || "").trim();
            const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
            const fullName = matched?.name || srvId;
            return fullName.startsWith("#") && !fullName.startsWith("##");
          });

          if (amanService) {
            const srvId = String(amanService.serviceId || "").trim();
            const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
            const fullName = matched?.name || srvId;
            const isUrgent = fullName.includes("مستعجل") || fullName.includes("عاجل") || fullName.includes("سريع") || fullName.includes("فورى");
            const hasFine = !!(amanService.fineName && amanService.fineName.trim().length > 0) || !!(amanService.fineAmount && amanService.fineAmount > 0);

            let finePart = "";
            if (hasFine) {
              const cleanName = (amanService.fineName || "").trim() || "غرامة حكومية";
              finePart = cleanName.startsWith("غرامة") ? cleanName : `غرامة ${cleanName}`;
            }
            const noteText = finePart ? `${isUrgent ? "سريع" : "عادي"} - ${finePart}` : (isUrgent ? "سريع" : "عادي");

            const item: AmanRowItem = {
              id: `inv-${inv.invoiceId}-c-${cIdx}`,
              arabicName: cust.arabicName || "",
              birthDate: extractBirthDate(cust.birthDate, cust.nationalId),
              notes: noteText,
              date: inv.date,
              invoiceId: inv.invoiceId,
              customerIndex: cIdx,
              serviceType: isUrgent ? "سريع" : "عادي",
              hasFine,
              fineName: amanService.fineName || "",
              fineAmount: amanService.fineAmount || 0,
            };

            const key = `${inv.invoiceId}-${cIdx}`;
            invoiceAmanMap.set(key, item);
            invoiceAmanItems.push(item);
          }
        });
      });

      // 3. Merge: Update existing rows in tableRows that match invoices, keep manual rows, add any new invoices
      let updatedCount = 0;
      let newCount = 0;
      const matchedKeys = new Set<string>();

      const mergedRows: AmanRowItem[] = tableRows.map((row) => {
        if (row.invoiceId) {
          const key = `${row.invoiceId}-${row.customerIndex ?? 0}`;
          let fresh = invoiceAmanMap.get(key);

          // Fallback matching by invoiceId and trimmed arabicName if index shifted
          if (!fresh && row.arabicName) {
            fresh = invoiceAmanItems.find(
              (item) => item.invoiceId === row.invoiceId && item.arabicName.trim() === row.arabicName.trim()
            );
          }

          if (fresh) {
            matchedKeys.add(`${fresh.invoiceId}-${fresh.customerIndex ?? 0}`);
            updatedCount++;
            return {
              ...row,
              arabicName: fresh.arabicName,
              birthDate: fresh.birthDate,
              notes: fresh.notes,
              date: fresh.date,
              serviceType: fresh.serviceType,
              hasFine: fresh.hasFine,
              fineName: fresh.fineName,
              fineAmount: fresh.fineAmount,
            };
          }
        }
        return row;
      });

      // Append any invoice customers from the date range that aren't in tableRows yet
      invoiceAmanItems.forEach((item) => {
        const key = `${item.invoiceId}-${item.customerIndex ?? 0}`;
        if (!matchedKeys.has(key)) {
          const exists = mergedRows.some(
            (r) => r.invoiceId === item.invoiceId && (r.customerIndex === item.customerIndex || r.arabicName.trim() === item.arabicName.trim())
          );
          if (!exists) {
            mergedRows.push(item);
            newCount++;
          }
        }
      });

      // If tableRows was completely empty, populate with all items from invoices
      const finalRows = mergedRows.length > 0 ? mergedRows : invoiceAmanItems;
      const cleanedFinalRows = finalRows.map((r) => ({
        ...r,
        birthDate: formatCleanBirthDate(r.birthDate),
      }));

      setTableRows(cleanedFinalRows);

      // Save strictly locally (NO Google Sheets push until Print / Final Save)
      await saveLocalAmanReport(cleanedFinalRows, false, postponedList);

      setHasUnsavedChanges(true);
      showSaveNotice(
        `تم تحديث الكشف من الفواتير وحفظه محلياً بنجاح! 🔄 (${updatedCount} اسم تم تحديث بياناتهم${newCount > 0 ? `، و ${newCount} اسم جديد أُضيف للكشف` : ""}) — سيُحفظ على جوجل شيت عند الطباعة.`
      );
    } catch (err: any) {
      console.error("Refresh Aman from invoices failed:", err);
      showSaveNotice(`خطأ أثناء التحديث من الفواتير: ${err.message} ⚠️`);
    } finally {
      setIsRefreshingFromInvoices(false);
    }
  };

  // Add an empty row for quick entry
  const handleAddNewRow = () => {
    setTableRows((prev) => [
      ...prev,
      {
        id: `manual-new-${Date.now()}`,
        arabicName: "",
        birthDate: "",
        notes: "",
        date: dateFrom,
        isCustomManual: true,
      },
    ]);
    setHasUnsavedChanges(true);
    showSaveNotice("تمت إضافة سطر جديد للكشف. اكتب البيانات ثم اضغط 'حفظ التغييرات في كشف حركة مواطنين' 💾");
  };

  // User explicit requirement:
  // "فى كشف امان عند ترحيل اسم لا يتم نقلة فعليا من ورقة الشيت وترحيلة الى ورقة الاسماء المرحلة"
  // "عمود الملاحظات لا تضع به المهنة وفى حالة عدم وجود غرامات لا تكتب لا توجد غرامة حيث الطبيعى طالما مفيش غرامة لا يذكر لها اسم وتكتب فقط الغرامة فى حالة تواجدها"
  const handleCutRow = async (rowIndex: number) => {
    const row = displayRows[rowIndex];
    if (!row || !row.arabicName.trim()) {
      return;
    }

    const cutName = row.arabicName.trim();
    const cutBirthDate = formatCleanBirthDate(row.birthDate);
    const details = resolveAmanDetails(row, invoices, services, governmentFines);
    // Exact note text: NO profession, NO "لا توجد غرامة"
    const cutNotes = details.statusText;

    const newPostponedItem: AmanPostponedItem = {
      id: `postponed-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      arabicName: cutName,
      birthDate: cutBirthDate,
      notes: cutNotes,
      isReviewed: Boolean(row.isReviewed),
      originalDate: row.date || dateFrom || todayStr,
      postponedAt: new Date().toLocaleString("ar-EG"),
      invoiceId: row.invoiceId,
      serviceType: details.serviceType,
      fineName: details.fineName,
      fineAmount: details.fineAmount,
      status: "مؤجل",
    };

    const updatedPostponed = [newPostponedItem, ...postponedList];
    setPostponedList(updatedPostponed);

    // Remove this row completely from tableRows so all subsequent rows are shifted up!
    const newTableRows = [...tableRows];
    const matchIdx = newTableRows.findIndex(r => r.id === row.id || (r.arabicName?.trim() === cutName && r.birthDate === cutBirthDate));
    if (matchIdx !== -1) {
      newTableRows.splice(matchIdx, 1);
    } else if (rowIndex < newTableRows.length) {
      newTableRows.splice(rowIndex, 1);
    }
    setTableRows(newTableRows);

    setHasUnsavedChanges(true);
    showSaveNotice(`تم قص (${cutName}) ونقله للمؤجلين وحفظ التعديل محلياً تلقائياً ✂️ — سيُحفظ نهائياً على جوجل شيت عند الطباعة.`);
  };

  // Open direct Insert Customer from Invoices modal (search by invoice number, name, phone, national ID)
  const handleOpenInsertModal = (rowIndex: number | null) => {
    setTargetInsertRowIndex(rowIndex);
    setInvoiceSearchQuery("");
    setIsInvoiceInsertModalOpen(true);
    setTimeout(() => {
      invoiceSearchInputRef.current?.focus();
    }, 50);
  };

  const normalizeSearchDigits = (str: string) =>
    str
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

  const deriveBirthDateFromNid = (nid?: string): string => {
    const clean = normalizeSearchDigits(nid || "").replace(/\D/g, "");
    if (clean.length < 7) return "";
    const century = clean[0] === "2" ? 1900 : clean[0] === "3" ? 2000 : 0;
    if (!century) return "";
    const yy = parseInt(clean.slice(1, 3), 10);
    const mm = clean.slice(3, 5);
    const dd = clean.slice(5, 7);
    const m = parseInt(mm, 10);
    const d = parseInt(dd, 10);
    if (m < 1 || m > 12 || d < 1 || d > 31) return "";
    return `${century + yy}/${mm}/${dd}`;
  };

  type InvoiceInsertCandidate = {
    key: string;
    invoiceId: number;
    invoiceDate: string;
    customerIndex: number;
    arabicName: string;
    birthDate: string;
    phone: string;
    nationalId: string;
    serviceNames: string[];
    isPassportService: boolean;
    serviceType: "عادي" | "سريع";
    hasFine: boolean;
    fineName: string;
    fineAmount: number;
    fines: { name: string; amount: number }[];
    statusText: string;
    alreadyInSheet: boolean;
  };

  const allInvoiceCandidates = useMemo<InvoiceInsertCandidate[]>(() => {
    const sortedInvoices = [...invoices].sort((a, b) => (b.invoiceId || 0) - (a.invoiceId || 0));
    const list: InvoiceInsertCandidate[] = [];

    sortedInvoices.forEach((inv) => {
      const custs = Array.isArray(inv.customers) ? inv.customers : [];
      custs.forEach((cust, cIdx) => {
        const arabicName = (cust.arabicName || "").trim();
        if (!arabicName) return;

        const custServices = Array.isArray(cust.services) ? cust.services : [];
        const resolvedNames = custServices.map((s) => {
          const srvId = String(s.serviceId || "").trim();
          const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
          return (matched?.name || srvId).trim();
        }).filter(Boolean);

        const isPassportService = resolvedNames.some((n) => n.startsWith("#"));
        // Restrict Citizens Movement Sheet customer insertion strictly to passport services starting with #
        if (!isPassportService) return;
        const primaryService =
          resolvedNames.find((n) => n.startsWith("#") && !n.startsWith("##")) ||
          resolvedNames.find((n) => n.startsWith("##")) ||
          resolvedNames[0] ||
          "";
        const isUrgent =
          primaryService.includes("مستعجل") ||
          primaryService.includes("عاجل") ||
          primaryService.includes("سريع") ||
          primaryService.includes("فورى");
        const serviceType: "عادي" | "سريع" = isUrgent ? "سريع" : "عادي";

        const fines: { name: string; amount: number }[] = [];
        custServices.forEach((srvItem) => {
          if (Array.isArray(srvItem.fines) && srvItem.fines.length > 0) {
            srvItem.fines.forEach((f) => {
              if (f.name?.trim() || Number(f.amount) > 0) {
                fines.push({
                  name: (f.name || "حكومية").trim(),
                  amount: Number(f.amount) || 0,
                });
              }
            });
          } else if (srvItem.fineName?.trim() || Number(srvItem.fineAmount) > 0) {
            fines.push({
              name: (srvItem.fineName || "حكومية").trim(),
              amount: Number(srvItem.fineAmount) || 0,
            });
          }
        });

        const fineAmount = fines.reduce((sum, f) => sum + f.amount, 0);
        const fineName = fines.map((f) => f.name).join(" + ");
        const hasFine = fines.length > 0;

        const details = resolveAmanDetails(
          {
            arabicName,
            invoiceId: inv.invoiceId,
            customerIndex: cIdx,
            serviceType,
            hasFine,
            fineName,
            fineAmount,
            fines,
          },
          invoices,
          services,
          governmentFines
        );

        const cleanBd = formatCleanBirthDate(cust.birthDate) || deriveBirthDateFromNid(cust.nationalId);

        const alreadyInSheet = tableRows.some(
          (r) =>
            r.arabicName.trim().length > 0 &&
            ((r.invoiceId === inv.invoiceId &&
              (r.customerIndex === cIdx || r.arabicName.trim() === arabicName)) ||
              (r.arabicName.trim() === arabicName && formatCleanBirthDate(r.birthDate) === cleanBd && cleanBd !== ""))
        );

        list.push({
          key: `${inv.invoiceId}-${cIdx}`,
          invoiceId: inv.invoiceId,
          invoiceDate: normalizeDateToYMD(inv.date),
          customerIndex: cIdx,
          arabicName,
          birthDate: cleanBd,
          phone: (cust.phone || "").trim(),
          nationalId: (cust.nationalId || "").trim(),
          serviceNames: resolvedNames,
          isPassportService,
          serviceType: details.serviceType,
          hasFine: details.hasFine,
          fineName: details.fineName,
          fineAmount: details.fineAmount,
          fines: details.fines || fines,
          statusText: details.statusText,
          alreadyInSheet,
        });
      });
    });

    return list;
  }, [invoices, services, governmentFines, tableRows]);

  const filteredInvoiceCandidates = useMemo(() => {
    const rawQ = normalizeSearchDigits(invoiceSearchQuery).trim();
    if (!rawQ) {
      // Show latest passport-service (#) customers by default for instant access
      return allInvoiceCandidates.slice(0, 40);
    }

    const qLower = rawQ.toLowerCase();
    const numericQuery = rawQ.replace(/^#/, "").trim();
    const isPureNumber = /^\d+$/.test(numericQuery);

    const matched = allInvoiceCandidates.filter((c) => {
      const invStr = String(c.invoiceId);
      if (invStr === numericQuery || invStr.includes(numericQuery)) return true;
      if (c.arabicName.toLowerCase().includes(qLower)) return true;
      if (c.phone && c.phone.includes(numericQuery)) return true;
      if (c.nationalId && c.nationalId.includes(numericQuery)) return true;
      if (c.statusText.toLowerCase().includes(qLower)) return true;
      return false;
    });

    if (isPureNumber) {
      matched.sort((a, b) => {
        const aExact = String(a.invoiceId) === numericQuery ? 0 : String(a.invoiceId).startsWith(numericQuery) ? 1 : 2;
        const bExact = String(b.invoiceId) === numericQuery ? 0 : String(b.invoiceId).startsWith(numericQuery) ? 1 : 2;
        if (aExact !== bExact) return aExact - bExact;
        return b.invoiceId - a.invoiceId;
      });
    }

    return matched.slice(0, 60);
  }, [allInvoiceCandidates, invoiceSearchQuery]);

  const handleInsertInvoiceCustomers = (selectedList: InvoiceInsertCandidate[]) => {
    if (selectedList.length === 0) return;

    const newRows: AmanRowItem[] = selectedList.map((cand, idx) => ({
      id: `inv-${cand.invoiceId}-${cand.customerIndex}-${Date.now()}-${idx}`,
      arabicName: cand.arabicName,
      birthDate: cand.birthDate,
      notes: cand.statusText,
      date: cand.invoiceDate || dateFrom,
      invoiceId: cand.invoiceId,
      customerIndex: cand.customerIndex,
      serviceType: cand.serviceType,
      hasFine: cand.hasFine,
      fineName: cand.fineName,
      fineAmount: cand.fineAmount,
      fines: cand.fines.length > 0 ? cand.fines : undefined,
      isReviewed: false,
      isCustomManual: false,
    }));

    setTableRows((prev) => {
      const updated = [...prev];
      if (targetInsertRowIndex !== null && targetInsertRowIndex < updated.length) {
        if (newRows.length === 1 && !updated[targetInsertRowIndex].arabicName.trim()) {
          updated[targetInsertRowIndex] = newRows[0];
        } else {
          updated.splice(targetInsertRowIndex, 0, ...newRows);
        }
      } else {
        updated.push(...newRows);
      }
      return updated;
    });

    setIsInvoiceInsertModalOpen(false);
    setTargetInsertRowIndex(null);
    setHasUnsavedChanges(true);

    if (selectedList.length === 1) {
      const c = selectedList[0];
      showSaveNotice(
        `تم إدراج العميل (${c.arabicName}) من الفاتورة #${c.invoiceId} بحالته (${c.statusText}) في الكشف ✅`
      );
    } else {
      showSaveNotice(
        `تم إدراج (${selectedList.length}) عملاء من الفاتورة #${selectedList[0].invoiceId} مع كافة حالاتهم وغراماتهم في الكشف ✅`
      );
    }
  };

  const handleInsertPostponedItem = async (item: AmanPostponedItem) => {
    const rawType = (item.serviceType || "عادي").trim();
    const normalizedType = (rawType === "عاجل" || rawType === "مستعجل" || rawType === "سريع") ? "سريع" : "عادي";
    const details = {
      serviceType: normalizedType,
      fineName: item.fineName || "",
      fineAmount: item.fineAmount || 0,
      hasFine: !!(item.fineName || (item.fineAmount && item.fineAmount > 0)),
    };
    const cleanFineName = details.fineName;
    const fineLabel = details.hasFine
      ? (cleanFineName ? (cleanFineName.startsWith("غ") ? cleanFineName : `غ ${cleanFineName.replace(/^غرامة\s*/, "")}`) : "غ حكومية")
      : "";
    const noteText = fineLabel ? `${details.serviceType} - ${fineLabel}` : details.serviceType;

    const newRow: AmanRowItem = {
      id: `manual-${Date.now()}`,
      arabicName: item.arabicName,
      birthDate: formatCleanBirthDate(item.birthDate),
      notes: noteText,
      isReviewed: Boolean(item.isReviewed),
      date: dateFrom,
      invoiceId: item.invoiceId,
      serviceType: details.serviceType as any,
      fineName: details.fineName,
      fineAmount: details.fineAmount,
      hasFine: details.hasFine,
      isCustomManual: true,
    };

    let updatedRows = [...tableRows];
    if (targetInsertRowIndex !== null && targetInsertRowIndex < updatedRows.length) {
      if (!updatedRows[targetInsertRowIndex].arabicName.trim()) {
        updatedRows[targetInsertRowIndex] = newRow;
      } else {
        updatedRows.splice(targetInsertRowIndex, 0, newRow);
      }
    } else {
      updatedRows.push(newRow);
    }
    setTableRows(updatedRows);

    let updatedPostponed = postponedList;
    if (deleteAfterInsert) {
      updatedPostponed = postponedList.filter((p) => p.id !== item.id);
      setPostponedList(updatedPostponed);
    }

    setIsPostponedModalOpen(false);
    setTargetInsertRowIndex(null);

    setHasUnsavedChanges(true);
    showSaveNotice(`تم استرجاع وإدراج (${item.arabicName}) وحفظ التعديل محلياً تلقائياً 📥 — سيُحفظ نهائياً على جوجل شيت عند الطباعة.`);
  };

  const handleDeletePostponedItem = async (id: string, name: string) => {
    if (!window.confirm(`هل أنت متأكد من حذف (${name}) نهائياً من ورقة الأسماء المرحلة؟`)) return;
    const updated = postponedList.filter((p) => p.id !== id);
    setPostponedList(updated);
    try {
      await deletePostponedAmanName(id);
      if (settings?.googleSheetWebhookUrl) {
        syncPostponedAmanToGoogleSheets(updated, settings.googleSheetWebhookUrl).catch(() => {});
      }
      showSaveNotice(`تم حذف (${name}) من ورقة الأسماء المرحلة وتحديث الشيت`);
    } catch (err) {
      console.warn("Error deleting postponed item:", err);
    }
  };

  const handleRefreshPostponedFromSheets = async () => {
    setIsLoadingPostponed(true);
    try {
      const res = await pullPostponedAmanFromGoogleSheets(settings?.googleSheetWebhookUrl);
      if (res && Array.isArray(res.postponedRows)) {
        setPostponedList(res.postponedRows);
        showSaveNotice(`تم جلب وتحديث ${res.postponedRows.length} اسماً مرحلاً من جوجل شيت 📑📥`);
      }
    } catch (err: any) {
      console.warn("Error pulling postponed items:", err);
      showSaveNotice(`تعذر جلب البيانات من جوجل شيت: ${err.message}`);
    } finally {
      setIsLoadingPostponed(false);
    }
  };

  const handleExportPostponedToExcel = () => {
    if (postponedList.length === 0) {
      alert("لا توجد أسماء مرحلة لتصديرها.");
      return;
    }
    let csvContent = "\ufeff";
    csvContent += "قسم جوازات طنطا - قائمة الأسماء المرحلة مؤقتاً من كشف حركة مواطنين\r\n";
    csvContent += `تاريخ التصدير: ${new Date().toLocaleDateString("ar-EG")}\r\n\r\n`;
    csvContent += "م,الاسم,تاريخ الميلاد,الملاحظات,تاريخ الكشف الأصلي,وقت الترحيل,رقم الفاتورة,الحالة,حالة المراجعة\r\n";

    postponedList.forEach((item, idx) => {
      csvContent += `"${idx + 1}","${(item.arabicName || "").replace(/"/g, '""')}","${item.birthDate || ""}","${(item.notes || "").replace(/"/g, '""')}","${item.originalDate || ""}","${item.postponedAt || ""}","${item.invoiceId || ""}","${item.status || "مؤجل"}","${item.isReviewed ? "تمت المراجعة" : "لم تُراجع"}"\r\n`;
    });

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `الأسماء_المرحلة_حركة_مواطنين_${todayStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Helper to format name with sequence number directly prefixed: e.g. "1- محمد شريف"
  // User explicit requirement: "بالنسبة لعامود مسلسل لا داعى منه ممكن الاستغناء عنة بكتابة العدد قبل الاسم مباشرة كمثال 1- محمد شريف ، توفيرا فى عرض الخلايا لاعطاء المساحة كافية"
  const formatNameWithNumber = (name: string, num: number): string => {
    const trimmed = (name || "").trim();
    if (!trimmed) return `${num}- `;
    const prefixRegex = new RegExp(`^${num}\\s*[\\-\\.]\\s*`, "i");
    if (prefixRegex.test(trimmed)) {
      return trimmed;
    }
    return `${num}- ${trimmed}`;
  };

  // Excel Export to CSV with columns (الاسم, تاريخ الميلاد, الملاحظات, حالة المراجعة)
  const handleExportToExcel = () => {
    const activeRows = displayRows.filter((c) => c.arabicName.trim().length > 0);
    if (activeRows.length === 0) {
      alert("لا توجد بيانات لتصديرها للفترة المحددة.");
      return;
    }

    const todayDisplay = dateFrom === dateTo ? dateFrom : `من ${dateFrom} إلى ${dateTo}`;

    // Prepare CSV content with Arabic UTF-8 BOM
    let csvContent = "\ufeff";
    csvContent += "قسم جوازات طنطا - كشف حركة التابع للخدمات الجماهيرية\r\n";
    csvContent += `التاريخ: ${todayDisplay}\r\n\r\n`;
    csvContent += "الاسم,تاريخ الميلاد,الملاحظات,حالة المراجعة\r\n";

    activeRows.forEach((cust, idx) => {
      const cleanName = cust.arabicName.replace(/,/g, " ");
      const formattedName = formatNameWithNumber(cleanName, idx + 1);
      const noteInfo = resolveAmanDetails(cust, invoices, services, governmentFines);
      const fullNote = noteInfo.statusText;
      const reviewLabel = cust.isReviewed ? "تمت المراجعة ✓" : "لم تُراجع";
      csvContent += `"${formattedName}","${cust.birthDate || ""}","${(fullNote || "").replace(/"/g, '""')}","${reviewLabel}"\r\n`;
    });

    csvContent += "\r\n,,,توقيع رئيس القسم\r\n";

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `كشف_حركة_الخدمات_الجماهيرية_${dateFrom}_${dateTo}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Canvas ref for exact measurement of text length in centimeters
  const measurementCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Dynamic font sizing for customer name:
  // User explicit requirement: "في حال تجاوز طول الاسم مقاس 10 سم، يبدأ التقليل التدريجي التلقائي بحيث يتضمن المقاس 10 سم الاسم بالكامل دون أي اقتطاع أو خروج عن الخلية"
  // Keep font size at default official 20px up to 10.0cm; start reducing only after strictly exceeding 10.0cm so the entire name fits within 10.0cm
  const getNameFontSize = (name: string): string => {
    if (!name || !name.trim()) return "20px";
    const clean = name.trim();

    // 1. Precise measurement via HTML Canvas (1cm = 37.79527559px at 96 DPI)
    if (typeof document !== "undefined") {
      try {
        if (!measurementCanvasRef.current) {
          measurementCanvasRef.current = document.createElement("canvas");
        }
        const ctx = measurementCanvasRef.current.getContext("2d");
        if (ctx) {
          ctx.font = "bold 20px 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif";
          const metrics = ctx.measureText(clean);
          const widthInCm = metrics.width / 37.79527559;

          // Do NOT reduce font size until length strictly exceeds 10.0 cm
          if (widthInCm <= 10.0) {
            return "20px";
          }
          // Proportionally scale down font size so the entire text fits within 10.0 cm
          const scaledSize = Math.max(11, Math.floor((10.0 / widthInCm) * 20 * 10) / 10);
          return `${scaledSize}px`;
        }
      } catch (e) {
        // Fallback below
      }
    }

    // 2. Character length fallback: at 20px Cairo bold, ~36 characters correspond to 10.0cm
    const len = clean.length;
    if (len <= 36) return "20px";
    const scaledSize = Math.max(11, Math.floor((36 / len) * 20 * 10) / 10);
    return `${scaledSize}px`;
  };

  // Always perform final save to Google Sheets FIRST whenever Print is clicked
  const handleOpenPrintModal = async () => {
    if (isSaving) return;
    const saved = await handleSaveAmanSheet();
    if (!saved) return;
    setIsPrintDateModalOpen(true);
  };

  const handleConfirmPrint = async (mode: "today" | "custom", customDateValue?: string) => {
    if (isSaving) return;
    if (hasUnsavedChanges) {
      const saved = await handleSaveAmanSheet();
      if (!saved) return;
    }

    let headerValue = todayStr.replace(/-/g, "/");
    if (mode === "custom") {
      const selected = customDateValue || customPrintDate || todayStr;
      headerValue = selected.replace(/-/g, "/");
    } else {
      headerValue = todayStr.replace(/-/g, "/");
    }

    setSelectedPrintDateHeader(headerValue);
    setIsPrintDateModalOpen(false);

    // Give React a tick to update DOM with selectedPrintDateHeader
    setTimeout(() => {
      executePrint();
    }, 150);
  };

  // Direct print of the styled A4 pages
  const executePrint = () => {
    const printContent = reportPrintRef.current?.innerHTML;
    if (!printContent) return;

    // Create a temporary print container
    const printDiv = document.createElement("div");
    printDiv.id = "print-container-dynamic";
    printDiv.innerHTML = `
      <div style="direction: rtl; text-align: right; width: 100%; font-family: 'Cairo', sans-serif !important; background: white !important;">
        ${printContent}
      </div>
    `;

    // Add custom stylesheet specifically for dynamic A4 printing
    const style = document.createElement("style");
    style.id = "print-stylesheet-dynamic";
    style.innerHTML = `
      @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@700;800&display=swap');
      @page {
        size: A4 portrait;
        margin: 5mm 8mm;
      }
      @media print {
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          background: white !important;
          font-family: 'Cairo', sans-serif !important;
        }
        body > *:not(#print-container-dynamic) {
          display: none !important;
        }
        #print-container-dynamic {
          display: block !important;
          width: 100% !important;
          margin: 0 !important;
          padding: 0 !important;
          background: white !important;
          color: black !important;
          direction: rtl !important;
          text-align: right !important;
          font-family: 'Cairo', sans-serif !important;
        }
        .a4-print-page {
          page-break-after: always !important;
          break-after: page !important;
          box-shadow: none !important;
          border: none !important;
          background: white !important;
          width: 100% !important;
          max-height: 285mm !important;
          height: 285mm !important;
          display: flex !important;
          flex-direction: column !important;
          justify-content: space-between !important;
          box-sizing: border-box !important;
          margin: 0 !important;
          padding: 2mm 0 !important;
          overflow: hidden !important;
          font-family: 'Cairo', sans-serif !important;
        }
        .a4-print-page:last-child {
          page-break-after: avoid !important;
          break-after: avoid !important;
        }
        table {
          border-collapse: collapse !important;
          width: 100% !important;
          border: 2px solid black !important;
          font-family: 'Cairo', sans-serif !important;
        }
        tr {
          height: 7.1mm !important;
          max-height: 7.1mm !important;
          box-sizing: border-box !important;
        }
        th, td {
          border: 1px solid black !important;
          padding: 0 4px !important;
          font-family: 'Cairo', sans-serif !important;
          font-weight: 700 !important;
          line-height: 1.1 !important;
          vertical-align: middle !important;
        }
        .notes-light-gray {
          color: #9ca3af !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
          font-weight: 600 !important;
          font-size: 12.5px !important;
        }
        .print\\:hidden {
          display: none !important;
        }
        .print\\:inline-flex {
          display: inline-flex !important;
        }
        .print-full-width {
          width: 100% !important;
        }
        .print\\:inline-block {
          display: inline-block !important;
        }
        input {
          border: none !important;
          outline: none !important;
          background: transparent !important;
          box-shadow: none !important;
          padding: 0 !important;
          font-family: 'Cairo', sans-serif !important;
          font-weight: 700 !important;
          color: black !important;
          width: 100% !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        input::placeholder {
          color: transparent !important;
        }
        * {
          font-family: 'Cairo', sans-serif !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
      }
    `;

    document.head.appendChild(style);
    document.body.appendChild(printDiv);

    // Call native window print directly on the current window
    window.print();

    // Clean up elements after standard delay
    setTimeout(() => {
      if (document.body.contains(printDiv)) {
        document.body.removeChild(printDiv);
      }
      if (document.head.contains(style)) {
        document.head.removeChild(style);
      }
    }, 1000);
  };

  // Header display string based on chosen dates
  const headerDateDisplay = dateFrom === dateTo ? dateFrom : `من ${dateFrom} إلى ${dateTo}`;

  // Count active non-empty names
  const activeCount = displayRows.filter((r) => r.arabicName.trim().length > 0).length;

  // Aman pricing from Settings (User requirement: يأخذ قيمة العادي وقيمة العاجل من الإعدادات وباقي الغرامات تضرب في قيمتها المسجلة في بند الغرامات)
  const normalPrice = typeof settings?.amanNormalPrice === "number" && settings.amanNormalPrice > 0 
    ? settings.amanNormalPrice 
    : 1200;
  const urgentPrice = typeof settings?.amanUrgentPrice === "number" && settings.amanUrgentPrice > 0 
    ? settings.amanUrgentPrice 
    : 1400;

  // Breakdown statistics for each printed page
  const pageStats = useMemo(() => {
    return Array.from({ length: totalPages }).map((_, pageIdx) => {
      const startIdx = pageIdx * ROWS_PER_PAGE;
      const pageCustomers = displayRows.slice(startIdx, startIdx + ROWS_PER_PAGE);
      return computeAmanDetailedStats(pageCustomers, invoices, services, governmentFines, normalPrice, urgentPrice);
    });
  }, [totalPages, displayRows, invoices, services, governmentFines, normalPrice, urgentPrice]);

  // Overall report statistics across all pages
  const overallStats = useMemo(() => {
    return computeAmanDetailedStats(displayRows, invoices, services, governmentFines, normalPrice, urgentPrice);
  }, [displayRows, invoices, services, governmentFines, normalPrice, urgentPrice]);

  // User explicit requirement:
  // "عايز اعمل مخزون للاستمارت يعنى مكان اسجل فية عدد الاستمارات المخزنة استمارات العاجل عددها واستمارات العادى عددها وامكانية اضافة استمارات اضافية يوميا علشان كل يوم بنستلم استمارات جديدة
  // وسطر تفصيلة الكشف اللى فى نهاية الكشف عايز يضاف سطر تحتة يوضح المخزون الحالى المتبقى لدينا استمارات عاجل كذا عادى كذا لان فواتير الجوازات التى تبتدى بعلامة # الموجودة بكشف امان سيتم خصم عدد المستخدم من مخزون الاستمارات كلا على حسب العادى والعاجل"
  const formsStockStats = useMemo(() => {
    const stockConfig = settings?.passportFormsStock || { normalTotalReceived: 0, urgentTotalReceived: 0 };
    const normalReceived = Number(stockConfig.normalTotalReceived) || 0;
    const urgentReceived = Number(stockConfig.urgentTotalReceived) || 0;

    // 1. Used count in the CURRENT displayed Aman report sheet (date filter)
    const reportNormalUsed = overallStats.normalCount;
    const reportUrgentUsed = overallStats.urgentCount;

    // 2. Cumulative ALL passport operations executed across all invoices in the system (#)
    let allNormalUsed = 0;
    let allUrgentUsed = 0;
    const countedInvoicesSet = new Set<number>();

    if (Array.isArray(invoices)) {
      invoices.forEach((inv) => {
        if (!inv || !Array.isArray(inv.customers)) return;
        countedInvoicesSet.add(inv.invoiceId);
        inv.customers.forEach((cust) => {
          if (!cust || !Array.isArray(cust.services)) return;
          cust.services.forEach((s) => {
            const srvId = String(s.serviceId || "").trim();
            const matched = services.find((srv) => srv.id === srvId || srv.name === srvId);
            const fullName = matched?.name || srvId;
            if (fullName.startsWith("#") && !fullName.startsWith("##")) {
              const isUrgent = fullName.includes("مستعجل") || fullName.includes("عاجل") || fullName.includes("سريع") || fullName.includes("فورى");
              const qty = Number(s.quantity) || 1;
              if (isUrgent) {
                allUrgentUsed += qty;
              } else {
                allNormalUsed += qty;
              }
            }
          });
        });
      });
    }

    // 3. Plus any custom/manual rows in tableRows that were added directly or loaded from sheet without an invoiceId
    if (Array.isArray(tableRows)) {
      tableRows.forEach((r) => {
        if (!r.arabicName || !r.arabicName.trim()) return;
        if (r.invoiceId && countedInvoicesSet.has(r.invoiceId)) return; // Avoid double counting
        const details = resolveAmanDetails(r, invoices, services, governmentFines);
        if (details.serviceType === "سريع" || (details.serviceType as any) === "عاجل" || (details.serviceType as any) === "مستعجل") {
          allUrgentUsed += 1;
        } else {
          allNormalUsed += 1;
        }
      });
    }

    // Cumulative remaining stock:
    const normalRemaining = normalReceived > 0 ? normalReceived - allNormalUsed : (allNormalUsed > 0 ? -allNormalUsed : 0);
    const urgentRemaining = urgentReceived > 0 ? urgentReceived - allUrgentUsed : (allUrgentUsed > 0 ? -allUrgentUsed : 0);

    return {
      normalReceived,
      urgentReceived,
      reportNormalUsed,
      reportUrgentUsed,
      allNormalUsed,
      allUrgentUsed,
      normalUsed: allNormalUsed,
      urgentUsed: allUrgentUsed,
      normalRemaining,
      urgentRemaining,
      isConfigured: normalReceived > 0 || urgentReceived > 0,
    };
  }, [settings?.passportFormsStock, overallStats.normalCount, overallStats.urgentCount, invoices, services, tableRows, governmentFines]);

  // Handler to add or adjust (including negative correction) forms stock directly from Aman Report
  const handleSaveStockFromAman = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const addN = parseInt(stockAddNormalInput, 10) || 0;
    const addU = parseInt(stockAddUrgentInput, 10) || 0;
    if (addN === 0 && addU === 0) return;

    setStockModalLoading(true);
    setStockModalFeedback("");
    try {
      const currentStock = settings?.passportFormsStock || {
        normalTotalReceived: 0,
        urgentTotalReceived: 0,
        logs: [],
      };
      const prevNormal = Number(currentStock.normalTotalReceived) || 0;
      const prevUrgent = Number(currentStock.urgentTotalReceived) || 0;
      const nextNormal = Math.max(0, prevNormal + addN);
      const nextUrgent = Math.max(0, prevUrgent + addU);
      const deltaN = nextNormal - prevNormal;
      const deltaU = nextUrgent - prevUrgent;

      if (deltaN === 0 && deltaU === 0) {
        setStockModalFeedback("المخزون المستلم يساوي صفر بالفعل ولا يمكن إنقاصه أكثر.");
        setStockModalLoading(false);
        return;
      }

      const today = new Date().toISOString().split("T")[0];
      const newLog = {
        id: `stock-log-${Date.now()}`,
        date: today,
        normalAdded: deltaN,
        urgentAdded: deltaU,
        notes: stockAddNotesInput.trim() || (deltaN < 0 || deltaU < 0 ? "تصحيح وخصم كمية" : undefined),
      };
      const updatedStock = {
        normalTotalReceived: nextNormal,
        urgentTotalReceived: nextUrgent,
        logs: [newLog, ...(currentStock.logs || [])],
      };

      const payload: AppSettings = {
        ...settings,
        headerText: settings?.headerText || "",
        footerText: settings?.footerText || "",
        welcomeMessage: settings?.welcomeMessage || "",
        readyMessage: settings?.readyMessage || "",
        passportFormsStock: updatedStock,
      };

      const result = await updateSettingsOnServer(payload);
      if (onSettingsUpdated) {
        onSettingsUpdated(result);
      }
      setStockModalFeedback(
        deltaN < 0 || deltaU < 0
          ? "تم تصحيح وتعديل عدد الاستمارات المستلمة في المخزون بنجاح! 📦✅"
          : "تم تسجيل استلام الاستمارات بنجاح وتحديث رصيد المخزون! 📦✅"
      );
      setStockAddNormalInput("");
      setStockAddUrgentInput("");
      setStockAddNotesInput("");
      setTimeout(() => {
        setStockModalFeedback("");
        setIsStockModalOpen(false);
      }, 2200);
    } catch (err: any) {
      alert("حدث خطأ أثناء حفظ رصيد الاستمارات: " + err.message);
    } finally {
      setStockModalLoading(false);
    }
  };

  return (
    <div className="space-y-6 font-cairo">
      {/* Full-Screen Blocking Wait Overlay during Data Fetching or Saving */}
      {isAmanFullScreenBlocked && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-live="assertive"
          className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl shadow-2xl border-2 border-slate-200 max-w-md w-full p-7 text-center space-y-4">
            <div className={`w-20 h-20 mx-auto rounded-2xl flex items-center justify-center shadow-inner ${
              isSaving
                ? "bg-emerald-50 border-2 border-emerald-200 text-emerald-600"
                : "bg-indigo-50 border-2 border-indigo-200 text-indigo-600"
            }`}>
              <RefreshCw className="w-10 h-10 animate-spin" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xl font-black text-slate-950">
                {isSaving
                  ? "جاري حفظ التغييرات في كشف حركة مواطنين..."
                  : isRefreshingFromInvoices
                    ? "جاري تحديث بيانات كشف حركة مواطنين من الفواتير..."
                    : "جاري جلب وتحميل بيانات كشف حركة مواطنين..."}
              </h3>
              <p className="text-sm font-bold text-slate-700 leading-relaxed">
                {isSaving
                  ? "يرجى الانتظار وعدم إغلاق الصفحة أو التعديل في الجدول لحين اكتمال الحفظ والمزامنة بالكامل."
                  : "يرجى الانتظار لحين اكتمال تحميل جميع البيانات بالكامل. لا يُسمح بالتعديل في الجدول أثناء الجلب."}
              </p>
            </div>

            <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold ${
              isSaving
                ? "bg-emerald-100 text-emerald-900"
                : "bg-amber-100 text-amber-950"
            }`}>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{isSaving ? "يرجى الانتظار لحظات حتى تأكيد الحفظ" : "الجدول مقفل مؤقتاً لحين اكتمال التحميل"}</span>
            </div>
          </div>
        </div>
      )}
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">كشف حركة التابع للخدمات الجماهيرية (قسم جوازات طنطا)</h2>
          <p className="text-xs text-slate-500 mt-1">
            كشف رسمي يستوعب 35 صفاً لكل ورقة A4. يتم جلب وتحميل البيانات مباشرة من جوجل شيت، والتسجيل المباشر على الداتا شيت دون تخزين محلي.
          </p>
        </div>

        {/* Real-time Save & Sheet Status badge */}
        {(saveStatus || isSaving || isLoadingSheets || sheetFetchError) && (
          <div className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold shadow-xs animate-fade-in self-start md:self-auto border ${
            sheetFetchError 
              ? "bg-amber-50 border-amber-200 text-amber-800" 
              : "bg-emerald-50 border-emerald-200 text-emerald-800"
          }`}>
            {isSaving || isLoadingSheets ? (
              <RefreshCw className="w-4 h-4 text-emerald-600 animate-spin" />
            ) : sheetFetchError ? (
              <AlertCircle className="w-4 h-4 text-amber-600" />
            ) : (
              <Check className="w-4 h-4 text-emerald-600" />
            )}
            <span>
              {saveStatus || 
               (isLoadingSheets 
                 ? "جاري تحميل البيانات من جوجل شيت..." 
                 : isSaving 
                   ? "جاري التسجيل على الداتا شيت مباشرة..." 
                   : sheetFetchError)}
            </span>
          </div>
        )}
      </div>

      {/* LARGE Attention-Grabbing Language Mismatch Alert Banner */}
      {hasEnglishInRows && (
        <>
          {/* Top Page Banner */}
          <div className="bg-amber-500 border-4 border-amber-700 text-slate-950 p-5 rounded-3xl shadow-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-pulse font-cairo">
            <div className="flex items-center gap-3.5">
              <div className="p-3 bg-amber-700 text-white rounded-2xl shrink-0 shadow-md">
                <AlertTriangle className="w-8 h-8 animate-bounce" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-lg sm:text-xl font-black text-slate-950">
                    ⚠️ تنبيه لفت نظر: تم إدخال حروف إنجليزية في خانة الاسم المخصصة للعربية!
                  </h4>
                  <span className="flex items-center gap-1 bg-amber-950 text-amber-200 text-xs font-black px-2.5 py-1 rounded-xl shrink-0">
                    <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                    <span>صوت تنبيه</span>
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-amber-950 font-bold mt-1">
                  يرجى تحويل لغة لوحة المفاتيح إلى العربية بالضغط على (Alt + Shift) وإعادة تصحيح الاسم.
                </p>
              </div>
            </div>
            <span className="font-mono font-black text-xs sm:text-sm bg-amber-950 text-white px-3.5 py-2 rounded-2xl shadow-md shrink-0 self-start sm:self-auto">
              الأسطر المتأثرة: {englishRowsIndices.join("، ")}
            </span>
          </div>

          {/* Fixed LARGE Floating Alert Banner always in viewport when scrolled */}
          <div className="fixed top-5 left-1/2 -translate-x-1/2 z-50 w-[95%] max-w-2xl bg-amber-500 border-4 border-amber-700 text-slate-950 rounded-3xl p-5 sm:p-6 shadow-2xl animate-bounce font-cairo">
            <div className="flex items-start gap-4">
              <div className="p-3.5 bg-amber-700 text-white rounded-2xl shrink-0 shadow-lg">
                <AlertTriangle className="w-9 h-9 sm:w-11 sm:h-11 animate-pulse" />
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xl sm:text-2xl font-black text-slate-950">
                    ⚠️ تنبيه لفت نظر: لغة لوحة المفاتيح غير صحيحة!
                  </h3>
                  <span className="flex items-center gap-1.5 bg-amber-950 text-amber-200 text-xs font-black px-3 py-1.5 rounded-xl shadow-xs shrink-0">
                    <Volume2 className="w-4 h-4 text-amber-400 animate-pulse" />
                    <span>صوت تنبيه</span>
                  </span>
                </div>
                <p className="text-sm sm:text-base font-extrabold text-amber-950 mt-2 leading-relaxed">
                  تم إدخال حروف باللغة <span className="underline decoration-2 decoration-red-700 font-black">الإنجليزية</span> في خانة الاسم العربي (الأسطر: {englishRowsIndices.join("، ")}) بكشف حركة مواطنين!
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2.5 bg-amber-600/35 p-3 rounded-2xl border border-amber-600/50">
                  <span className="text-xs sm:text-sm font-black text-slate-950">
                    اضغط الآن على اختصار لوحة المفاتيح للتحويل:
                  </span>
                  <div className="flex items-center gap-1.5 font-mono font-black text-xs sm:text-sm">
                    <kbd className="px-3 py-1 bg-white text-slate-900 rounded-xl shadow-md border border-slate-300 text-sm font-bold">Alt</kbd>
                    <span className="text-slate-900 font-black">+</span>
                    <kbd className="px-3 py-1 bg-white text-slate-900 rounded-xl shadow-md border border-slate-300 text-sm font-bold">Shift</kbd>
                  </div>
                  <span className="text-xs sm:text-sm font-black text-amber-950 bg-amber-400/90 px-3 py-1 rounded-xl">
                    ⬅️ التحويل إلى العربية
                  </span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Date Filter & Action Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-xs space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          
          {/* Date range pickers (From - To) */}
          <div className="flex items-center gap-3 flex-wrap">
            <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl shrink-0">
              <Filter className="w-5 h-5" />
            </div>

            {/* From Date */}
            <div className="space-y-0.5">
              <label className="text-[11px] font-bold text-slate-700 block">من تاريخ:</label>
              <input 
                type="date" 
                value={dateFrom} 
                onChange={(e) => setDateFrom(e.target.value)} 
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono font-bold focus:bg-white focus:ring-1 focus:ring-blue-500"
              />
            </div>

            {/* To Date */}
            <div className="space-y-0.5">
              <label className="text-[11px] font-bold text-slate-700 block">إلى تاريخ:</label>
              <input 
                type="date" 
                value={dateTo} 
                onChange={(e) => setDateTo(e.target.value)} 
                className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-mono font-bold focus:bg-white focus:ring-1 focus:ring-blue-500"
              />
            </div>

            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 pt-4 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setDateFrom(todayStr);
                  setDateTo(todayStr);
                }}
                className={`px-2.5 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                  dateFrom === todayStr && dateTo === todayStr
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                اليوم
              </button>

              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 1);
                  const yStr = d.toISOString().split("T")[0];
                  setDateFrom(yStr);
                  setDateTo(yStr);
                }}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                أمس
              </button>

              <button
                type="button"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() - 6);
                  setDateFrom(d.toISOString().split("T")[0]);
                  setDateTo(todayStr);
                }}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                آخر 7 أيام
              </button>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Dedicated Final Save to Google Sheets Button */}
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSaveAmanSheet}
              className={`px-4 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-xs ${
                hasUnsavedChanges
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-400 shadow-md"
                  : "bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300"
              }`}
              title="حفظ نهائي ورفع التعديلات إلى جوجل شيت الآن (التعديلات محفوظة محلياً تلقائياً)"
            >
              <Save className={`w-4 h-4 ${isSaving ? "animate-spin text-emerald-300" : ""}`} />
              <span>{isSaving ? "جاري الحفظ على جوجل شيت..." : "حفظ نهائي على جوجل شيت 💾"}</span>
              {hasUnsavedChanges && (
                <span className="bg-amber-300 text-amber-950 px-1.5 py-0.5 rounded-full text-[10px] font-black">
                  محفوظ محلياً{localAutoSavedAt ? ` ${localAutoSavedAt}` : ""}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleAddNewRow}
              className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              title="إضافة سطر جديد للكتابة في الكشف"
            >
              <Plus className="w-4 h-4" />
              إضافة سطر جديد ➕
            </button>

            <button
              type="button"
              onClick={() => handleOpenInsertModal(null)}
              className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              title="البحث برقم الفاتورة أو اسم العميل لإدراجه في كشف حركة مواطنين بكل حالاته وغراماته"
            >
              <FolderInput className="w-4 h-4" />
              <span>إدراج عميل من الفواتير</span>
            </button>

            <button
              type="button"
              onClick={() => setIsStockModalOpen(true)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs ${
                !formsStockStats.isConfigured
                  ? "bg-amber-600 hover:bg-amber-700 text-white"
                  : "bg-slate-800 hover:bg-slate-700 text-white"
              }`}
              title="تسجيل رصيد الاستمارات العادية والسريعة الواردة بالمكتب"
            >
              <Package className="w-4 h-4 text-amber-300" />
              <span>{formsStockStats.isConfigured ? "استمارات واردة 📦" : "تسجيل رصيد الاستمارات 📦"}</span>
            </button>

            {/* User requirement: اختيار تاريخ الطباعة يدوياً ليظهر مباشرة أعلى الكشف بدون مكان فاضي للكتابة باليد */}
            <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs shadow-xs">
              <span className="font-bold text-slate-700 whitespace-nowrap">📅 تاريخ الطباعة:</span>
              <input 
                type="date"
                value={customPrintDate}
                onChange={(e) => {
                  setCustomPrintDate(e.target.value);
                  setSelectedPrintDateHeader(e.target.value.replace(/-/g, "/"));
                }}
                className="bg-transparent border-0 p-0 text-xs font-mono font-bold text-blue-900 focus:outline-none cursor-pointer"
                title="تحديد التاريخ المراد ظهوره في أعلى كشف حركة مواطنين المطبوع"
              />
            </div>

            <button
              type="button"
              disabled={isSaving}
              onClick={handleOpenPrintModal}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer"
              title="سيتم الحفظ النهائي على جوجل شيت أولاً ثم فتح نافذة الطباعة"
            >
              <Printer className="w-4 h-4" />
              {isSaving ? "جاري الحفظ النهائي..." : "حفظ على جوجل شيت وطباعة A4 (35 صف)"}
            </button>
          </div>

        </div>

        {/* Tip & hint note */}
        <div className="bg-blue-50/70 border border-blue-100 rounded-xl px-3.5 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-blue-900">
          <div className="flex items-center gap-2">
            <span className="font-bold">💡 الحفظ التلقائي المحلي والطباعة:</span>
            <span>
              أي تعديل في الكشف يُحفظ تلقائياً بشكل محلي (بدون إرسال لجوجل شيت)، وعند الضغط على «طباعة» يتم الحفظ النهائي على جوجل شيت أولاً قبل الطباعة.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {(() => {
              const reviewedCount = tableRows.filter(
                (r) => r.arabicName && r.arabicName.trim().length > 0 && r.isReviewed
              ).length;
              return (
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded-md text-[11px] border ${
                    activeCount > 0 && reviewedCount === activeCount
                      ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                      : "bg-white text-slate-800 border-slate-200"
                  }`}
                >
                  تمت مراجعتهم: {reviewedCount} / {activeCount} ✓
                </span>
              );
            })()}
            <span className="font-mono font-bold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-md text-[11px]">
              المسجلين حالياً: {activeCount} عميل
            </span>
          </div>
        </div>
      </div>

      {/* Screen Preview & Printable Canvas */}
      <div className="bg-slate-100/70 rounded-2xl border border-slate-200 p-2 sm:p-3.5 overflow-x-auto">
        {/* Report Print Canvas for Iframe / Native Print */}
        <div ref={reportPrintRef} className="mx-auto text-black overflow-x-auto pb-4">
          {Array.from({ length: totalPages }).map((_, pageIdx) => {
            const startIdx = pageIdx * ROWS_PER_PAGE;
            const pageCustomers = displayRows.slice(startIdx, startIdx + ROWS_PER_PAGE);

            return (
              <div 
                key={pageIdx} 
                className="a4-print-page bg-white border border-slate-300 shadow-md mx-auto mb-8 last:mb-0 text-black flex flex-col justify-between"
                style={{ 
                  width: "234mm", 
                  height: "297mm", 
                  maxHeight: "297mm",
                  padding: "5mm 8mm",
                  boxSizing: "border-box",
                  fontFamily: "'Cairo', sans-serif" 
                }}
              >
                <div>
                  {/* Header Banner - Single Line Layout (بداية الصف: قسم جوازات طنطا | وسط الصف: كشف حركة التابع للخدمات الجماهيرية | نهاية الصف: التاريخ :     /    / 2026) */}
                  <div 
                    className="flex justify-between items-center border-b-2 border-black pb-1 mb-1 text-black font-cairo flex-nowrap whitespace-nowrap overflow-hidden print-full-width"
                    style={{ width: "calc(100% - 48px)", whiteSpace: "nowrap", direction: "rtl" }}
                  >
                    {/* بداية الصف من اليمين: قسم جوازات طنطا */}
                    <div 
                      className="text-right shrink-0" 
                      style={{ fontFamily: "'Cairo', sans-serif", fontSize: "17.5px", fontWeight: "bold" }}
                    >
                      قسم جوازات طنطا
                    </div>

                    {/* وسط الصف: كشف حركة التابع للخدمات الجماهيرية */}
                    <div 
                      className="text-center shrink-0 px-2" 
                      style={{ fontFamily: "'Cairo', sans-serif", fontSize: "17.5px", fontWeight: "bold" }}
                    >
                      كشف حركة التابع للخدمات الجماهيرية
                    </div>

                    {/* نهاية الصف: التاريخ المختار قبل الطباعة */}
                    <div 
                      className="text-left shrink-0 select-none" 
                      style={{ fontFamily: "'Cairo', sans-serif", fontSize: "17.5px", fontWeight: "bold", whiteSpace: "nowrap", direction: "rtl" }}
                    >
                      <span>التاريخ : {selectedPrintDateHeader || todayStr.replace(/-/g, "/")}</span>
                    </div>
                  </div>

                  {/* Table - 3 Official Columns: الاسم مع المسلسل (10.5cm), تاريخ الميلاد (3.5cm), الملاحظات + علامة المراجعة */}
                  <table 
                    className="w-full print:w-full border-t-2 border-r-2 border-b-2 print:border-l-2 border-black border-l-0 text-right" 
                    style={{ 
                      borderCollapse: "collapse", 
                      width: "100%", 
                      tableLayout: "fixed",
                      fontFamily: "'Cairo', sans-serif", 
                      direction: "rtl" 
                    }}
                  >
                    <colgroup>
                      <col style={{ width: "10.5cm" }} />
                      <col style={{ width: "3.5cm" }} />
                      <col />
                      <col className="print:hidden" style={{ width: "48px" }} />
                    </colgroup>
                    <tbody>
                      {Array.from({ length: ROWS_PER_PAGE }).map((_, rIdx) => {
                        const globalIndex = startIdx + rIdx;
                        const row = pageCustomers[rIdx];
                        const absoluteNumber = globalIndex + 1;

                        const rowName = row ? row.arabicName : "";
                        const rowBirthDate = row ? formatCleanBirthDate(row.birthDate) : "";
                        const hasRowContent = rowName.trim().length > 0 || Boolean(row?.notes?.trim()) || Boolean(row?.serviceType);
                        const rowNoteInfo = hasRowContent ? resolveAmanDetails(row || {}, invoices, services, governmentFines) : null;
                        const isUrgentRow = rowNoteInfo?.serviceType === "سريع" || (rowNoteInfo?.serviceType as any) === "عاجل" || (rowNoteInfo?.serviceType as any) === "مستعجل";

                        return (
                          <tr 
                            key={rIdx} 
                            className="border border-black group hover:bg-blue-50/20 transition-colors" 
                            style={{ height: "7.1mm", maxHeight: "7.1mm" }}
                          >
                            {/* 1. Customer Name with Sequence Number directly prefixed (e.g. "1- محمد شريف") */}
                            {(() => {
                              const isEnglishDetected = /[a-zA-Z]/.test(rowName);
                              const printDisplayName = formatNameWithNumber(rowName, absoluteNumber);
                              const calculatedFontSize = getNameFontSize(printDisplayName);
                              const hasPrefixedNumberInInput = new RegExp(`^${absoluteNumber}\\s*[\\-\\.]\\s*`).test(rowName.trim());

                              return (
                                <td 
                                  className={`border border-black text-right font-bold p-0 relative transition-all ${
                                    isEnglishDetected ? "bg-amber-100 ring-2 ring-amber-500 z-10" : ""
                                  }`} 
                                  style={{ 
                                    width: "10.5cm", 
                                    fontFamily: "'Cairo', sans-serif", 
                                    lineHeight: 1.1, 
                                    whiteSpace: "nowrap" 
                                  }}
                                >
                                  <div className="relative w-full h-full flex items-center px-1">
                                    {/* Screen input: sequence number indicator + typing input */}
                                    {!hasPrefixedNumberInInput && (
                                      <span 
                                        className={`shrink-0 font-bold font-mono ml-1 select-none print:hidden ${
                                          isUrgentRow && !isEnglishDetected ? "text-emerald-800" : "text-slate-800"
                                        }`}
                                        style={{ fontFamily: "'Cairo', sans-serif", fontSize: calculatedFontSize }}
                                      >
                                        {absoluteNumber}-
                                      </span>
                                    )}
                                    <input
                                      type="text"
                                      value={rowName}
                                      placeholder="اضغط لكتابة الاسم..."
                                      onChange={(e) => handleCellChange(globalIndex, "arabicName", e.target.value)}
                                      onBlur={() => handleCellBlur(globalIndex)}
                                      className={`w-full flex-1 h-full border-0 px-1 text-right font-bold transition-colors print:hidden ${
                                        isEnglishDetected
                                          ? "bg-amber-100 text-amber-950 ring-2 ring-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-600"
                                          : isUrgentRow
                                            ? "bg-transparent text-emerald-800 focus:outline-none focus:ring-1 focus:ring-emerald-700 focus:bg-emerald-50/60"
                                            : "bg-transparent text-black focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-blue-50/70"
                                      } rounded-xs`}
                                      style={{ 
                                        fontFamily: "'Cairo', sans-serif", 
                                        fontSize: calculatedFontSize, 
                                        fontWeight: "bold", 
                                        lineHeight: 1.1 
                                      }}
                                    />
                                    {/* Print text: crisp, unclipped text with exact calculated font size prefixed with number (always black in print) */}
                                    <span
                                      className="hidden print:inline-block w-full text-right font-bold text-black px-1"
                                      style={{ 
                                        fontFamily: "'Cairo', sans-serif", 
                                        fontSize: calculatedFontSize, 
                                        fontWeight: "bold", 
                                        lineHeight: 1.1,
                                        whiteSpace: "nowrap",
                                        color: "#000000"
                                      }}
                                    >
                                      {printDisplayName}
                                    </span>
                                    {isEnglishDetected && (
                                      <span className="print:hidden absolute left-1 top-1/2 -translate-y-1/2 text-[9px] bg-red-600 text-white font-bold px-1.5 py-0.5 rounded shadow-xs pointer-events-none z-20 flex items-center gap-0.5">
                                        <span>⚠️ حروف إنجليزية!</span>
                                      </span>
                                    )}
                                  </div>
                                </td>
                              );
                            })()}

                            {/* 3. Birth Date (Editable In-Place) */}
                            <td 
                              className="border border-black text-center font-bold p-0" 
                              style={{ 
                                width: "3.5cm", 
                                fontFamily: "'Cairo', sans-serif", 
                                fontSize: "20px", 
                                fontWeight: "bold", 
                                lineHeight: 1.1, 
                                whiteSpace: "nowrap" 
                              }}
                            >
                              {/* Screen input: Interactive typing & auto-save on blur */}
                              <input
                                type="text"
                                value={rowBirthDate}
                                placeholder="مواليد..."
                                onChange={(e) => handleCellChange(globalIndex, "birthDate", e.target.value)}
                                onBlur={() => handleCellBlur(globalIndex)}
                                className={`w-full h-full bg-transparent border-0 px-1 text-center font-bold rounded-xs transition-colors print:hidden ${
                                  isUrgentRow
                                    ? "text-emerald-800 focus:outline-none focus:ring-1 focus:ring-emerald-700 focus:bg-emerald-50/60"
                                    : "text-black focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-blue-50/70"
                                }`}
                                style={{ 
                                  fontFamily: "'Cairo', sans-serif", 
                                  fontSize: "20px", 
                                  fontWeight: "bold", 
                                  lineHeight: 1.1 
                                }}
                              />
                              {/* Print text (always black in print) */}
                              <span
                                className="hidden print:inline-block w-full text-center font-bold text-black px-1"
                                style={{ 
                                  fontFamily: "'Cairo', sans-serif", 
                                  fontSize: "20px", 
                                  fontWeight: "bold", 
                                  lineHeight: 1.1,
                                  whiteSpace: "nowrap",
                                  color: "#000000"
                                }}
                              >
                                {rowBirthDate}
                              </span>
                            </td>

                            {/* 4. Notes - Light gray status: normal/urgent & fine status + Employee Review Checkmark (✓) */}
                            {/* Column 3 has solid border-l-2 to cleanly terminate the official printed table */}
                            <td 
                              className="border-t border-b border-r border-black border-l-2 border-l-black text-right p-0 relative" 
                              style={{ 
                                fontFamily: "'Cairo', sans-serif", 
                                lineHeight: 1.1 
                              }}
                            >
                              {(() => {
                                const hasContent = rowName.trim().length > 0;
                                if (!hasContent) return null;

                                const noteInfo = rowNoteInfo || resolveAmanDetails(row, invoices, services, governmentFines);
                                const isReviewed = Boolean(row?.isReviewed);

                                return (
                                  <div className="w-full h-full flex items-center justify-between px-1.5 overflow-hidden gap-1.5">
                                    {/* Service & Fine status (e.g. "عاجل - غ المؤهل") */}
                                    <span
                                      className="notes-light-gray select-all font-semibold flex-1 min-w-0 truncate text-right"
                                      title={noteInfo.statusText}
                                      style={{
                                        color: "#9ca3af",
                                        fontFamily: "'Cairo', sans-serif",
                                        fontSize: "12px",
                                        fontWeight: "600",
                                        lineHeight: 1.1,
                                        WebkitPrintColorAdjust: "exact",
                                        printColorAdjust: "exact",
                                      }}
                                    >
                                      {noteInfo.statusText}
                                    </span>

                                    {/* Employee Review Checkmark (علامة صح لتأكيد مراجعة العميل على الشاشة وفي الطباعة) */}
                                    <div className="shrink-0 flex items-center justify-center">
                                      {/* Screen interactive checkbox button */}
                                      <button
                                        type="button"
                                        onClick={() => handleToggleRowReviewed(globalIndex)}
                                        title={
                                          isReviewed
                                            ? "تمت مراجعة العميل ✓ — اضغط لإلغاء علامة الصح"
                                            : "اضغط لوضع علامة صح (✓) عند التأكد من مراجعة هذا العميل"
                                        }
                                        aria-label={isReviewed ? "تمت مراجعة العميل" : "وضع علامة صح للمراجعة"}
                                        aria-pressed={isReviewed}
                                        className={`print:hidden inline-flex items-center justify-center gap-1 h-[21px] px-1.5 rounded border-2 font-bold text-[10.5px] transition-all cursor-pointer select-none ${
                                          isReviewed
                                            ? "bg-emerald-600 border-emerald-700 text-white shadow-2xs hover:bg-emerald-700"
                                            : "bg-white border-slate-400 text-slate-500 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-700"
                                        }`}
                                      >
                                        <span
                                          className={`w-3.5 h-3.5 rounded-[3px] flex items-center justify-center border ${
                                            isReviewed
                                              ? "bg-white/20 border-white/80 text-white"
                                              : "bg-slate-50 border-slate-400 text-transparent"
                                          }`}
                                        >
                                          <Check className="w-3 h-3 stroke-[3]" />
                                        </span>
                                        <span>{isReviewed ? "تمت المراجعة" : "مراجعة"}</span>
                                      </button>

                                      {/* Print square checkbox (shows ✓ if reviewed on screen, or crisp empty box for manual pen check) */}
                                      <span
                                        className="hidden print:inline-flex items-center justify-center"
                                        style={{
                                          width: "15px",
                                          height: "15px",
                                          border: "1.5px solid #000000",
                                          borderRadius: "2px",
                                          color: "#000000",
                                          fontSize: "12px",
                                          fontWeight: "900",
                                          lineHeight: 1,
                                          WebkitPrintColorAdjust: "exact",
                                          printColorAdjust: "exact",
                                        }}
                                      >
                                        {isReviewed ? "✓" : ""}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })()}
                            </td>

                            {/* 5. Row Action Button: Insert Customer from Invoices directly into this row (Screen Only - Hidden in Print) */}
                            <td 
                              className="print:hidden border-0 bg-transparent p-0 align-middle select-none"
                              style={{ width: "48px" }}
                            >
                              <div className="mr-2 flex items-center justify-center">
                                <button
                                  type="button"
                                  onClick={() => handleOpenInsertModal(globalIndex)}
                                  title={`إدراج عميل من الفواتير في الصف رقم (${absoluteNumber})`}
                                  className="p-1.5 rounded-lg text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-300 shadow-2xs hover:scale-105 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
                                >
                                  <FolderInput className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Signoff Section & Small Reference Breakdown requested by user */}
                <div 
                  className="w-full flex justify-between items-center px-1 pt-1 mt-1 border-t-2 border-black text-black font-cairo print-full-width"
                  style={{ 
                    width: "calc(100% - 48px)", 
                    direction: "rtl",
                    height: "14mm", 
                    maxHeight: "15mm", 
                    boxSizing: "border-box" 
                  }}
                >
                  {/* Right: Signature (رئيس القسم في أقصى اليمين) */}
                  <div 
                    className="flex items-center gap-1.5 shrink-0" 
                    style={{ fontFamily: "'Cairo', sans-serif", fontSize: "15px", fontWeight: "bold" }}
                  >
                    <span>رئيس القسم :</span>
                    <span className="inline-block border-b-2 border-dotted border-black w-24 sm:w-28 h-2 mb-0.5"></span>
                  </div>

                  {/* Left: Financial breakdown statement in far left (أقصى اليسار - بعيداً تماماً عن توقيع رئيس القسم) */}
                  <div 
                    className="shrink-0 flex items-center"
                    style={{ direction: "rtl" }}
                  >
                    {(() => {
                      const stats = pageStats[pageIdx];
                      const fines = stats?.fineGroupsList || [];
                      const isMultiLine = fines.length >= 2;

                      if (!isMultiLine) {
                        return (
                          <div 
                            className="inline-flex flex-col gap-0.5 border border-black/60 px-2 py-0.5 rounded-xs bg-slate-50/90 print:bg-transparent print:border-black/70 text-right"
                            style={{ 
                              fontFamily: "'Cairo', sans-serif", 
                              fontSize: "9px", 
                              fontWeight: "bold",
                              lineHeight: 1.2 
                            }}
                          >
                            <div className="flex items-center gap-1.5 flex-nowrap whitespace-nowrap">
                              <span className="font-extrabold text-slate-950">📌 تفصيلة الكشف:</span>
                              <span>عادي: {stats?.normalCount || 0} ({(stats?.normalTotal || 0).toLocaleString()}ج)</span>
                              <span className="text-black/50 font-normal">|</span>
                              <span>سريع: {stats?.urgentCount || 0} ({(stats?.urgentTotal || 0).toLocaleString()}ج)</span>
                              
                              {fines.map((fg) => (
                                <React.Fragment key={fg.name}>
                                  <span className="text-black/50 font-normal">|</span>
                                  <span>{fg.name}: {fg.count} ({fg.totalAmount.toLocaleString()}ج)</span>
                                </React.Fragment>
                              ))}

                              <span className="text-black/50 font-normal">|</span>
                              <span className="font-black text-black">
                                الإجمالي: {(stats?.grandTotal || 0).toLocaleString()} ج.م
                              </span>
                            </div>

                            {/* سطر مخزون الاستمارات المتبقي تحت سطر تفصيلة الكشف */}
                            <div className="flex items-center gap-1.5 flex-nowrap whitespace-nowrap text-[8px] font-bold text-slate-800 pt-0.5 border-t border-black/30 mt-0.5">
                              <span className="font-extrabold text-black">📦 المخزون المتبقي:</span>
                              <span>استمارات سريع: {formsStockStats.urgentRemaining}</span>
                              <span className="text-black/50 font-normal">|</span>
                              <span>عادي: {formsStockStats.normalRemaining}</span>
                            </div>
                          </div>
                        );
                      }

                      // تقسيم على سطرين عندما تكون بنود الغرامات كثيرة (بندان فأكثر)
                      const splitIdx = Math.ceil(fines.length / 2);
                      const line1Fines = fines.slice(0, splitIdx);
                      const line2Fines = fines.slice(splitIdx);

                      return (
                        <div 
                          className="inline-flex flex-col gap-0.5 border border-black/60 px-2 py-0.5 rounded-xs bg-slate-50/90 print:bg-transparent print:border-black/70 text-right"
                          style={{ 
                            fontFamily: "'Cairo', sans-serif", 
                            fontSize: "8px", 
                            fontWeight: "bold",
                            lineHeight: 1.2 
                          }}
                        >
                          {/* السطر الأول: عادي وسريع ونصف الغرامات */}
                          <div className="flex items-center gap-1.5 flex-nowrap whitespace-nowrap">
                            <span className="font-extrabold text-slate-950">📌 تفصيلة الكشف:</span>
                            <span>عادي: {stats?.normalCount || 0} ({(stats?.normalTotal || 0).toLocaleString()}ج)</span>
                            <span className="text-black/50 font-normal">|</span>
                            <span>سريع: {stats?.urgentCount || 0} ({(stats?.urgentTotal || 0).toLocaleString()}ج)</span>
                            {line1Fines.map((fg) => (
                              <React.Fragment key={fg.name}>
                                <span className="text-black/50 font-normal">|</span>
                                <span>{fg.name}: {fg.count} ({fg.totalAmount.toLocaleString()}ج)</span>
                              </React.Fragment>
                            ))}
                          </div>

                          {/* السطر الثاني: باقي الغرامات والمبلغ الإجمالي */}
                          <div className="flex items-center gap-1.5 flex-nowrap whitespace-nowrap">
                            {line2Fines.map((fg, idx) => (
                              <React.Fragment key={fg.name}>
                                {idx > 0 && <span className="text-black/50 font-normal">|</span>}
                                <span>{fg.name}: {fg.count} ({fg.totalAmount.toLocaleString()}ج)</span>
                                <span className="text-black/50 font-normal mr-1">|</span>
                              </React.Fragment>
                            ))}
                            <span className="font-black text-black">
                              الإجمالي: {(stats?.grandTotal || 0).toLocaleString()} ج.م
                            </span>
                          </div>

                          {/* سطر مخزون الاستمارات المتبقي تحت سطر تفصيلة الكشف */}
                          <div className="flex items-center gap-1.5 flex-nowrap whitespace-nowrap text-[7.5px] font-bold text-slate-800 pt-0.5 border-t border-black/30 mt-0.5">
                            <span className="font-extrabold text-black">📦 المخزون المتبقي:</span>
                            <span>استمارات سريع: {formsStockStats.urgentRemaining}</span>
                            <span className="text-black/50 font-normal">|</span>
                            <span>عادي: {formsStockStats.normalRemaining}</span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>

              </div>
            );
          })}
        </div>
      </div>

      {/* Insert Customer from Invoices Modal (البحث برقم الفاتورة أو اسم العميل وإدراج كافة حالاته وغراماته) */}
      {isInvoiceInsertModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in font-cairo">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-indigo-700 to-blue-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-white/20 rounded-xl">
                  <FolderInput className="w-5 h-5 text-white" />
                </span>
                <div>
                  <h3 className="font-black text-base sm:text-lg">
                    إدراج عميل من فواتير الجوازات (#) في كشف حركة المواطنين
                  </h3>
                  <p className="text-xs text-indigo-100 font-normal">
                    {targetInsertRowIndex !== null
                      ? `البحث في نطاق خدمات الجوازات (#) فقط — ابحث برقم الفاتورة أو الاسم للإدراج في الصف رقم (${targetInsertRowIndex + 1})`
                      : "البحث في نطاق خدمات الجوازات (#) فقط — ابحث برقم الفاتورة أو الاسم لإدراج العميل بحالته وغراماته"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsInvoiceInsertModalOpen(false);
                  setTargetInsertRowIndex(null);
                }}
                className="p-1.5 bg-white/10 hover:bg-white/20 rounded-xl text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search Bar (Focused on Invoice Number) */}
            <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-indigo-600 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={invoiceSearchInputRef}
                  type="text"
                  value={invoiceSearchQuery}
                  onChange={(e) => setInvoiceSearchQuery(e.target.value)}
                  placeholder="اكتب رقم الفاتورة (مثال: 105) أو اسم العميل أو الهاتف أو الرقم القومي..."
                  className="w-full pl-9 pr-10 py-2.5 bg-white border-2 border-indigo-300 focus:border-indigo-600 rounded-xl text-sm font-extrabold text-slate-950 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-100"
                />
                {invoiceSearchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setInvoiceSearchQuery("");
                      invoiceSearchInputRef.current?.focus();
                    }}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="مسح البحث"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {(() => {
                const numericQ = normalizeSearchDigits(invoiceSearchQuery).trim().replace(/^#/, "");
                const exactInvoiceMatches =
                  /^\d+$/.test(numericQ)
                    ? filteredInvoiceCandidates.filter((c) => String(c.invoiceId) === numericQ)
                    : [];

                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-600">
                      {invoiceSearchQuery.trim()
                        ? `نتائج البحث: ${filteredInvoiceCandidates.length} عميل`
                        : `أحدث عملاء الجوازات المسجلين (${filteredInvoiceCandidates.length}) — اكتب رقم الفاتورة للوصول الفوري`}
                    </span>

                    {exactInvoiceMatches.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleInsertInvoiceCustomers(exactInvoiceMatches)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-black flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          إدراج كل عملاء الفاتورة #{exactInvoiceMatches[0].invoiceId} ({exactInvoiceMatches.length} عملاء)
                        </span>
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Matching Invoice Customers List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {filteredInvoiceCandidates.length === 0 ? (
                <div className="py-12 text-center text-slate-500 font-cairo">
                  <div className="w-12 h-12 rounded-full bg-indigo-50 text-indigo-500 flex items-center justify-center mx-auto mb-3">
                    <Search className="w-6 h-6" />
                  </div>
                  <p className="font-black text-sm text-slate-800">لم يتم العثور على عملاء مطابقين</p>
                  <p className="text-xs text-slate-500 mt-1">
                    تأكد من رقم الفاتورة أو اسم العميل وجرب البحث مرة أخرى.
                  </p>
                </div>
              ) : (
                filteredInvoiceCandidates.map((cand) => (
                  <div
                    key={cand.key}
                    className={`p-3.5 rounded-xl border-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                      cand.alreadyInSheet
                        ? "bg-slate-50/80 border-slate-200"
                        : "bg-white hover:bg-indigo-50/40 border-slate-200 hover:border-indigo-300 shadow-2xs"
                    }`}
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono font-black text-xs shrink-0">
                          فاتورة #{cand.invoiceId}
                        </span>
                        <h4 className="font-black text-slate-950 text-sm truncate">
                          {cand.arabicName}
                        </h4>
                        <span
                          className={`text-[11px] font-black px-2 py-0.5 rounded-md border ${
                            cand.serviceType === "سريع"
                              ? "bg-emerald-800 text-white border-emerald-900"
                              : "bg-slate-100 text-slate-800 border-slate-300"
                          }`}
                        >
                          {cand.serviceType}
                        </span>
                        {cand.alreadyInSheet && (
                          <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                            موجود بالكشف حالياً
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-600 font-bold">
                        <span>
                          📅 مواليد:{" "}
                          <strong className="text-slate-900 font-mono">
                            {cand.birthDate || "غير مسجل"}
                          </strong>
                        </span>
                        <span>|</span>
                        <span>
                          تاريخ الفاتورة:{" "}
                          <strong className="text-slate-800 font-mono">{cand.invoiceDate || "—"}</strong>
                        </span>
                        {cand.serviceNames.length > 0 && (
                          <>
                            <span>|</span>
                            <span className="text-slate-700 truncate max-w-[260px]" title={cand.serviceNames.join(" + ")}>
                              الخدمة: {cand.serviceNames.join(" + ")}
                            </span>
                          </>
                        )}
                      </div>

                      {/* All fines attached to this customer */}
                      {cand.fines.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="text-[11px] font-black text-amber-900">الغرامات:</span>
                          {cand.fines.map((f, fIdx) => (
                            <span
                              key={fIdx}
                              className="text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300"
                            >
                              {f.name}
                              {f.amount > 0 ? ` (${f.amount} ج.م)` : ""}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[11px] font-bold text-slate-400">
                          الحالة في الكشف: <span className="text-slate-700">{cand.statusText}</span> (بدون غرامات)
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleInsertInvoiceCustomers([cand])}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors shadow-xs"
                    >
                      <FolderInput className="w-4 h-4" />
                      <span>
                        {targetInsertRowIndex !== null
                          ? `إدراج بالصف (${targetInsertRowIndex + 1})`
                          : "إدراج بالكشف"}
                      </span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Postponed Names Modal (legacy fallback — hidden unless explicitly opened) */}
      {isPostponedModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in font-cairo">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
            
            {/* Modal Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-amber-500 to-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-white/20 rounded-xl">
                  <Scissors className="w-5 h-5 text-white" />
                </span>
                <div>
                  <h3 className="font-black text-base sm:text-lg">
                    قائمة الأسماء المرحلة مؤقتاً من كشف حركة مواطنين
                  </h3>
                  <p className="text-xs text-amber-100 font-normal">
                    {targetInsertRowIndex !== null 
                      ? `اختر الاسم المراد إدراجه في الصف رقم (${targetInsertRowIndex + 1})`
                      : "إدارة واستعراض الأسماء المرحلة المحفوظة في ورقة الإكسيل المخصصة"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsPostponedModalOpen(false);
                  setTargetInsertRowIndex(null);
                }}
                className="p-1.5 bg-white/10 hover:bg-white/20 rounded-xl text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sub-toolbar: Search & Actions */}
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={postponedSearchQuery}
                  onChange={(e) => setPostponedSearchQuery(e.target.value)}
                  placeholder="بحث في الأسماء وتواريخ الميلاد المرحلة..."
                  className="w-full pl-3 pr-9 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={isLoadingPostponed}
                  onClick={handleRefreshPostponedFromSheets}
                  className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                  title="تحديث الأسماء من ورقة الإكسيل بجوجل شيت"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingPostponed ? "animate-spin text-amber-600" : ""}`} />
                  {isLoadingPostponed ? "جاري التحديث..." : "تحديث من شيت 🔄"}
                </button>

                <button
                  type="button"
                  onClick={handleExportPostponedToExcel}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                  title="تصدير ورقة الأسماء المرحلة إلى ملف CSV"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  تصدير إكسيل
                </button>
              </div>
            </div>

            {/* Option toggle: remove from postponed upon insertion */}
            <div className="px-5 py-2.5 bg-amber-50/70 border-b border-amber-200/60 flex items-center justify-between text-xs text-amber-950 font-bold">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteAfterInsert}
                  onChange={(e) => setDeleteAfterInsert(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 accent-amber-600 cursor-pointer"
                />
                <span>حذف الاسم من قائمة المؤجلين تلقائياً بعد إدراجه في الكشف</span>
              </label>
              <span className="text-[11px] text-amber-800 font-normal">
                المحفوظين حالياً: {postponedList.length} عميل
              </span>
            </div>

            {/* Content List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {(() => {
                const filtered = postponedList.filter((item) => {
                  if (!postponedSearchQuery.trim()) return true;
                  const q = postponedSearchQuery.trim().toLowerCase();
                  return (
                    item.arabicName.toLowerCase().includes(q) ||
                    item.birthDate.includes(q) ||
                    (item.notes && item.notes.toLowerCase().includes(q))
                  );
                });

                if (filtered.length === 0) {
                  return (
                    <div className="py-12 text-center text-slate-500 font-cairo">
                      <div className="w-12 h-12 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-3">
                        <Scissors className="w-6 h-6" />
                      </div>
                      <p className="font-bold text-sm text-slate-700">لا توجد أسماء مرحلة حالياً</p>
                      <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                        عند الضغط على زر القص ✂️ بجانب أي اسم في الكشف، سيتم نقله وحفظه هنا وفي ورقة الإكسيل المخصصة لتتمكن من إدراجه في أي وقت آخر.
                      </p>
                    </div>
                  );
                }

                return filtered.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className="p-3 bg-white hover:bg-amber-50/40 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors shadow-2xs"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-black text-slate-900 text-sm font-cairo">
                            {item.arabicName}
                          </h4>
                          {item.serviceType && (
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              item.serviceType === "مستعجل" 
                                ? "bg-amber-100 text-amber-800" 
                                : "bg-emerald-100 text-emerald-800"
                            }`}>
                              {item.serviceType}
                            </span>
                          )}
                          {item.fineName && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-100 text-purple-800">
                              غ: {item.fineName}
                            </span>
                          )}
                          {item.isReviewed && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300">
                              تمت المراجعة ✓
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-1">
                          <span>📅 مواليد: <strong className="text-slate-800 font-mono">{item.birthDate || "غير محدد"}</strong></span>
                          <span>|</span>
                          <span>📌 تاريخ الترحيل: {item.postponedAt || item.originalDate || "—"}</span>
                          {item.notes && item.notes !== item.serviceType && (
                            <>
                              <span>|</span>
                              <span className="text-slate-600">📝 {item.notes}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                      <button
                        type="button"
                        onClick={() => handleInsertPostponedItem(item)}
                        className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
                      >
                        <FolderInput className="w-3.5 h-3.5" />
                        <span>
                          {targetInsertRowIndex !== null 
                            ? `إدراج في الصف (${targetInsertRowIndex + 1})`
                            : "إدراج بالكشف"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeletePostponedItem(item.id, item.arabicName)}
                        title="حذف من قائمة المؤجلين"
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ));
              })()}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 bg-slate-100 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-semibold text-center sm:text-right">
                💾 يتم الحفظ والتخزين بورقة (Aman_Postponed_الأسماء_المرحلة) في ملف الإكسيل بجوجل شيت مباشرة
              </span>
              <button
                type="button"
                onClick={() => {
                  setIsPostponedModalOpen(false);
                  setTargetInsertRowIndex(null);
                }}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl transition-colors cursor-pointer"
              >
                إغلاق
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Print Date Dialog Modal (User requirement: قبل الطباعة يسأل عن تاريخ اليوم أو تاريخ مخصص آخر أو تركه فارغاً للكتابة باليد) */}
      {isPrintDateModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in font-cairo">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col">
            
            {/* Modal Header */}
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="p-2 bg-white/10 rounded-xl">
                  <Printer className="w-5 h-5 text-white" />
                </span>
                <div>
                  <h3 className="font-black text-base sm:text-lg">تاريخ الطباعة لكشف حركة مواطنين</h3>
                  <p className="text-xs text-slate-300">حدد التاريخ المراد ظهوره أعلى كشف حركة مواطنين المطبوع</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPrintDateModalOpen(false)}
                className="p-1.5 bg-white/10 hover:bg-white/20 rounded-xl text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <p className="text-xs font-bold text-slate-700">
                حدد التاريخ الذي ترغب في ظهوره أعلى كشف حركة مواطنين قبل إتمام الطباعة:
              </p>

              <div className="space-y-2.5">
                {/* Option 1: Today's date */}
                <label 
                  onClick={() => setPrintDateMode("today")}
                  className={`flex items-start gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                    printDateMode === "today" 
                      ? "border-blue-600 bg-blue-50/70 shadow-xs" 
                      : "border-slate-200 hover:border-slate-300 bg-white"
                  }`}
                >
                  <input 
                    type="radio" 
                    name="printDateOpt" 
                    checked={printDateMode === "today"} 
                    onChange={() => setPrintDateMode("today")}
                    className="mt-0.5 text-blue-600 focus:ring-blue-500 accent-blue-600 cursor-pointer"
                  />
                  <div className="flex-1">
                    <span className="block font-black text-xs sm:text-sm text-slate-900">
                      1. طباعة بتاريخ اليوم الحالي
                    </span>
                    <span className="block text-xs font-mono font-bold text-blue-700 mt-0.5">
                      {todayStr.replace(/-/g, "/")}
                    </span>
                  </div>
                </label>

                {/* Option 2: Custom date (chosen manually) */}
                <label 
                  onClick={() => setPrintDateMode("custom")}
                  className={`flex items-start gap-3 p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                    printDateMode === "custom" 
                      ? "border-blue-600 bg-blue-50/70 shadow-xs" 
                      : "border-slate-200 hover:border-slate-300 bg-white"
                  }`}
                >
                  <input 
                    type="radio" 
                    name="printDateOpt" 
                    checked={printDateMode === "custom"} 
                    onChange={() => setPrintDateMode("custom")}
                    className="mt-0.5 text-blue-600 focus:ring-blue-500 accent-blue-600 cursor-pointer"
                  />
                  <div className="flex-1 space-y-2">
                    <span className="block font-black text-xs sm:text-sm text-slate-900">
                      2. تحديد تاريخ يدوي للطباعة
                    </span>
                    <p className="text-[11px] text-slate-500">
                      حدد التاريخ المراد ظهوره في الترويسة في حال استخدام الكشف بعد يوم أو يومين
                    </p>
                    <input 
                      type="date"
                      value={customPrintDate}
                      onChange={(e) => {
                        setCustomPrintDate(e.target.value);
                        setPrintDateMode("custom");
                      }}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </label>
              </div>

              {/* Header preview */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                <span className="font-bold text-slate-500 block text-[11px]">معاينة شكل الترويسة أعلى الورقة المطبوعة:</span>
                <div className="bg-white border border-black/40 px-3 py-1.5 rounded text-[11.5px] font-bold flex justify-between items-center text-slate-900 font-cairo">
                  <span>قسم جوازات طنطا</span>
                  <span>كشف حركة التابع للخدمات الجماهيرية</span>
                  <span className="text-black font-bold">
                    التاريخ : {printDateMode === "today" 
                      ? todayStr.replace(/-/g, "/") 
                      : (customPrintDate || todayStr).replace(/-/g, "/")}
                  </span>
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="px-5 py-3.5 bg-slate-100 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsPrintDateModalOpen(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleConfirmPrint(printDateMode, customPrintDate)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              >
                <Printer className="w-4 h-4" />
                <span>{isSaving ? "جاري الحفظ..." : "متابعة للطباعة الآن"}</span>
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Quick Stock Management Modal in Aman Report */}
      {isStockModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in font-cairo">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col animate-scale-up">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Package className="w-5 h-5 text-amber-400" />
                <h3 className="font-extrabold text-sm">
                  تسجيل وإضافة استمارات الجوازات المستلمة بالمخزون 📦
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsStockModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStockFromAman} className="p-5 space-y-4">
              {/* Current Overview */}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                  <span className="text-[11px] font-bold text-emerald-800 block">استمارات العادي المستلمة حالياً:</span>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-xl font-black font-mono text-emerald-950">
                      {formsStockStats.normalReceived}
                    </span>
                    <span className="text-[10px] text-emerald-700">
                      المنفذ: {formsStockStats.allNormalUsed} | المتبقي: {formsStockStats.normalRemaining}
                    </span>
                  </div>
                </div>

                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
                  <span className="text-[11px] font-bold text-amber-800 block">استمارات السريع المستلمة حالياً:</span>
                  <div className="flex items-baseline justify-between mt-1">
                    <span className="text-xl font-black font-mono text-amber-950">
                      {formsStockStats.urgentReceived}
                    </span>
                    <span className="text-[10px] text-amber-700">
                      المنفذ: {formsStockStats.allUrgentUsed} | المتبقي: {formsStockStats.urgentRemaining}
                    </span>
                  </div>
                </div>
              </div>

              {stockModalFeedback && (
                <div className="p-3 bg-emerald-100 text-emerald-900 rounded-xl text-xs font-bold flex items-center gap-1.5 animate-fade-in">
                  <Check className="w-4 h-4 text-emerald-700" />
                  <span>{stockModalFeedback}</span>
                </div>
              )}

              {/* Add / Adjust form */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div>
                  <h4 className="text-xs font-bold text-slate-800">إضافة أو تعديل (خصم) كمية الاستمارات المستلمة:</h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    أدخل رقماً موجباً للإضافة أو <strong className="text-rose-700">رقماً سالباً (مثل -5)</strong> لخصم وتصحيح خطأ سابق.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700 block">
                      عدد استمارات العادي (+ أو -):
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={stockAddNormalInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (/^-?\d*$/.test(val)) setStockAddNormalInput(val);
                      }}
                      placeholder="0 أو -5"
                      className={`w-full bg-white border rounded-xl px-3 py-2 text-xs font-mono font-bold text-left focus:outline-none focus:ring-2 ${
                        stockAddNormalInput.startsWith("-")
                          ? "border-rose-300 text-rose-700 focus:ring-rose-500"
                          : "border-slate-300 text-emerald-900 focus:ring-emerald-500"
                      }`}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700 block">
                      عدد استمارات السريع (+ أو -):
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      value={stockAddUrgentInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (/^-?\d*$/.test(val)) setStockAddUrgentInput(val);
                      }}
                      placeholder="0 أو -5"
                      className={`w-full bg-white border rounded-xl px-3 py-2 text-xs font-mono font-bold text-left focus:outline-none focus:ring-2 ${
                        stockAddUrgentInput.startsWith("-")
                          ? "border-rose-300 text-rose-700 focus:ring-rose-500"
                          : "border-slate-300 text-amber-900 focus:ring-amber-500"
                      }`}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-700 block">
                    ملاحظات الدفعة / سبب التصحيح (اختياري):
                  </label>
                  <input
                    type="text"
                    value={stockAddNotesInput}
                    onChange={(e) => setStockAddNotesInput(e.target.value)}
                    placeholder="مثال: دفعة جديدة أو تصحيح عدد خطأ..."
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 font-cairo"
                  />
                </div>
              </div>

              {/* Recent stock logs */}
              {settings?.passportFormsStock?.logs && settings.passportFormsStock.logs.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-600 block">آخر حركات المخزون المسجلة:</span>
                  <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                    {settings.passportFormsStock.logs.slice(0, 6).map((log) => (
                      <div key={log.id} className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="font-mono text-slate-500 font-bold">{log.date}</span>
                          <span className={`font-bold ${log.normalAdded < 0 ? "text-rose-700" : "text-emerald-800"}`}>
                            عادي: {log.normalAdded > 0 ? `+${log.normalAdded}` : log.normalAdded}
                          </span>
                          <span className={`font-bold ${log.urgentAdded < 0 ? "text-rose-700" : "text-amber-800"}`}>
                            سريع: {log.urgentAdded > 0 ? `+${log.urgentAdded}` : log.urgentAdded}
                          </span>
                          {log.notes && <span className="text-slate-500">({log.notes})</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsStockModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={
                    stockModalLoading ||
                    ((parseInt(stockAddNormalInput, 10) || 0) === 0 && (parseInt(stockAddUrgentInput, 10) || 0) === 0)
                  }
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{stockModalLoading ? "جاري الحفظ..." : "حفظ وتأكيد التحديث بالمخزون 💾"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}

