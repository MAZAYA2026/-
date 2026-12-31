import React, { useState, useEffect, useRef, useMemo } from "react";
import { Service, CustomerInput, Invoice, InvoiceStatus, AppSettings, Employee, DictionaryItem, GovernmentFine, DEFAULT_APPLICANT_CAPACITIES, PotentialCustomer } from "../types";
import { createInvoiceOnServer, saveDictionaryWord } from "../lib/api";
import { calculateWorkingDaysDeliveryDate, getArabicDayName, isNonWorkingDay, recalculateCustomerServicesDeliveryDates } from "../lib/businessDays";
import { generateWhatsAppWelcomeMessage, buildInvoiceTemplateVariables, dispatchWhatsAppViaMojeebSmart, invoiceHasPassportService, generateFirstContactWhatsAppMessage, buildFirstContactTemplateVariables, normalizePhoneToE164 } from "../lib/whatsapp";
import { breakdownArabicName, extractAtomicWordTokens, normalizeArabic } from "../lib/dictionary";
import { playLanguageWarningSound } from "../lib/audio";
import { Plus, Trash2, FileText, UserPlus, Sparkles, Printer, Send, Check, CheckCircle2, AlertCircle, Info, Calendar, BookOpen, ShieldAlert, CalendarCheck, AlertTriangle, Volume2, Users, Camera, CheckSquare, Square, Search, X, RefreshCw, ChevronDown, ChevronUp, Lock } from "lucide-react";
import ThermalReceipt from "./ThermalReceipt";
import DocumentScannerModal, { DocumentScanMeta } from "./DocumentScannerModal";
import { getCustomerTheme, getArabicOrdinalLabel, getServiceItemTheme } from "../lib/customerVisualThemes";
import PassportReviewSelector from "./PassportReviewSelector";
import {
  evaluatePassportRequirements,
  formatArabicAgeYearsMonths,
  getAutoProfessionForAge,
  parseEgyptianNationalId,
  resolvePassportReviewRules,
  syncPassportReviewForDemographics,
  validatePassportCustomerReview,
} from "../lib/passportReviewRules";
import { normalizeDigits } from "../lib/fastCustomerParser";

interface InvoiceCreatorProps {
  services: Service[];
  settings: AppSettings;
  activeEmployee: Employee;
  onInvoiceCreated: (invoice: Invoice) => void;
  onInvoiceUpdated?: (invoice: Invoice) => void;
  dictionary?: DictionaryItem[];
  onDictionaryUpdated?: (newDict: DictionaryItem[]) => void;
  governmentFines?: GovernmentFine[];
  potentialCustomers?: PotentialCustomer[];
  initialCustomerToCreate?: PotentialCustomer | null;
  initialCustomersToCreate?: PotentialCustomer[] | null;
  onPotentialCustomerConverted?: (convertedId: string) => void;
}

export default function InvoiceCreator({ 
  services, 
  settings, 
  activeEmployee, 
  onInvoiceCreated, 
  onInvoiceUpdated,
  dictionary = [], 
  onDictionaryUpdated,
  governmentFines = [],
  potentialCustomers = [],
  initialCustomerToCreate = null,
  initialCustomersToCreate = null,
  onPotentialCustomerConverted
}: InvoiceCreatorProps) {
  const applicantCapacityOptions = (settings.applicantCapacities && settings.applicantCapacities.length > 0)
    ? settings.applicantCapacities
    : DEFAULT_APPLICANT_CAPACITIES;
  const passportRules = useMemo(() => resolvePassportReviewRules(settings), [settings]);

  // Master form state: list of customers on this invoice
  const [customers, setCustomers] = useState<CustomerInput[]>([createEmptyCustomer()]);
  const [collapsedCustomers, setCollapsedCustomers] = useState<Record<number, boolean>>({});
  const [collapsedServices, setCollapsedServices] = useState<Record<string, boolean>>({});
  const [expandedServiceDetails, setExpandedServiceDetails] = useState<Record<string, boolean>>({});
  // Anti-distraction accordion states: opening a service collapses Step 2; finishing Row 1 collapses Row 1 & opens Row 2; finishing Row 2 inputs collapses Profession+NID row
  const [collapsedStep2ByCustomer, setCollapsedStep2ByCustomer] = useState<Record<number, boolean>>({});
  const [activePassportZone, setActivePassportZone] = useState<Record<number, "row1" | "row2">>({});
  const [collapsedRow2Inputs, setCollapsedRow2Inputs] = useState<Record<number, boolean>>({});
  // Automatic first-contact WhatsApp verification status per customer phone
  const [phoneVerifyStatus, setPhoneVerifyStatus] = useState<
    Record<number, { phone: string; state: "sending" | "sent" | "error"; message: string }>
  >({});
  const verifiedPhonesRef = useRef<Set<string>>(new Set());
  const [deferredAmountInput, setDeferredAmountInput] = useState<string>("");
  const [deferredNotesInput, setDeferredNotesInput] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ [key: string]: string }>({});

  // Double-click and duplicate submission prevention locks
  const isSubmittingRef = useRef<boolean>(false);
  const lastSubmitTimeRef = useRef<number>(0);
  
  // Potential Customers modal & AI OCR scanner states
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isSelectProspectModalOpen, setIsSelectProspectModalOpen] = useState(false);
  const [selectedProspectIds, setSelectedProspectIds] = useState<string[]>([]);
  const [prospectSearchTerm, setProspectSearchTerm] = useState("");

  // Missing word translation inputs and saving state
  const [missingWordInputs, setMissingWordInputs] = useState<{ [word: string]: string }>({});
  const [savingWord, setSavingWord] = useState<string | null>(null);

  // States for printing overlay
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);
  const [lastCreatedInvoice, setLastCreatedInvoice] = useState<Invoice | null>(null);
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const [createdInvoiceId, setCreatedInvoiceId] = useState<number | null>(null);
  const [sendingWhatsApp, setSendingWhatsApp] = useState(false);
  const [whatsappNotice, setWhatsappNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [whatsAppGateResolvedInvoiceId, setWhatsAppGateResolvedInvoiceId] = useState<number | null>(null);
  const [whatsAppSentInvoiceId, setWhatsAppSentInvoiceId] = useState<number | null>(null);

  // Per-customer Document Photography / OCR targeting & feedback
  const [scannerTargetIdx, setScannerTargetIdx] = useState<number | null>(null);
  const [scanFeedbackByCustomer, setScanFeedbackByCustomer] = useState<
    Record<number, { type: "success" | "error"; text: string }>
  >({});

  const openDocumentScannerForCustomer = (cIdx: number | null) => {
    setScannerTargetIdx(cIdx);
    setIsScannerOpen(true);
  };

  const buildCustomerInputFromProspect = (p: PotentialCustomer): CustomerInput => {
    const passportService = services.find((s) => s.name.startsWith("##") || s.name.startsWith("#"));
    const defaultServiceId = passportService ? passportService.name : (services[0]?.name || "");

    let en = p.englishName || "";
    if (!en && p.arabicName) {
      try {
        const breakdown = breakdownArabicName(p.arabicName, dictionary);
        if (breakdown && breakdown.assembledEnglish) {
          en = breakdown.assembledEnglish.toUpperCase();
        }
      } catch {}
    }

    const draftCust: CustomerInput = {
      arabicName: p.arabicName,
      englishName: en,
      englishNameOption: "",
      nationalId: p.nationalId || "",
      birthDate: p.birthDate || "",
      profession: p.profession || "",
      phone: p.phone || "",
      applicantCapacity: p.applicantCapacity || "",
      passportReview: {},
      services: [
        {
          serviceId: defaultServiceId,
          quantity: 1,
          price: 0,
          deliveryDate: "",
        },
      ],
    };

    const syncedReview = syncPassportReviewForDemographics(draftCust, passportRules);
    draftCust.passportReview = syncedReview;
    const evalRes = evaluatePassportRequirements(draftCust, passportRules);
    if (evalRes.autoProfession) {
      draftCust.profession = evalRes.autoProfession;
    } else if (evalRes.demographics.age !== null && evalRes.demographics.age > passportRules.studentMaxAge) {
      if (draftCust.profession === "طفل" || draftCust.profession === "طالب") {
        draftCust.profession = "";
      }
    }

    return draftCust;
  };

  // Group available potential customers by familyGroupId (keeping members consecutive in exact entered order)
  const groupedAvailableProspects = useMemo(() => {
    const available = potentialCustomers.filter((p) => p.status !== "تم_التحويل_لفاتورة");
    const groups: {
      key: string;
      familyGroupId?: string;
      label: string;
      members: PotentialCustomer[];
    }[] = [];
    const groupById = new Map<string, (typeof groups)[number]>();

    for (const p of available) {
      if (p.familyGroupId) {
        const existing = groupById.get(p.familyGroupId);
        if (existing) {
          existing.members.push(p);
        } else {
          const headName = p.arabicName.trim().split(/\s+/).slice(0, 3).join(" ");
          const newGroup = {
            key: p.familyGroupId,
            familyGroupId: p.familyGroupId,
            label: p.familyGroupLabel || `أسرة ${headName}`,
            members: [p],
          };
          groupById.set(p.familyGroupId, newGroup);
          groups.push(newGroup);
        }
      } else {
        groups.push({
          key: p.id,
          label: p.arabicName,
          members: [p],
        });
      }
    }

    const term = prospectSearchTerm.trim().toLowerCase();
    if (!term) return groups;

    return groups.filter((group) => {
      if (group.label.toLowerCase().includes(term)) return true;
      return group.members.some((p) => {
        const nMatch = p.arabicName?.toLowerCase().includes(term);
        const enMatch = p.englishName?.toLowerCase().includes(term);
        const nidMatch = p.nationalId?.includes(term);
        const pMatch = p.profession?.toLowerCase().includes(term);
        const phMatch = p.phone?.includes(term);
        return Boolean(nMatch || enMatch || nidMatch || pMatch || phMatch);
      });
    });
  }, [potentialCustomers, prospectSearchTerm]);

  const applyPrimaryPhoneToFamily = (list: CustomerInput[]): CustomerInput[] => {
    const primaryPhone =
      list[0]?.phone?.trim() ||
      list.find((c) => c.phone?.trim())?.phone?.trim() ||
      "";
    if (!primaryPhone) return list;
    return list.map((c) => (c.phone?.trim() ? c : { ...c, phone: primaryPhone }));
  };

  const insertProspectsIntoInvoice = (prospectsList: PotentialCustomer[]) => {
    if (prospectsList.length === 0) return;
    const newCustomers = applyPrimaryPhoneToFamily(
      prospectsList.map((p) => buildCustomerInputFromProspect(p))
    );
    setCustomers(newCustomers);
    setCollapsedCustomers({});
    setCollapsedServices({});
    setIsSelectProspectModalOpen(false);
    setSelectedProspectIds([]);
  };

  // Auto pre-fill if initialCustomersToCreate (single or entire family) is provided from Potential Customers tab
  useEffect(() => {
    const incoming =
      initialCustomersToCreate && initialCustomersToCreate.length > 0
        ? initialCustomersToCreate
        : initialCustomerToCreate
          ? [initialCustomerToCreate]
          : [];
    if (incoming.length > 0) {
      const prefilledList = applyPrimaryPhoneToFamily(
        incoming.map((p) => buildCustomerInputFromProspect(p))
      );
      setCustomers(prefilledList);
      setCollapsedCustomers({});
      setCollapsedServices({});
    }
  }, [initialCustomersToCreate, initialCustomerToCreate]);

  // Handle confirming selection of customers from potential customers list (preserving family order)
  const handleConfirmSelectProspects = () => {
    const orderedSelected = groupedAvailableProspects
      .flatMap((g) => g.members)
      .filter((p) => selectedProspectIds.includes(p.id));

    if (orderedSelected.length === 0) {
      setIsSelectProspectModalOpen(false);
      return;
    }

    insertProspectsIntoInvoice(orderedSelected);
  };

  // Handle scanned customer direct insertion (supports targeting a specific customer card or appending)
  const handleScannedCustomerDirect = (
    cust: Partial<PotentialCustomer>,
    _useImmediately?: boolean,
    meta?: DocumentScanMeta
  ) => {
    const cleanArabic = (cust.arabicName || "").trim();
    const cleanNid = (cust.nationalId || "").replace(/\D/g, "").slice(0, 14);
    const computedBirth =
      (cust.birthDate || "").trim() ||
      (cleanNid.length >= 7 ? calculateBirthDateFromNationalId(cleanNid) : "");

    let resolvedEnglish = (cust.englishName || "").trim().toUpperCase();
    if (!resolvedEnglish && cleanArabic) {
      try {
        const breakdown = breakdownArabicName(cleanArabic, dictionary);
        if (breakdown?.assembledEnglish) {
          resolvedEnglish = breakdown.assembledEnglish.toUpperCase();
        }
      } catch {}
    }

    const filledFields: string[] = [];
    if (cleanArabic) filledFields.push("الاسم العربي");
    if (resolvedEnglish) filledFields.push("الاسم الإنجليزي");
    if (cleanNid) filledFields.push("الرقم القومي");
    if (computedBirth) filledFields.push("تاريخ الميلاد");
    if (cust.profession?.trim()) filledFields.push("المهنة");
    if (cust.phone?.trim()) filledFields.push("الهاتف");
    if (cust.applicantCapacity?.trim()) filledFields.push("صفة مقدم الطلب");

    const targetIdx =
      scannerTargetIdx !== null && customers[scannerTargetIdx]
        ? scannerTargetIdx
        : customers.length === 1 && !customers[0].arabicName.trim() && !customers[0].nationalId.trim()
          ? 0
          : null;

    if (targetIdx !== null) {
      setCustomers((prev) => {
        if (!prev[targetIdx]) return prev;
        const next = [...prev];
        const current = { ...next[targetIdx] };

        if (cleanArabic) current.arabicName = cleanArabic;
        if (resolvedEnglish) {
          current.englishName = resolvedEnglish;
        }
        if (cleanNid) current.nationalId = cleanNid;
        if (computedBirth) current.birthDate = computedBirth;
        if (cust.profession?.trim()) current.profession = cust.profession.trim().slice(0, 32);
        if (cust.phone?.trim()) {
          current.phone = cust.phone.replace(/\D/g, "");
        } else if (targetIdx > 0 && !current.phone.trim() && prev[0]?.phone?.trim()) {
          current.phone = prev[0].phone.trim();
        }
        if (cust.applicantCapacity?.trim()) current.applicantCapacity = cust.applicantCapacity.trim();

        current.passportReview = syncPassportReviewForDemographics(current, passportRules);
        const evalRes = evaluatePassportRequirements(current, passportRules);
        if (evalRes.autoProfession) {
          current.profession = evalRes.autoProfession;
        } else if (
          evalRes.demographics.age !== null &&
          evalRes.demographics.age > passportRules.studentMaxAge &&
          !cust.profession?.trim() &&
          (current.profession === "طفل" || current.profession === "طالب")
        ) {
          current.profession = "";
        }

        next[targetIdx] = current;
        return next;
      });

      setErrors((prev) => {
        const next = { ...prev };
        [
          `c-${targetIdx}-arabicName`,
          `c-${targetIdx}-englishName`,
          `c-${targetIdx}-nationalId`,
          `c-${targetIdx}-profession`,
          `c-${targetIdx}-phone`,
          `c-${targetIdx}-applicantCapacity`,
        ].forEach((k) => delete next[k]);
        return next;
      });

      if (filledFields.length > 0) {
        setScanFeedbackByCustomer((prev) => ({
          ...prev,
          [targetIdx]: {
            type: "success",
            text: `تم استخراج وإدراج الحقول من الصورة: ${filledFields.join("، ")}`,
          },
        }));
      }
    } else {
      const newIdx = customers.length;
      const newCustomerInput: CustomerInput = {
        arabicName: cleanArabic,
        englishName: resolvedEnglish,
        englishNameOption: "",
        nationalId: cleanNid,
        birthDate: computedBirth,
        profession: (cust.profession || "").trim().slice(0, 32),
        phone: (cust.phone || "").replace(/\D/g, ""),
        applicantCapacity: (cust.applicantCapacity || "").trim(),
        passportReview: {},
        services: [
          {
            serviceId: "",
            quantity: 1,
            price: 0,
            deliveryDate: "",
          },
        ],
      };
      newCustomerInput.passportReview = syncPassportReviewForDemographics(newCustomerInput, passportRules);
      const newEval = evaluatePassportRequirements(newCustomerInput, passportRules);
      if (newEval.autoProfession) {
        newCustomerInput.profession = newEval.autoProfession;
      }

      setCustomers((prev) => [
        ...prev,
        {
          ...newCustomerInput,
          phone: newCustomerInput.phone || prev[0]?.phone?.trim() || "",
        },
      ]);
      setCollapsedCustomers(() => {
        const next: Record<number, boolean> = {};
        for (let i = 0; i < newIdx; i++) {
          next[i] = true;
        }
        next[newIdx] = false;
        return next;
      });
      if (filledFields.length > 0) {
        setScanFeedbackByCustomer((prev) => ({
          ...prev,
          [newIdx]: {
            type: "success",
            text: `تم إضافة العميل من الصورة: ${filledFields.join("، ")}`,
          },
        }));
      }
      setTimeout(() => {
        document.getElementById(`invoice-customer-card-${newIdx}`)?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }, 60);
    }

    setScannerTargetIdx(null);
  };

  function createEmptyCustomer(): CustomerInput {
    return {
      arabicName: "",
      englishName: "",
      englishNameOption: "",
      nationalId: "",
      birthDate: "",
      phone: "",
      profession: "",
      applicantCapacity: "",
      passportReview: {},
      services: [
        {
          serviceId: "",
          quantity: 1,
          price: 0,
          deliveryDate: ""
        }
      ]
    };
  }

  const isMandatoryPassportTranslationOption = (opt?: CustomerInput["englishNameOption"]) =>
    opt === "previous" || opt === "different_from_previous" || opt === "client_authorization";

  const isFixedArabicEnglishOption = (opt?: CustomerInput["englishNameOption"]) =>
    opt === "previous" || opt === "different_from_previous" || opt === "client_authorization";

  const getFixedEnglishOptionText = (opt?: CustomerInput["englishNameOption"]) =>
    opt === "previous"
      ? "نفس ترجمة الجواز السابق"
      : opt === "different_from_previous"
        ? "الترجمة مختلفة عن الجواز السابق"
        : opt === "client_authorization"
          ? "من واقع تفويض العميل"
          : "";

  // Check if any selected service across the whole invoice starts with # or ##
  // This governs the visibility of English Name, National ID, and Profession
  const isPassportRelated = (customer: CustomerInput) => {
    return customer.services.some(s => {
      if (!s.serviceId) return false;
      const matchedSrv = services.find(srv => srv.id === s.serviceId || srv.name === s.serviceId);
      if (!matchedSrv) return false;
      return matchedSrv.name.startsWith("#") || matchedSrv.name.startsWith("##");
    });
  };

  // Extract Birth Date from National ID
  const calculateBirthDateFromNationalId = (nid: string): string => {
    if (!nid || nid.length < 7) return "";
    const cleanId = nid.trim();
    if (!/^\d+$/.test(cleanId)) return "";

    const centuryDigit = parseInt(cleanId[0]);
    const yy = cleanId.substring(1, 3);
    const mm = cleanId.substring(3, 5);
    const dd = cleanId.substring(5, 7);

    let year = 1900 + parseInt(yy);
    if (centuryDigit === 3) {
      year = 2000 + parseInt(yy);
    } else if (centuryDigit === 2) {
      year = 1900 + parseInt(yy);
    } else {
      // General fallbacks if code starts with something else
      return "";
    }

    // Verify valid months and days
    const month = parseInt(mm);
    const day = parseInt(dd);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return "";
    }

    return `${year}/${mm}/${dd}`; // YYYY/MM/DD
  };

  // Calculate citizen age from Birth Date or National ID (for # / ## passport services)
  const calculateCustomerAgeInfo = (
    birthDate?: string,
    nationalId?: string
  ): { years: number; label: string; isMinor: boolean } | null => {
    const raw = (birthDate || "").trim() || calculateBirthDateFromNationalId(nationalId || "");
    if (!raw) return null;

    let year = 0;
    let month = 0;
    let day = 0;

    const ymdMatch = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    const dmyMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (ymdMatch) {
      year = parseInt(ymdMatch[1], 10);
      month = parseInt(ymdMatch[2], 10);
      day = parseInt(ymdMatch[3], 10);
    } else if (dmyMatch) {
      day = parseInt(dmyMatch[1], 10);
      month = parseInt(dmyMatch[2], 10);
      year = parseInt(dmyMatch[3], 10);
    } else {
      return null;
    }

    if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;

    const now = new Date();
    let years = now.getFullYear() - year;
    const currentMonth = now.getMonth() + 1;
    const currentDay = now.getDate();
    if (currentMonth < month || (currentMonth === month && currentDay < day)) {
      years -= 1;
    }
    if (years < 0 || years > 130) return null;

    let label: string;
    if (years === 0) {
      let months = (now.getFullYear() - year) * 12 + (currentMonth - month);
      if (currentDay < day) months -= 1;
      months = Math.max(0, months);
      label =
        months === 0
          ? "أقل من شهر"
          : months === 1
            ? "شهر واحد"
            : months === 2
              ? "شهران"
              : months <= 10
                ? `${months} شهور`
                : `${months} شهراً`;
    } else if (years === 1) {
      label = "سنة واحدة";
    } else if (years === 2) {
      label = "سنتان";
    } else if (years <= 10) {
      label = `${years} سنوات`;
    } else {
      label = `${years} سنة`;
    }

    return { years, label, isMinor: years < 16 };
  };

  // Detect language mismatch across any active customer input fields
  const activeLanguageMismatch = React.useMemo(() => {
    for (let idx = 0; idx < customers.length; idx++) {
      const cust = customers[idx];
      // 1. Arabic Name: typed English
      if (/[a-zA-Z]/.test(cust.arabicName)) {
        return {
          customerIndex: idx + 1,
          fieldName: "الاسم العربي",
          expectedLang: "العربية",
          wrongLang: "الإنجليزية",
          keyHint: "التحويل إلى العربية (Alt + Shift)",
          sampleText: cust.arabicName,
        };
      }
      // 2. Profession: typed English
      if (/[a-zA-Z]/.test(cust.profession)) {
        return {
          customerIndex: idx + 1,
          fieldName: "المهنة",
          expectedLang: "العربية",
          wrongLang: "الإنجليزية",
          keyHint: "التحويل إلى العربية (Alt + Shift)",
          sampleText: cust.profession,
        };
      }
      // 3. English Name: typed Arabic (only if not one of the fixed Arabic passport translation choices)
      if (
        !isFixedArabicEnglishOption(cust.englishNameOption) &&
        cust.englishName &&
        cust.englishName !== "نفس ترجمة الجواز السابق" &&
        cust.englishName !== "الترجمة مختلفة عن الجواز السابق" &&
        cust.englishName !== "من واقع تفويض العميل" &&
        /[\u0600-\u06FF]/.test(cust.englishName)
      ) {
        return {
          customerIndex: idx + 1,
          fieldName: "الاسم باللغة الإنجليزية",
          expectedLang: "الإنجليزية",
          wrongLang: "العربية",
          keyHint: "التحويل إلى الإنجليزية (Alt + Shift)",
          sampleText: cust.englishName,
        };
      }
    }

    // 4. Missing word translation inputs: typed Arabic
    for (const [missingWord, val] of Object.entries(missingWordInputs)) {
      if (typeof val === "string" && /[\u0600-\u06FF]/.test(val)) {
        return {
          customerIndex: 1,
          fieldName: `ترجمة المقطع (${missingWord}) بالإنجليزية`,
          expectedLang: "الإنجليزية",
          wrongLang: "العربية",
          keyHint: "التحويل إلى الإنجليزية (Alt + Shift)",
          sampleText: val,
        };
      }
    }

    return null;
  }, [customers, missingWordInputs]);

  // Audible warning chime when mismatch is detected
  useEffect(() => {
    if (activeLanguageMismatch) {
      playLanguageWarningSound();
    }
  }, [activeLanguageMismatch?.fieldName, activeLanguageMismatch?.customerIndex, activeLanguageMismatch?.wrongLang]);

  // Handler for service dropdown selection
  const handleServiceChange = (cIdx: number, sIdx: number, val: string) => {
    const wasUnlocked = customers[cIdx].services.some(
      (s) => Boolean(s.serviceId) && services.some((srv) => srv.id === s.serviceId || srv.name === s.serviceId)
    );

    const updated = [...customers];
    const item = updated[cIdx].services[sIdx];
    item.serviceId = val;

    const matched = services.find(s => s.id === val || s.name === val);
    const isPass = matched?.name?.trim().startsWith("#");
    if (isPass) {
      item.quantity = 1;
    } else {
      item.fineName = "";
      item.fineAmount = 0;
      item.fines = [];
    }

    if (matched) {
      item.price = (matched.govPrice + (item.fineAmount || 0) + matched.officeFee) * item.quantity;
    } else {
      item.price = 0;
      item.deliveryDate = "";
    }

    // Recalculate sequential delivery dates for all services of this customer:
    // If multiple services are selected, service 2 starts after service 1 finishes, service 3 after service 2, etc.
    const customHolidays = settings.customHolidays || [];
    updated[cIdx].services = recalculateCustomerServicesDeliveryDates(
      updated[cIdx].services,
      new Date(),
      services,
      customHolidays,
      settings.includeSaturdayAsWeekend !== false
    );

    const nowUnlocked = updated[cIdx].services.some(
      (s) => Boolean(s.serviceId) && services.some((srv) => srv.id === s.serviceId || srv.name === s.serviceId)
    );

    if (matched && errors[`c-${cIdx}-s-${sIdx}-id`]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[`c-${cIdx}-s-${sIdx}-id`];
        return next;
      });
    }

    if (isPass) {
      updated[cIdx] = syncQualificationFineOnCustomer(updated[cIdx]);
    }

    setCustomers(updated);

    // Automatically collapse this service card once a valid service is selected so it doesn't occupy vertical space
    const serviceKey = `${cIdx}-${sIdx}`;
    setCollapsedServices((prev) => ({
      ...prev,
      [serviceKey]: Boolean(matched),
    }));

    // Once a valid service is picked, reopen Step 2 customer inputs and focus the appropriate zone
    if (matched) {
      setCollapsedStep2ByCustomer((prev) => ({ ...prev, [cIdx]: false }));
      if (isPass) {
        const row1Ready = isPassportRow1Complete(updated[cIdx], cIdx);
        setActivePassportZone((prev) => ({
          ...prev,
          [cIdx]: row1Ready ? "row2" : "row1",
        }));
      }
    }

    // Smooth counter workflow: once the first valid service is selected, auto-focus the first field (Phone for passports, Arabic name otherwise)
    if (!wasUnlocked && nowUnlocked) {
      setTimeout(() => {
        const firstInputId = isPass ? `customer-phone-${cIdx}` : `customer-arabic-name-${cIdx}`;
        const firstInput =
          (document.getElementById(firstInputId) as HTMLInputElement | null) ||
          (document.getElementById(`customer-arabic-name-${cIdx}`) as HTMLInputElement | null);
        firstInput?.focus();
      }, 60);
    }
  };

  const handleQtyChange = (cIdx: number, sIdx: number, qty: number) => {
    const updated = [...customers];
    const item = updated[cIdx].services[sIdx];
    const matched = services.find(s => s.id === item.serviceId || s.name === item.serviceId);
    const isPass = Boolean(matched?.name?.trim().startsWith("#"));
    item.quantity = isPass ? 1 : Math.max(1, qty);

    if (matched) {
      item.price = (matched.govPrice + (item.fineAmount || 0) + matched.officeFee) * item.quantity;
    }

    // Recalculate sequential delivery dates for all services of this customer
    const customHolidays = settings.customHolidays || [];
    updated[cIdx].services = recalculateCustomerServicesDeliveryDates(
      updated[cIdx].services,
      new Date(),
      services,
      customHolidays,
      settings.includeSaturdayAsWeekend !== false
    );

    setCustomers(updated);
  };

  // Multi-fine support handlers for passport services (User requirement: امكانية اختيار اكثر من غرامة لنفس الشخص)
  const handleAddFineToService = (cIdx: number, sIdx: number, fineNameVal: string) => {
    if (!fineNameVal) return;
    const updated = [...customers];
    const item = updated[cIdx].services[sIdx];
    if (!Array.isArray(item.fines)) {
      item.fines = [];
      if (item.fineName || (item.fineAmount && item.fineAmount > 0)) {
        item.fines.push({ name: item.fineName || "غرامة حكومية", amount: item.fineAmount || 0 });
      }
    }

    if (fineNameVal === "__custom__") {
      item.fines.push({ name: "غرامة مخصصة", amount: 500 });
    } else {
      const found = governmentFines.find((f) => f.name === fineNameVal);
      item.fines.push({ name: fineNameVal, amount: found ? found.amount : 0 });
    }

    item.fineAmount = item.fines.reduce((sum, f) => sum + (f.amount || 0), 0);
    item.fineName = item.fines.map((f) => f.name).join(" + ");

    const matched = services.find((s) => s.id === item.serviceId || s.name === item.serviceId);
    if (matched) {
      item.price = (matched.govPrice + (item.fineAmount || 0) + matched.officeFee) * item.quantity;
    }
    setCustomers(updated);
  };

  const handleUpdateFineInService = (cIdx: number, sIdx: number, fIdx: number, patch: Partial<{ name: string; amount: number }>) => {
    const updated = [...customers];
    const item = updated[cIdx].services[sIdx];
    if (!Array.isArray(item.fines)) {
      item.fines = [];
      if (item.fineName || (item.fineAmount && item.fineAmount > 0)) {
        item.fines.push({ name: item.fineName || "غرامة حكومية", amount: item.fineAmount || 0 });
      }
    }
    if (item.fines[fIdx]) {
      item.fines[fIdx] = { ...item.fines[fIdx], ...patch };
      if (patch.amount !== undefined) {
        item.fines[fIdx].amount = Math.max(0, patch.amount);
      }
    }
    item.fineAmount = item.fines.reduce((sum, f) => sum + (f.amount || 0), 0);
    item.fineName = item.fines.map((f) => f.name).join(" + ");

    const matched = services.find((s) => s.id === item.serviceId || s.name === item.serviceId);
    if (matched) {
      item.price = (matched.govPrice + (item.fineAmount || 0) + matched.officeFee) * item.quantity;
    }
    setCustomers(updated);
  };

  const handleRemoveFineFromService = (cIdx: number, sIdx: number, fIdx: number) => {
    const updated = [...customers];
    const item = updated[cIdx].services[sIdx];
    if (Array.isArray(item.fines)) {
      item.fines = item.fines.filter((_, i) => i !== fIdx);
    }
    item.fineAmount = (item.fines || []).reduce((sum, f) => sum + (f.amount || 0), 0);
    item.fineName = (item.fines || []).map((f) => f.name).join(" + ");

    const matched = services.find((s) => s.id === item.serviceId || s.name === item.serviceId);
    if (matched) {
      item.price = (matched.govPrice + (item.fineAmount || 0) + matched.officeFee) * item.quantity;
    }
    setCustomers(updated);
  };

  const handleRemoveAllFines = (cIdx: number, sIdx: number) => {
    const updated = [...customers];
    const item = updated[cIdx].services[sIdx];
    item.fines = [];
    item.fineName = "";
    item.fineAmount = 0;
    const matched = services.find((s) => s.id === item.serviceId || s.name === item.serviceId);
    if (matched) {
      item.price = (matched.govPrice + matched.officeFee) * item.quantity;
    }
    setCustomers(updated);
  };

  const resolveQualificationFine = (): { name: string; amount: number } => {
    const qualNorm = normalizeArabic("مؤهل");
    const guaranteeNorm = normalizeArabic("ضمان");
    const matchedQual =
      governmentFines.find((f) => normalizeArabic(f.name || "").includes(qualNorm)) ||
      governmentFines.find((f) => normalizeArabic(f.name || "").includes(guaranteeNorm));
    if (matchedQual) {
      return {
        name: matchedQual.name,
        amount: Number(matchedQual.amount) || passportRules.guaranteeAmountEgp,
      };
    }
    return {
      name: "عدم وجود مؤهل",
      amount: passportRules.guaranteeAmountEgp,
    };
  };

  const isQualificationFineName = (fineName: string, resolvedName: string): boolean => {
    const trimmed = (fineName || "").trim();
    if (!trimmed) return false;
    if (trimmed === resolvedName.trim()) return true;
    const norm = normalizeArabic(trimmed);
    return (
      norm.includes(normalizeArabic("مؤهل")) ||
      norm.includes(normalizeArabic("ضمان"))
    );
  };

  const syncQualificationFineOnCustomer = (cust: CustomerInput): CustomerInput => {
    const evalRes = evaluatePassportRequirements(cust, passportRules);
    const review = cust.passportReview || {};
    const shouldApply = Boolean(
      evalRes.needsEducationCheck &&
        review.educationProof === "no_qualification" &&
        review.travelValidity === "all_countries_guarantee"
    );

    const qualFine = resolveQualificationFine();
    const passportServiceIndices: number[] = [];
    cust.services.forEach((srv, idx) => {
      const matched = services.find((s) => s.id === srv.serviceId || s.name === srv.serviceId);
      if (matched?.name?.trim().startsWith("#")) {
        passportServiceIndices.push(idx);
      }
    });

    if (passportServiceIndices.length === 0) return cust;

    const getNormalizedFines = (srv: CustomerInput["services"][number]) => {
      if (Array.isArray(srv.fines)) return [...srv.fines];
      if (srv.fineName || (srv.fineAmount && srv.fineAmount > 0)) {
        return [{ name: srv.fineName || "غرامة حكومية", amount: srv.fineAmount || 0 }];
      }
      return [];
    };

    const alreadyHasQualFine = passportServiceIndices.some((idx) =>
      getNormalizedFines(cust.services[idx]).some((f) =>
        isQualificationFineName(f.name, qualFine.name)
      )
    );

    if (shouldApply && alreadyHasQualFine) return cust;
    if (!shouldApply && !alreadyHasQualFine) return cust;

    const nextServices = cust.services.map((srv, idx) => {
      if (!passportServiceIndices.includes(idx)) return srv;
      const matched = services.find((s) => s.id === srv.serviceId || s.name === srv.serviceId);
      const currentFines = getNormalizedFines(srv);
      let nextFines = currentFines;

      if (shouldApply) {
        if (idx === passportServiceIndices[0]) {
          nextFines = [...currentFines, { name: qualFine.name, amount: qualFine.amount }];
        } else {
          return srv;
        }
      } else {
        const filtered = currentFines.filter(
          (f) => !isQualificationFineName(f.name, qualFine.name)
        );
        if (filtered.length === currentFines.length) return srv;
        nextFines = filtered;
      }

      const nextFineAmount = nextFines.reduce((sum, f) => sum + (f.amount || 0), 0);
      const nextFineName = nextFines.map((f) => f.name).join(" + ");
      const nextPrice = matched
        ? (matched.govPrice + nextFineAmount + matched.officeFee) * srv.quantity
        : srv.price;

      return {
        ...srv,
        fines: nextFines,
        fineAmount: nextFineAmount,
        fineName: nextFineName,
        price: nextPrice,
      };
    });

    return {
      ...cust,
      services: nextServices,
    };
  };

  const handleNationalIdChange = (cIdx: number, val: string) => {
    const updated = [...customers];
    const numeric = normalizeDigits(val).replace(/\D/g, "").substring(0, 14); // numeric and 14 chars max
    updated[cIdx] = { ...updated[cIdx], nationalId: numeric };
    
    // Automatically extract birth date internally (birthDate input remains hidden)
    if (numeric.length >= 7) {
      updated[cIdx].birthDate = calculateBirthDateFromNationalId(numeric);
    } else {
      updated[cIdx].birthDate = "";
    }

    updated[cIdx].passportReview = syncPassportReviewForDemographics(updated[cIdx], passportRules);
    const evalRes = evaluatePassportRequirements(updated[cIdx], passportRules);
    const autoProf = getAutoProfessionForAge(evalRes.demographics.age, passportRules);
    if (autoProf) {
      updated[cIdx].profession = autoProf;
    } else if (
      evalRes.demographics.age !== null &&
      evalRes.demographics.age > passportRules.studentMaxAge &&
      (updated[cIdx].profession === "طفل" || updated[cIdx].profession === "طالب")
    ) {
      updated[cIdx].profession = "";
    }
    updated[cIdx] = syncQualificationFineOnCustomer(updated[cIdx]);
    setCustomers(updated);

    const parsed = parseEgyptianNationalId(numeric, passportRules.abroadGovCode);
    if (parsed.valid) {
      setErrors((prev) => {
        if (!prev[`c-${cIdx}-nationalId`] && !prev[`c-${cIdx}-passportReview`]) return prev;
        const next = { ...prev };
        delete next[`c-${cIdx}-nationalId`];
        if (autoProf) {
          delete next[`c-${cIdx}-profession`];
        }
        return next;
      });
      // Auto-collapse Profession + National ID row immediately once 14-digit valid NID & Arabic profession are both ready
      const profReady =
        updated[cIdx].profession.trim().length > 0 &&
        !/[a-zA-Z]/.test(updated[cIdx].profession);
      if (profReady) {
        setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: true }));
      }
    }
  };

  const handlePassportReviewChange = (
    cIdx: number,
    nextReview: CustomerInput["passportReview"],
    suggestedProfession?: string
  ) => {
    setCustomers((prev) => {
      const updated = [...prev];
      if (!updated[cIdx]) return prev;
      const nextCust: CustomerInput = {
        ...updated[cIdx],
        passportReview: nextReview,
      };
      if (suggestedProfession !== undefined) {
        nextCust.profession = suggestedProfession;
      }
      updated[cIdx] = syncQualificationFineOnCustomer(nextCust);
      if (isPassportRow2InputsComplete(updated[cIdx])) {
        setCollapsedRow2Inputs((cPrev) => (cPrev[cIdx] ? cPrev : { ...cPrev, [cIdx]: true }));
      }
      return updated;
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next[`c-${cIdx}-passportReview`];
      if (suggestedProfession) {
        delete next[`c-${cIdx}-profession`];
      }
      return next;
    });
  };

  const isPassportRow2InputsComplete = (cust: CustomerInput): boolean => {
    const profOk = cust.profession.trim().length > 0 && !/[a-zA-Z]/.test(cust.profession);
    const parsed = parseEgyptianNationalId(cust.nationalId, passportRules.abroadGovCode);
    return profOk && parsed.valid;
  };

  const isPassportRow1Complete = (cust: CustomerInput, cIdx: number): boolean => {
    const cleanPhone = (cust.phone || "").trim();
    const phoneOk = cIdx === 0 ? cleanPhone.length >= 11 : true;
    const nameOk = cust.arabicName.trim().length >= 2 && !/[a-zA-Z]/.test(cust.arabicName);
    const capacityOk = Boolean(cust.applicantCapacity && cust.applicantCapacity.trim());
    const translationOk = isMandatoryPassportTranslationOption(cust.englishNameOption);
    return phoneOk && nameOk && capacityOk && translationOk;
  };

  const advanceToPassportRow2 = (cIdx: number, nextCust: CustomerInput) => {
    if (!isPassportRow1Complete(nextCust, cIdx)) return;
    setActivePassportZone((prev) => ({ ...prev, [cIdx]: "row2" }));
    window.setTimeout(() => {
      const targetId = nextCust.profession.trim()
        ? `customer-national-id-${cIdx}`
        : `customer-profession-${cIdx}`;
      const el = document.getElementById(targetId) as HTMLInputElement | null;
      el?.focus();
    }, 60);
  };

  const handlePhoneChange = (cIdx: number, val: string) => {
    const numeric = val.replace(/\D/g, ""); // allow digits only
    setCustomers((prev) => {
      const prevPrimaryPhone = prev[0]?.phone || "";
      return prev.map((cust, idx) => {
        if (idx === cIdx) {
          return { ...cust, phone: numeric };
        }
        // Automatically mirror the primary customer's mobile number to all additional family members
        // unless a member already has a different custom number entered
        if (cIdx === 0 && idx > 0 && (!cust.phone.trim() || cust.phone === prevPrimaryPhone)) {
          return { ...cust, phone: numeric };
        }
        return cust;
      });
    });
    // Clear stale verification banner if the phone number changed
    setPhoneVerifyStatus((prev) => {
      if (prev[cIdx] && prev[cIdx].phone !== numeric) {
        const next = { ...prev };
        delete next[cIdx];
        return next;
      }
      return prev;
    });
  };

  // Automatically send First-Contact WhatsApp template when exiting the phone field to verify the number is valid & registered
  const handlePhoneBlur = async (cIdx: number, forceRetry = false) => {
    const cust = customers[cIdx];
    const rawPhone = (cust?.phone || "").trim();
    if (!rawPhone) return;

    // Require a complete phone number (11 digits for Egyptian mobile or valid international E.164 >= 10 digits)
    const digitsOnly = rawPhone.replace(/\D/g, "");
    const e164 = normalizePhoneToE164(rawPhone);
    if (!e164 || digitsOnly.length < 11) return;

    if (!forceRetry && verifiedPhonesRef.current.has(digitsOnly)) {
      return;
    }

    verifiedPhonesRef.current.add(digitsOnly);
    setPhoneVerifyStatus((prev) => ({
      ...prev,
      [cIdx]: {
        phone: rawPhone,
        state: "sending",
        message: "جاري إرسال رسالة قالب عميل أول مرة للتحقق من صحة الرقم...",
      },
    }));

    try {
      const customerName = cust?.arabicName?.trim() || "";
      const topic = "تأكيد تسجيل رقم الواتساب الخاص بمعاملتكم في المكتب";
      const freeTextBody = generateFirstContactWhatsAppMessage({
        customerName,
        topic,
        employeeName: activeEmployee?.name,
        settings,
      });
      const variables = buildFirstContactTemplateVariables({
        customerName,
        topic,
        employeeName: activeEmployee?.name,
        settings,
        fullMessage: freeTextBody,
      });

      const result = await dispatchWhatsAppViaMojeebSmart({
        scenario: "firstContact",
        settings,
        to: rawPhone,
        freeTextBody,
        variables,
        idempotencyKey: `phone-verify-${digitsOnly}-${Math.floor(Date.now() / 15000)}`,
      });

      if (!result.success) {
        verifiedPhonesRef.current.delete(digitsOnly);
        playLanguageWarningSound(true);
        setPhoneVerifyStatus((prev) => ({
          ...prev,
          [cIdx]: {
            phone: rawPhone,
            state: "error",
            message: result.error
              ? `تعذر التحقق من الرقم (قد يكون غير صحيح أو غير مسجل): ${result.error}`
              : "تعذر إرسال رسالة التحقق — تأكد من صحة الرقم أو تسجيله على واتساب.",
          },
        }));
        return;
      }

      const modeText =
        result.dispatchMode === "template" && result.templateName
          ? `قالب "${result.templateName}"`
          : "رسالة أول مرة";
      setPhoneVerifyStatus((prev) => ({
        ...prev,
        [cIdx]: {
          phone: rawPhone,
          state: "sent",
          message: `تم إرسال ${modeText} للرقم بنجاح للتحقق من صحته ✓`,
        },
      }));
    } catch (err: any) {
      verifiedPhonesRef.current.delete(digitsOnly);
      playLanguageWarningSound(true);
      setPhoneVerifyStatus((prev) => ({
        ...prev,
        [cIdx]: {
          phone: rawPhone,
          state: "error",
          message: err?.message || "حدث خطأ أثناء إرسال رسالة التحقق للرقم.",
        },
      }));
    }
  };

  const handleProfessionChange = (cIdx: number, val: string) => {
    const updated = [...customers];
    // Limit to exactly 32 letters with spaces
    updated[cIdx].profession = val.substring(0, 32);
    setCustomers(updated);
  };

  // Perform dictionary lookup
  const handleTranslateName = (cIdx: number) => {
    const customer = customers[cIdx];
    if (!customer.arabicName.trim()) {
      alert("الرجاء إدخال الاسم العربي أولاً ليتم ترجمته بالقاموس.");
      return;
    }

    const breakdown = breakdownArabicName(customer.arabicName, dictionary);
    const updated = [...customers];
    if (breakdown.assembledEnglish) {
      updated[cIdx].englishName = breakdown.assembledEnglish;
    }
    setCustomers(updated);
  };

  const handleSaveMissingWord = async (cIdx: number, arWord: string, providedEn?: string) => {
    const enVal = (providedEn || missingWordInputs[arWord] || "").trim().toUpperCase();
    if (!enVal) {
      alert(`الرجاء إدخال ترجمة المقطع (${arWord}) بالإنجليزية أولاً.`);
      return;
    }
    setSavingWord(arWord);
    try {
      const updatedDict = await saveDictionaryWord(arWord, enVal);
      if (onDictionaryUpdated) {
        onDictionaryUpdated(updatedDict);
      }
      // Re-evaluate customer's full name with the updated dictionary
      const cust = customers[cIdx];
      const newBreakdown = breakdownArabicName(cust.arabicName, updatedDict);
      const updated = [...customers];
      if (newBreakdown.assembledEnglish) {
        updated[cIdx].englishName = newBreakdown.assembledEnglish;
      }
      setCustomers(updated);
      setMissingWordInputs(prev => {
        const next = { ...prev };
        delete next[arWord];
        return next;
      });
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء حفظ الاسم في القاموس وجوجل شيت.");
    } finally {
      setSavingWord(null);
    }
  };

  const addCustomer = () => {
    const newIdx = customers.length;
    setCustomers((prev) => [
      ...prev,
      {
        ...createEmptyCustomer(),
        phone: prev[0]?.phone?.trim() || "",
      },
    ]);
    // Auto-collapse previous customer(s) so the screen stays focused on the newly added family member
    setCollapsedCustomers(() => {
      const next: Record<number, boolean> = {};
      for (let i = 0; i < newIdx; i++) {
        next[i] = true;
      }
      next[newIdx] = false;
      return next;
    });
    setTimeout(() => {
      const cardEl = document.getElementById(`invoice-customer-card-${newIdx}`);
      cardEl?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      const serviceSelect = document.getElementById(`customer-service-select-${newIdx}-0`) as HTMLSelectElement | null;
      serviceSelect?.focus();
    }, 60);
  };

  const toggleCustomerCollapse = (cIdx: number) => {
    setCollapsedCustomers((prev) => ({ ...prev, [cIdx]: !prev[cIdx] }));
  };

  const removeCustomer = (cIdx: number) => {
    if (customers.length === 1) return;
    const custName = customers[cIdx]?.arabicName?.trim() || `العميل رقم (${cIdx + 1})`;
    const confirmed = window.confirm(`⚠️ تأكيد الحذف:\nهل أنت متأكد من حذف بيانات ${custName} من الفاتورة؟`);
    if (!confirmed) return;

    const updated = customers.filter((_, idx) => idx !== cIdx);
    setCustomers(updated);
    setCollapsedCustomers({});
    setCollapsedServices({});
    setScanFeedbackByCustomer({});
  };

  // Accordion behavior: opening a service automatically collapses every other selected service AND collapses Step 2 to eliminate distraction
  const toggleServiceCollapse = (cIdx: number, sIdx: number) => {
    const serviceKey = `${cIdx}-${sIdx}`;
    const isCurrentlyCollapsed = Boolean(collapsedServices[serviceKey]);
    setCollapsedServices((prev) => {
      const next = { ...prev };
      if (isCurrentlyCollapsed) {
        const cust = customers[cIdx];
        if (cust) {
          cust.services.forEach((otherSrv, otherIdx) => {
            if (otherIdx !== sIdx) {
              const hasObj = services.some(
                (s) => s.id === otherSrv.serviceId || s.name === otherSrv.serviceId
              );
              if (hasObj) {
                next[`${cIdx}-${otherIdx}`] = true;
              }
            }
          });
        }
        next[serviceKey] = false;
      } else {
        next[serviceKey] = true;
      }
      return next;
    });
    // Opening a service collapses Step 2; collapsing the service brings Step 2 right back
    setCollapsedStep2ByCustomer((prev) => ({
      ...prev,
      [cIdx]: isCurrentlyCollapsed,
    }));
  };

  const addServiceToCustomer = (cIdx: number) => {
    const updated = [...customers];
    const newSIdx = updated[cIdx].services.length;
    updated[cIdx].services.push({
      serviceId: "",
      quantity: 1,
      price: 0,
      deliveryDate: ""
    });
    setCustomers(updated);
    setCollapsedServices((prev) => {
      const next = { ...prev };
      // Collapse all previously selected services for this customer so only the new service stays open
      updated[cIdx].services.forEach((otherSrv, otherIdx) => {
        if (otherIdx !== newSIdx) {
          const hasObj = services.some(
            (s) => s.id === otherSrv.serviceId || s.name === otherSrv.serviceId
          );
          if (hasObj) {
            next[`${cIdx}-${otherIdx}`] = true;
          }
        }
      });
      next[`${cIdx}-${newSIdx}`] = false;
      return next;
    });
    // Collapse Step 2 while selecting the newly added service
    setCollapsedStep2ByCustomer((prev) => ({ ...prev, [cIdx]: true }));
    setTimeout(() => {
      const selectEl = document.getElementById(`customer-service-select-${cIdx}-${newSIdx}`) as HTMLSelectElement | null;
      selectEl?.focus();
    }, 30);
  };

  const removeServiceFromCustomer = (cIdx: number, sIdx: number) => {
    const updated = [...customers];
    if (updated[cIdx].services.length === 1) return;
    const srvId = updated[cIdx].services[sIdx]?.serviceId;
    const matched = services.find(s => s.id === srvId || s.name === srvId);
    const srvTitle = matched?.name || srvId || "هذه الخدمة";
    const confirmed = window.confirm(`⚠️ تأكيد الحذف:\nهل أنت متأكد من إزالة خدمة "${srvTitle}" من طلبات هذا العميل؟`);
    if (!confirmed) return;

    updated[cIdx].services = updated[cIdx].services.filter((_, idx) => idx !== sIdx);
    
    // Recalculate remaining services sequentially
    const customHolidays = settings.customHolidays || [];
    updated[cIdx].services = recalculateCustomerServicesDeliveryDates(
      updated[cIdx].services,
      new Date(),
      services,
      customHolidays,
      settings.includeSaturdayAsWeekend !== false
    );

    setCustomers(updated);
    setCollapsedServices((prev) => {
      const next: Record<string, boolean> = {};
      Object.entries(prev).forEach(([key, val]) => {
        const [kC, kS] = key.split("-").map(Number);
        const isCol = Boolean(val);
        if (kC !== cIdx) {
          next[key] = isCol;
        } else if (kS < sIdx) {
          next[key] = isCol;
        } else if (kS > sIdx) {
          next[`${kC}-${kS - 1}`] = isCol;
        }
      });
      return next;
    });
  };

  // Form Validation
  const validateForm = (): boolean => {
    const newErrors: { [key: string]: string } = {};
    let isValid = true;

    customers.forEach((cust, cIdx) => {
      if (!cust.arabicName.trim()) {
        newErrors[`c-${cIdx}-arabicName`] = "الاسم العربي إلزامي للعميل.";
        isValid = false;
      }

      // Check phone (required only for primary customer #1; optional for additional customers on the same invoice)
      const trimmedPhone = cust.phone.trim();
      if (!trimmedPhone) {
        if (cIdx === 0) {
          newErrors[`c-${cIdx}-phone`] = "رقم الهاتف إلزامي للتواصل وإرسال الإشعارات.";
          isValid = false;
        }
      } else if (trimmedPhone.startsWith("01") && trimmedPhone.length !== 11) {
        newErrors[`c-${cIdx}-phone`] = "رقم الهاتف المصري يبدأ بـ 01 ويجب أن يتكون من 11 رقماً.";
        isValid = false;
      }

      // Check passport service flags
      const isPass = isPassportRelated(cust);
      if (isPass) {
        if (!isMandatoryPassportTranslationOption(cust.englishNameOption)) {
          newErrors[`c-${cIdx}-englishName`] =
            "إلزامي: اختر حالة الترجمة (نفس الجواز السابق، أم الترجمة مختلفة عن الجواز السابق، أم من واقع تفويض العميل).";
          isValid = false;
        }
        const cleanNid = normalizeDigits(cust.nationalId || "").replace(/\D/g, "");
        const parsedNid = parseEgyptianNationalId(cleanNid, passportRules.abroadGovCode);
        if (!cleanNid) {
          newErrors[`c-${cIdx}-nationalId`] =
            "الرقم القومي (14 رقماً) إلزامي لخدمات الجوازات لعرض مراجعة المستندات حسب السن والنوع.";
          isValid = false;
        } else if (cleanNid.length !== 14) {
          newErrors[`c-${cIdx}-nationalId`] = "الرقم القومي يجب أن يتكون من 14 رقماً بالكامل.";
          isValid = false;
        } else if (!parsedNid.valid) {
          newErrors[`c-${cIdx}-nationalId`] =
            "الرقم القومي غير صحيح (تحقق من رقم القرن 2 أو 3 وتاريخ الميلاد الصحيح).";
          isValid = false;
        }
        if (!cust.profession.trim()) {
          newErrors[`c-${cIdx}-profession`] = "المهنة إلزامية لخدمات الجوازات لتسجيل المعاملة.";
          isValid = false;
        }
        if (!cust.applicantCapacity || !cust.applicantCapacity.trim()) {
          newErrors[`c-${cIdx}-applicantCapacity`] = "يرجى تحديد صفة مقدم الطلب (بنفسه، الأب، الأم، الزوج...).";
          isValid = false;
        }
        if (parsedNid.valid) {
          const reviewErrs = validatePassportCustomerReview(cust, passportRules);
          if (reviewErrs.length > 0) {
            newErrors[`c-${cIdx}-passportReview`] = reviewErrs.join(" | ");
            isValid = false;
          }
        }
      }

      // Services validation
      cust.services.forEach((srv, sIdx) => {
        if (!srv.serviceId) {
          newErrors[`c-${cIdx}-s-${sIdx}-id`] = "يجب اختيار خدمة صالحة.";
          isValid = false;
        }
      });
    });

    setErrors(newErrors);
    if (!isValid) {
      // Automatically expand any collapsed customer card that has validation errors so the employee sees them immediately
      const errorCustomerIndices = new Set<number>();
      Object.keys(newErrors).forEach((key) => {
        const match = key.match(/^c-(\d+)-/);
        if (match) {
          errorCustomerIndices.add(Number(match[1]));
        }
      });
      if (errorCustomerIndices.size > 0) {
        setCollapsedCustomers((prev) => {
          const next = { ...prev };
          errorCustomerIndices.forEach((idx) => {
            next[idx] = false;
          });
          return next;
        });
        const firstErrIdx = Math.min(...Array.from(errorCustomerIndices));
        const firstErrKey = Object.keys(newErrors)[0];
        setTimeout(() => {
          const targetInput = firstErrKey ? document.getElementsByName(firstErrKey)?.[0] : null;
          if (targetInput) {
            targetInput.scrollIntoView({ behavior: "smooth", block: "center" });
            targetInput.focus();
          } else {
            document.getElementById(`invoice-customer-card-${firstErrIdx}`)?.scrollIntoView({
              behavior: "smooth",
              block: "nearest",
            });
          }
        }, 60);
      }
    }
    return isValid;
  };

  // Submit invoice to database (protected against accidental double-clicks)
  const handleSubmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();

    // Prevent double clicking, dual submission, or rapid re-triggering
    const now = Date.now();
    if (isSubmittingRef.current || loading || now - lastSubmitTimeRef.current < 2000) {
      console.warn("Duplicate invoice submission attempt blocked.");
      return;
    }

    if (!validateForm()) {
      // scroll to errors
      const firstError = Object.keys(errors)[0];
      if (firstError) {
        document.getElementsByName(firstError)?.[0]?.focus();
      }
      return;
    }

    isSubmittingRef.current = true;
    lastSubmitTimeRef.current = now;
    setLoading(true);

    try {
      // User explicit requirement:
      // "عند عمل فواتير خاصة بالجوازات عايز امكانية التعديل فى الاسم المعروض بالانجليزى الذى يتم جلبة من القاموس دون ان يتم حفظة فى قاعدة البيانات حيث ان هذا التعديل بيكون مؤقت فقط خاص لهذا العميل وليس بوجة عام لجميع المواطنين"
      // Custom English name modifications stay strictly on this invoice and are NOT auto-saved to the global dictionary.

      // Calculate totals
      let totalGov = 0;
      let totalOffice = 0;
      let totalAmount = 0;

      const primaryInvoicePhone = (customers[0]?.phone || "").trim();

      const formattedCustomers = customers.map(cust => {
        const isPass = isPassportRelated(cust);
        
        // Recalculate sequential delivery dates right here to guarantee exact accuracy:
        // Service 2 starts after Service 1 completes, Service 3 after Service 2, etc.
        const customHolidays = settings.customHolidays || [];
        const seqServices = recalculateCustomerServicesDeliveryDates(
          cust.services,
          new Date(),
          services,
          customHolidays,
          settings.includeSaturdayAsWeekend !== false
        );

        // Prepare services with resolved names
        const formattedServices = seqServices.map(s => {
          const matched = services.find(srv => srv.id === s.serviceId || srv.name === s.serviceId);
          const serviceName = matched ? matched.name : s.serviceId;
          const isPassService = serviceName.trim().startsWith("#");
          const finalQty = isPassService ? 1 : Math.max(1, s.quantity || 1);
          const fine = s.fineAmount || 0;
          const finalPrice = matched
            ? (matched.govPrice + fine + matched.officeFee) * finalQty
            : s.price;

          if (matched) {
            totalGov += (matched.govPrice + fine) * finalQty;
            totalOffice += matched.officeFee * finalQty;
            totalAmount += (matched.govPrice + fine + matched.officeFee) * finalQty;
          }

          return {
            serviceId: serviceName, // save full name for printing/archiving
            quantity: finalQty,
            price: finalPrice,
            deliveryDate: s.deliveryDate,
            fineName: s.fineName,
            fineAmount: s.fineAmount
          };
        });

        return {
          arabicName: cust.arabicName.trim(),
          englishName: isPass
            ? getFixedEnglishOptionText(cust.englishNameOption)
            : "",
          englishNameOption: isPass ? cust.englishNameOption : "",
          translationCompleted: isPass ? cust.englishNameOption === "previous" : undefined,
          nationalId: isPass ? cust.nationalId : "",
          birthDate: isPass ? cust.birthDate : "",
          phone: cust.phone.trim() || primaryInvoicePhone,
          profession: isPass ? cust.profession.trim() : "",
          applicantCapacity: isPass ? (cust.applicantCapacity?.trim() || "") : "",
          passportReview: isPass ? cust.passportReview : undefined,
          services: formattedServices
        };
      });

      const cleanDate = new Date().toString()
        .replace(/\s*GMT[+-]\d+.*$/i, "")
        .replace(/\s*\([^)]*\)$/i, "")
        .trim();

      const parsedDeferred = Math.max(0, Number(deferredAmountInput) || 0);
      const validDeferred = Math.min(totalAmount, Number(parsedDeferred.toFixed(2)));

      const invoiceData: Partial<Invoice> = {
        status: InvoiceStatus.NEW,
        employeeName: activeEmployee.name,
        customers: formattedCustomers,
        totalGov,
        totalOffice,
        totalAmount,
        date: cleanDate,
        ...(validDeferred > 0
          ? {
              deferredAmount: validDeferred,
              deferredPaidAmount: 0,
              deferredRemaining: validDeferred,
              deferredNotes: deferredNotesInput.trim(),
              deferredRecordedBy: activeEmployee.name,
              deferredRecordedAt: cleanDate,
              deferredPayments: [],
            }
          : {}),
      };

      const created = await createInvoiceOnServer(invoiceData);
      
      onInvoiceCreated(created);
      setLastCreatedInvoice(created);
      setWhatsappNotice(null);
      setWhatsAppGateResolvedInvoiceId(null);
      setPrintInvoice(created);
      setCreatedInvoiceId(created.invoiceId);
      setShowSuccessToast(true);

      // Clear Form
      setCustomers([createEmptyCustomer()]);
      setCollapsedCustomers({});
      setCollapsedServices({});
      setCollapsedStep2ByCustomer({});
      setActivePassportZone({});
      setCollapsedRow2Inputs({});
      setPhoneVerifyStatus({});
      verifiedPhonesRef.current.clear();
      setExpandedServiceDetails({});
      setDeferredAmountInput("");
      setDeferredNotesInput("");
      setScanFeedbackByCustomer({});
      setErrors({});
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء حفظ الفاتورة بالخادم، يرجى المحاولة لاحقاً.");
    } finally {
      setLoading(false);
      // Keep safety lock active for 1.5 seconds after saving to absorb rapid clicks
      setTimeout(() => {
        isSubmittingRef.current = false;
      }, 1500);
    }
  };

  // Automatically trigger dictionary lookup on Arabic Name change or blur if Passport related
  const handleArabicNameChange = (cIdx: number, val: string) => {
    const updated = [...customers];
    updated[cIdx].arabicName = val;
    
    // Auto instant lookup if name matches dictionary and translation option is active
    if (!isFixedArabicEnglishOption(updated[cIdx].englishNameOption) && val.trim().length >= 2) {
      const breakdown = breakdownArabicName(val, dictionary);
      if (breakdown.assembledEnglish) {
        updated[cIdx].englishName = breakdown.assembledEnglish;
      }
    }
    setCustomers(updated);
  };

  const handleArabicNameBlur = (cIdx: number) => {
    const cust = customers[cIdx];
    const isPass = isPassportRelated(cust);
    // Only auto-fill on blur when English name is empty, so temporary manual edits for this customer are never overwritten
    if (isPass && cust.arabicName.trim() && !isFixedArabicEnglishOption(cust.englishNameOption) && !cust.englishName.trim()) {
      const breakdown = breakdownArabicName(cust.arabicName, dictionary);
      if (breakdown.assembledEnglish) {
        const updated = [...customers];
        updated[cIdx].englishName = breakdown.assembledEnglish;
        setCustomers(updated);
      }
    }
  };

  const lastWhatsAppDispatchTime = useRef<number>(0);

  // Mojeeb WhatsApp API welcome message dispatcher (deduplicated, single-dispatch, and debounced)
  const handleSendWhatsAppWelcome = async (inv: Invoice): Promise<boolean> => {
    if (!inv || sendingWhatsApp || whatsAppSentInvoiceId === inv.invoiceId) return false;

    // Prevent accidental double clicks
    const now = Date.now();
    if (now - lastWhatsAppDispatchTime.current < 2000) {
      return false;
    }
    lastWhatsAppDispatchTime.current = now;

    const targetCustomer = inv.customers.find(c => c.phone && c.phone.trim().length > 0) || inv.customers[0];
    const rawPhone = targetCustomer?.phone ? targetCustomer.phone.trim() : "";
    if (!rawPhone) {
      setWhatsappNotice({
        type: "error",
        text: "رقم هاتف العميل غير متوفر في هذه الفاتورة لإرسال رسالة الواتساب."
      });
      return false;
    }

    const isPassportInvoice = invoiceHasPassportService(inv, services);
    const formattedMessage = generateWhatsAppWelcomeMessage(inv, services, settings);
    const templateVars = buildInvoiceTemplateVariables(inv, services, settings, {
      fullMessage: formattedMessage,
    });
    setSendingWhatsApp(true);
    setWhatsappNotice(null);

    try {
      const result = await dispatchWhatsAppViaMojeebSmart({
        scenario: isPassportInvoice ? "welcomePassport" : "welcome",
        settings,
        to: rawPhone,
        freeTextBody: formattedMessage,
        variables: templateVars,
        idempotencyKey: `welcome-${inv.invoiceId}-${Math.floor(Date.now() / 10000)}`
      });

      if (!result.success) {
        setWhatsappNotice({
          type: "error",
          text: result.error || "تعذر إرسال رسالة الواتساب عبر مجيب API."
        });
        return false;
      }

      const msgIdText = result.data?.id ? ` (مرجع: ${result.data.id})` : "";
      const modeLabel = result.dispatchMode === "template"
        ? `قالب معتمد "${result.templateName}"`
        : "رسالة نصية حرة";
      setWhatsappNotice({
        type: "success",
        text: `تم إدراج رسالة الواتساب الترحيبية للفاتورة #${inv.invoiceId} (${modeLabel}) في طابور الإرسال عبر مجيب API بنجاح${msgIdText}.`
      });
      setWhatsAppSentInvoiceId(inv.invoiceId);
      setWhatsAppGateResolvedInvoiceId(inv.invoiceId);
      return true;
    } finally {
      setSendingWhatsApp(false);
    }
  };

  // Precomputed live invoice totals for the horizontal footer bar
  const liveTotals = useMemo(() => {
    let govWithFines = 0;
    let office = 0;
    let grand = 0;
    let totalServicesCount = 0;

    customers.forEach((c) => {
      c.services.forEach((s) => {
        totalServicesCount += 1;
        const matched = services.find((srv) => srv.id === s.serviceId || srv.name === s.serviceId);
        if (matched) {
          govWithFines += (matched.govPrice + (s.fineAmount || 0)) * s.quantity;
          office += matched.officeFee * s.quantity;
        }
        grand += s.price || 0;
      });
    });

    return { govWithFines, office, grand, totalServicesCount };
  }, [customers, services]);

  return (
    <div dir="rtl" className="space-y-3 font-cairo">
      
      {/* LARGE Attention-Grabbing Language Mismatch Alert Banner */}
      {activeLanguageMismatch && (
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
                أنت تكتب الآن باللغة <span className="underline decoration-2 decoration-red-700 font-black">{activeLanguageMismatch.wrongLang}</span> داخل خانة (
                <strong>{activeLanguageMismatch.fieldName}</strong> للعميل #{activeLanguageMismatch.customerIndex}) والمطلوب كتابتها باللغة <span className="underline decoration-2 decoration-emerald-800 font-black">{activeLanguageMismatch.expectedLang}</span>!
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2.5 bg-amber-600/35 p-3 rounded-2xl border border-amber-600/50">
                <span className="text-xs sm:text-sm font-black text-slate-950">
                  اضغط الآن على اختصار لوحة المفاتيح:
                </span>
                <div className="flex items-center gap-1.5 font-mono font-black text-xs sm:text-sm">
                  <kbd className="px-3 py-1 bg-white text-slate-900 rounded-xl shadow-md border border-slate-300 text-sm font-bold">Alt</kbd>
                  <span className="text-slate-900 font-black">+</span>
                  <kbd className="px-3 py-1 bg-white text-slate-900 rounded-xl shadow-md border border-slate-300 text-sm font-bold">Shift</kbd>
                </div>
                <span className="text-xs sm:text-sm font-black text-amber-950 bg-amber-400/90 px-3 py-1 rounded-xl">
                  ⬅️ {activeLanguageMismatch.keyHint}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compact Unified Workspace Top Bar (Title + Employee + Quick OCR/Prospects + Quick Add Family Member) */}
      <div className="bg-slate-900 text-white rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <h2 className="text-sm sm:text-base font-extrabold text-white whitespace-nowrap">
            شاشة تنفيذ الفاتورة
          </h2>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">|</span>
          <span className="text-xs text-slate-300 font-semibold whitespace-nowrap">
            الموظف: <strong className="text-amber-400">{activeEmployee.name}</strong>
          </span>
          <span className="text-slate-600 hidden md:inline" aria-hidden="true">·</span>
          <span className="text-[11px] text-slate-400 hidden xl:inline">
            يمين: بيانات العميل والترجمة — يسار: الخدمات المطلوبة
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSelectedProspectIds([]);
              setProspectSearchTerm("");
              setIsSelectProspectModalOpen(true);
            }}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <CheckSquare className="w-3.5 h-3.5 text-emerald-300" />
            <span>
              العملاء المحتملين{potentialCustomers.length > 0 ? ` (${potentialCustomers.length})` : ""}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openDocumentScannerForCustomer(null)}
            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-500 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
            title="تصوير وجه وظهر البطاقة الشخصية لاستخراج بيانات العميل دفعة واحدة"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>تصوير البطاقة الشخصية</span>
          </button>

          <button
            type="button"
            onClick={addCustomer}
            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="إضافة فرد أسرة جديد لنفس الفاتورة"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>+ فرد أسرة</span>
          </button>
        </div>
      </div>

      {/* Mojeeb WhatsApp Dispatch Status Banner */}
      {whatsappNotice && (
        <div
          className={`rounded-xl px-4 py-2.5 border flex items-start justify-between gap-3 shadow-xs font-cairo ${
            whatsappNotice.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-rose-50 border-rose-200 text-rose-900"
          }`}
        >
          <div className="flex items-start gap-2.5 text-xs font-bold leading-relaxed">
            {whatsappNotice.type === "success" ? (
              <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <span>{whatsappNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setWhatsappNotice(null)}
            className="p-1 rounded-lg hover:bg-black/5 text-current shrink-0 cursor-pointer"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Success Notification */}
      {showSuccessToast && createdInvoiceId && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-col md:flex-row items-center justify-between gap-3 shadow-xs animate-fade-in-up">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500 rounded-lg text-white shrink-0">
              <Check className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-bold text-slate-900 font-cairo text-xs sm:text-sm">تم إنشاء الفاتورة وتسجيلها مباشرة على جوجل شيت!</h4>
              <p className="text-xs text-slate-600 mt-0.5">رقم الفاتورة: <span className="font-bold font-mono tabular-nums">#{createdInvoiceId}</span></p>
            </div>
          </div>
          <div className="flex items-center gap-2 w-full md:w-auto">
            {(() => {
              const targetToastInv = lastCreatedInvoice || printInvoice;
              const isToastWhatsAppSent = Boolean(targetToastInv && whatsAppSentInvoiceId === targetToastInv.invoiceId);
              return (
                <button 
                  type="button"
                  disabled={sendingWhatsApp || isToastWhatsAppSent}
                  onClick={() => {
                    if (isToastWhatsAppSent) return;
                    if (targetToastInv) {
                      handleSendWhatsAppWelcome(targetToastInv);
                    } else {
                      setWhatsappNotice({
                        type: "error",
                        text: "لم يتم العثور على بيانات الفاتورة لإرسال رسالة الواتساب."
                      });
                    }
                  }}
                  className={`flex-1 md:flex-initial font-bold font-cairo text-xs px-3.5 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors shadow-xs whitespace-nowrap ${
                    isToastWhatsAppSent
                      ? "bg-emerald-100 text-emerald-800 border border-emerald-300 cursor-not-allowed opacity-90"
                      : "bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white cursor-pointer"
                  }`}
                  title={
                    isToastWhatsAppSent
                      ? "تم إرسال رسالة الواتساب الترحيبية بالفعل لهذه الفاتورة"
                      : "إرسال رسالة ترحيبية للعميل مباشرة عبر Mojeeb WhatsApp API"
                  }
                >
                  {sendingWhatsApp ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      جاري الإرسال...
                    </>
                  ) : isToastWhatsAppSent ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      تم إرسال الترحيب ✓
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      رسالة واتس ترحيبية (API)
                    </>
                  )}
                </button>
              );
            })()}
            <button 
              type="button"
              onClick={() => {
                const targetInv = lastCreatedInvoice || printInvoice;
                if (targetInv) {
                  setPrintInvoice(targetInv);
                } else {
                  alert("لم يتم العثور على بيانات الفاتورة لإعادة الطباعة.");
                }
              }}
              className="flex-1 md:flex-initial bg-slate-900 hover:bg-slate-800 text-white font-bold font-cairo text-xs px-3.5 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              إعادة طباعة إيصال 8سم
            </button>
            <button 
              type="button"
              onClick={() => {
                setShowSuccessToast(false);
                setCreatedInvoiceId(null);
                setLastCreatedInvoice(null);
              }}
              className="px-2.5 py-1.5 text-slate-500 hover:text-slate-800 font-bold text-xs cursor-pointer whitespace-nowrap"
            >
              تجاهل
            </button>
          </div>
        </div>
      )}

      {/* Invoice Form */}
      <form onSubmit={handleSubmitInvoice} className="space-y-3">

        {/* Compact Color-Coded Navigator Bar when invoice has multiple customers */}
        {customers.length > 1 && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-cairo">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600 ml-1 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-slate-500" />
                <span>أفراد الفاتورة ({customers.length}):</span>
              </span>
              {customers.map((c, idx) => {
                const t = getCustomerTheme(idx);
                const cTotal = c.services.reduce((sum, s) => sum + (s.price || 0), 0);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setCollapsedCustomers((prev) => ({ ...prev, [idx]: false }));
                      setTimeout(() => {
                        document.getElementById(`invoice-customer-card-${idx}`)?.scrollIntoView({
                          behavior: "smooth",
                          block: "nearest",
                        });
                      }, 30);
                    }}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${t.navChipActive}`}
                  >
                    <span className={`w-4.5 h-4.5 rounded-full text-[10px] font-mono font-black flex items-center justify-center ${t.badgeBg}`}>
                      {idx + 1}
                    </span>
                    <span className="max-w-[130px] truncate">{c.arabicName?.trim() || `العميل ${getArabicOrdinalLabel(idx)}`}</span>
                    <span className="text-[10px] opacity-80 font-mono tabular-nums">
                      ({c.services.length} · {cTotal.toFixed(0)} ج.م)
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const anyExpanded = customers.some((_, idx) => !collapsedCustomers[idx]);
                const nextState: Record<number, boolean> = {};
                customers.forEach((_, idx) => {
                  nextState[idx] = anyExpanded;
                });
                setCollapsedCustomers(nextState);
              }}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 px-2 py-1 rounded-lg hover:bg-slate-200/70 transition-colors cursor-pointer whitespace-nowrap"
            >
              {customers.some((_, idx) => !collapsedCustomers[idx]) ? "طي الكل" : "توسيع الكل"}
            </button>
          </div>
        )}

        {/* Horizontal Widescreen Customer Cards */}
        <div className={customers.length > 1 ? "space-y-5" : "space-y-3"}>
          {customers.map((customer, cIdx) => {
            const isPass = isPassportRelated(customer);
            const customerAgeInfo = isPass
              ? calculateCustomerAgeInfo(customer.birthDate, customer.nationalId)
              : null;
            const hasSelectedService = customer.services.some(
              (s) => Boolean(s.serviceId) && services.some((srv) => srv.id === s.serviceId || srv.name === s.serviceId)
            );
            const theme = getCustomerTheme(cIdx);
            const customerTotal = customer.services.reduce((sum, s) => sum + (s.price || 0), 0);
            const customerOrdinal = getArabicOrdinalLabel(cIdx);
            const isCollapsed = customers.length > 1 && Boolean(collapsedCustomers[cIdx]);
            const isMultiCustomer = customers.length > 1;

            return (
              <React.Fragment key={cIdx}>
                {isMultiCustomer && cIdx > 0 && (
                  <div className="flex items-center gap-3 py-1 select-none" aria-hidden="true">
                    <div className="flex-1 border-t-[3px] border-black" />
                    <span className="px-4 py-1 rounded-lg bg-black text-white text-xs font-extrabold shadow-xs whitespace-nowrap">
                      العميل {customerOrdinal}
                    </span>
                    <div className="flex-1 border-t-[3px] border-black" />
                  </div>
                )}
                <div
                  id={`invoice-customer-card-${cIdx}`}
                  className={`bg-white rounded-2xl overflow-hidden relative transition-all ${
                    isMultiCustomer
                      ? "border-[3px] border-black ring-2 ring-black/15 shadow-md"
                      : `shadow-sm ${theme.cardBorder}`
                  }`}
                >
                  {/* Compact Customer Header Strip */}
                  <div className={`px-5 py-2.5 flex flex-wrap justify-between items-center gap-2 ${theme.headerBg}`}>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`w-7 h-7 rounded-lg text-sm font-black font-mono flex items-center justify-center shrink-0 ${theme.badgeBg}`}>
                      {cIdx + 1}
                    </span>
                    <div className="flex flex-wrap items-center gap-2 min-w-0 text-sm">
                      <h3 className={`font-extrabold whitespace-nowrap ${theme.titleText}`}>
                        العميل {customerOrdinal}
                      </h3>
                      {customer.arabicName?.trim() && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="font-extrabold text-black truncate max-w-[300px]">
                            {customer.arabicName.trim()}
                          </span>
                        </>
                      )}
                      {customer.phone?.trim() && isCollapsed && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="font-mono font-bold text-xs text-black tabular-nums">
                            {customer.phone}
                          </span>
                        </>
                      )}
                      {isPass && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="text-xs font-bold text-blue-700 whitespace-nowrap">
                            جوازات (#)
                          </span>
                          {customerAgeInfo && (
                            <>
                              <span className="text-slate-400" aria-hidden="true">·</span>
                              <span
                                className={`text-xs font-black px-2 py-0.5 rounded-md border whitespace-nowrap ${
                                  customerAgeInfo.isMinor
                                    ? "bg-amber-100 text-amber-900 border-amber-300"
                                    : "bg-blue-100 text-blue-900 border-blue-300"
                                }`}
                              >
                                السن: {customerAgeInfo.label}
                                {customerAgeInfo.isMinor ? " (قاصر)" : ""}
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 text-sm">
                    <span className="text-slate-600 font-semibold whitespace-nowrap">
                      {customer.services.length} {customer.services.length === 1 ? "خدمة" : "خدمات"}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">|</span>
                    <span className="font-mono font-black text-slate-900 tabular-nums whitespace-nowrap">
                      {customerTotal.toFixed(0)} ج.م
                    </span>

                    {customers.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => toggleCustomerCollapse(cIdx)}
                          className="px-2.5 py-1.5 bg-white/90 border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg transition-colors text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          title={isCollapsed ? "توسيع بيانات هذا العميل" : "طي بيانات هذا العميل لتوفير مساحة"}
                        >
                          {isCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                          <span>{isCollapsed ? "توسيع" : "طي"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCustomer(cIdx)}
                          className="px-2.5 py-1.5 bg-white/90 border border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700 rounded-lg transition-colors text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          title={`حذف العميل ${customerOrdinal}`}
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>حذف</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Spacious Full-Width Vertical Body: 1. Services -> 2. ID Card Row (3 cols) -> 3. Profession/Phone/Capacity Row (3 cols) -> 4. Translation Options */}
                {!isCollapsed && (
                  <div className="flex flex-col divide-y-2 divide-slate-200/90">

                    {/* =================================================================== */}
                    {/* STEP 1 (TOP): Requested Services for this Customer (Full Width)     */}
                    {/* =================================================================== */}
                    {(() => {
                      const allServicesCollapsed =
                        customer.services.length > 0 &&
                        customer.services.every((srv, sIdx) => {
                          const hasObj = services.some((s) => s.id === srv.serviceId || s.name === srv.serviceId);
                          return hasObj && Boolean(collapsedServices[`${cIdx}-${sIdx}`]) && !errors[`c-${cIdx}-s-${sIdx}-id`];
                        });

                      return (
                    <div
                      className={`${
                        allServicesCollapsed ? "px-4 py-3 sm:px-5 sm:py-3 space-y-2.5" : "p-4 sm:p-6 space-y-4"
                      } min-w-0 transition-all ${theme.servicesBoxBg}`}
                    >
                      <div
                        className={`flex flex-wrap items-center justify-between gap-2.5 ${
                          allServicesCollapsed ? "pb-1.5" : "border-b border-slate-200/80 pb-3"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-slate-900 text-white text-xs font-black font-mono flex items-center justify-center shrink-0">
                            1
                          </span>
                          <h4 className={`text-base sm:text-lg font-black ${theme.titleText}`}>
                            الخدمة المطلوبة ({customer.services.length})
                          </h4>
                          {!hasSelectedService && (
                            <span className="text-xs sm:text-sm font-extrabold text-amber-900 bg-amber-100 border border-amber-300 px-3 py-1 rounded-lg whitespace-nowrap">
                              ابدأ باختيار الخدمة أولاً لفتح خانات العميل
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => addServiceToCustomer(cIdx)}
                          className={`px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap shrink-0 ${theme.addServiceBtn}`}
                        >
                          <Plus className="w-4 h-4" />
                          <span>إضافة خدمة أخرى</span>
                        </button>
                      </div>

                      <div className={allServicesCollapsed ? "space-y-2" : "space-y-3.5"}>
                        {customer.services.map((srv, sIdx) => {
                          const selectedServiceObj = services.find((s) => s.id === srv.serviceId || s.name === srv.serviceId);
                          const sTheme = getServiceItemTheme(sIdx);
                          const serviceKey = `${cIdx}-${sIdx}`;
                          const isServiceCollapsed =
                            Boolean(selectedServiceObj) &&
                            Boolean(collapsedServices[serviceKey]) &&
                            !errors[`c-${cIdx}-s-${sIdx}-id`];
                          const serviceFinesTotal = (srv.fineAmount || 0) * srv.quantity;

                          return (
                            <div key={sIdx} className={`rounded-2xl overflow-hidden transition-all ${sTheme.wrapper}`}>
                              {/* Service Sub-Header (Clickable to expand/collapse once a service is selected; opening collapses other services) */}
                              <div
                                onClick={() => {
                                  if (!selectedServiceObj) return;
                                  toggleServiceCollapse(cIdx, sIdx);
                                }}
                                className={`px-4 ${
                                  isServiceCollapsed ? "py-2.5" : "py-2.5"
                                } flex flex-wrap items-center justify-between gap-2 ${sTheme.headerBg} ${
                                  selectedServiceObj ? "cursor-pointer select-none hover:brightness-[0.98] transition-all" : ""
                                }`}
                              >
                                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                                  <span className={`px-2.5 py-0.5 rounded-md text-xs font-black shrink-0 ${sTheme.badge}`}>
                                    خدمة {sIdx + 1}
                                  </span>
                                  <span className={`text-sm sm:text-base font-black truncate ${sTheme.title}`}>
                                    {selectedServiceObj ? selectedServiceObj.name : "اختر الخدمة من القائمة"}
                                  </span>

                                  {isServiceCollapsed && selectedServiceObj && (
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
                                      {srv.quantity > 1 && (
                                        <span className="px-2 py-0.5 rounded-md bg-white/90 border border-slate-300 text-slate-900 font-mono font-black">
                                          ×{srv.quantity}
                                        </span>
                                      )}
                                      {srv.deliveryDate && (
                                        <span className="px-2 py-0.5 rounded-md bg-white/90 border border-amber-300 text-amber-900 inline-flex items-center gap-1">
                                          <Calendar className="w-3.5 h-3.5 shrink-0" />
                                          <span>
                                            الاستلام: {getArabicDayName(srv.deliveryDate) ? `${getArabicDayName(srv.deliveryDate)} ` : ""}{srv.deliveryDate}
                                          </span>
                                        </span>
                                      )}
                                      {serviceFinesTotal > 0 && (
                                        <span className="px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-950 font-mono font-extrabold">
                                          + غرامات {serviceFinesTotal} ج.م
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-base sm:text-lg font-mono font-black tabular-nums text-slate-900">
                                    {srv.price.toFixed(0)} ج.م
                                  </span>

                                  {selectedServiceObj && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleServiceCollapse(cIdx, sIdx);
                                      }}
                                      className="px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-lg text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                      title={isServiceCollapsed ? "فتح الخدمة لتعديل البيانات أو إضافة غرامة (وسيتم طي الخدمات الأخرى تلقائياً)" : "طي الخدمة لتوفير المساحة"}
                                    >
                                      <span>{isServiceCollapsed ? "تعديل" : "طي"}</span>
                                      {isServiceCollapsed ? (
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      ) : (
                                        <ChevronUp className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  )}

                                  {customer.services.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        removeServiceFromCustomer(cIdx, sIdx);
                                      }}
                                      className="p-1.5 bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                      title="حذف هذه الخدمة"
                                      aria-label="حذف هذه الخدمة"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Direct Compact Fines Bar while Passport Service (# / ##) is Collapsed */}
                              {isServiceCollapsed && selectedServiceObj?.name.trim().startsWith("#") && (() => {
                                const currentFines: { name: string; amount: number }[] = Array.isArray(srv.fines) && srv.fines.length > 0
                                  ? srv.fines
                                  : (srv.fineName || (srv.fineAmount && srv.fineAmount > 0))
                                    ? [{ name: srv.fineName || "غرامة حكومية", amount: srv.fineAmount || 0 }]
                                    : [];

                                return (
                                  <div className="px-3.5 py-2 bg-amber-50/60 border-t border-amber-200/80 space-y-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-xs font-black text-amber-950 whitespace-nowrap shrink-0">
                                        الغرامات الحكومية:
                                      </span>
                                      <select
                                        value=""
                                        onChange={(e) => {
                                          if (e.target.value) {
                                            handleAddFineToService(cIdx, sIdx, e.target.value);
                                            e.target.value = "";
                                          }
                                        }}
                                        className="flex-1 min-w-[210px] bg-white border border-amber-300 rounded-lg px-3 py-1.5 text-xs sm:text-sm text-amber-950 font-extrabold cursor-pointer hover:bg-amber-50/40 focus:outline-hidden focus:ring-2 focus:ring-amber-300 transition-colors"
                                      >
                                        <option value="">
                                          {currentFines.length === 0
                                            ? "+ اختيار غرامة حكومية مباشرة (بدون فتح الطي)..."
                                            : "+ إضافة غرامة أخرى..."}
                                        </option>
                                        {governmentFines.map((f) => (
                                          <option key={f.id} value={f.name}>
                                            {f.name} (+{f.amount} ج.م)
                                          </option>
                                        ))}
                                        <option value="__custom__">غرامة أخرى بمبلغ مخصص...</option>
                                      </select>

                                      {currentFines.length > 0 && (
                                        <div className="flex items-center gap-2 shrink-0">
                                          <span className="px-2 py-1 rounded-md bg-amber-100 border border-amber-300 text-amber-950 text-xs font-mono font-black tabular-nums whitespace-nowrap">
                                            إجمالي الغرامات: +{(srv.fineAmount || 0) * srv.quantity} ج.م
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveAllFines(cIdx, sIdx)}
                                            className="px-2 py-1 rounded-md bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-extrabold cursor-pointer whitespace-nowrap transition-colors"
                                          >
                                            إلغاء الكل ✕
                                          </button>
                                        </div>
                                      )}
                                    </div>

                                    {currentFines.length > 0 && (
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                                        {currentFines.map((fine, fIdx) => (
                                          <div
                                            key={fIdx}
                                            className="flex items-center gap-1.5 bg-white border border-amber-300 rounded-lg px-2 py-1"
                                          >
                                            <input
                                              type="text"
                                              value={fine.name}
                                              onChange={(e) =>
                                                handleUpdateFineInService(cIdx, sIdx, fIdx, { name: e.target.value })
                                              }
                                              placeholder="مسمى الغرامة..."
                                              className="flex-1 min-w-0 bg-amber-50/30 border border-amber-200 rounded px-2 py-1 text-xs text-amber-950 font-bold focus:outline-hidden focus:ring-1 focus:ring-amber-500"
                                            />
                                            <input
                                              type="number"
                                              min="0"
                                              value={fine.amount}
                                              onChange={(e) =>
                                                handleUpdateFineInService(cIdx, sIdx, fIdx, {
                                                  amount: parseFloat(e.target.value) || 0,
                                                })
                                              }
                                              className="w-20 shrink-0 bg-amber-50/30 border border-amber-200 rounded px-2 py-1 text-xs font-mono font-black text-left tabular-nums text-amber-950 focus:outline-hidden focus:ring-1 focus:ring-amber-500"
                                            />
                                            <span className="text-[11px] font-bold text-amber-900 shrink-0">ج.م</span>
                                            <button
                                              type="button"
                                              onClick={() => handleRemoveFineFromService(cIdx, sIdx, fIdx)}
                                              className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer shrink-0"
                                              title="حذف الغرامة"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}

                              {/* Full-Width Single-Row Service Selector + Qty + Total (Hidden when collapsed) */}
                              {!isServiceCollapsed && (
                              <div className="p-4 space-y-3">
                                <div className="grid grid-cols-12 gap-3 items-end">
                                  {/* Service Dropdown */}
                                  <div className="col-span-12 md:col-span-8 space-y-1.5">
                                    <label className="text-sm sm:text-base font-extrabold text-black block">
                                      الخدمة المطلوبة <span className="text-rose-500">*</span>
                                    </label>
                                    <select
                                      id={`customer-service-select-${cIdx}-${sIdx}`}
                                      name={`c-${cIdx}-s-${sIdx}-id`}
                                      value={srv.serviceId}
                                      onChange={(e) => handleServiceChange(cIdx, sIdx, e.target.value)}
                                      className={`w-full bg-white border-2 rounded-xl px-4 py-3 text-base sm:text-lg font-extrabold text-black focus:outline-hidden focus:border-red-500 focus:ring-2 focus:ring-red-100 transition-all cursor-pointer ${
                                        errors[`c-${cIdx}-s-${sIdx}-id`]
                                          ? "border-rose-400 bg-rose-50/20"
                                          : !hasSelectedService && sIdx === 0
                                            ? "border-amber-400 ring-2 ring-amber-200/80 bg-amber-50/30"
                                            : "border-slate-300"
                                      }`}
                                      required
                                    >
                                      <option value="">-- اختر الخدمة --</option>
                                      {services.map((s, idx) => (
                                        <option key={s.id} value={s.id} className="text-black font-bold">
                                          {idx + 1}. {s.name} ({s.govPrice + s.officeFee} ج.م)
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  {/* Quantity (Fixed to 1 for Passport Services starting with # or ##) */}
                                  {(() => {
                                    const isPassportQtyLocked = Boolean(selectedServiceObj?.name?.trim().startsWith("#"));
                                    return (
                                      <div className="col-span-6 md:col-span-2 space-y-1.5">
                                        <label
                                          className="text-sm sm:text-base font-extrabold text-black block text-center"
                                          title={isPassportQtyLocked ? "جواز واحد فقط لكل مواطن (العدد ثابت 1)" : undefined}
                                        >
                                          العدد
                                        </label>
                                        <input
                                          type="number"
                                          min="1"
                                          max={isPassportQtyLocked ? "1" : undefined}
                                          value={isPassportQtyLocked ? 1 : srv.quantity}
                                          readOnly={isPassportQtyLocked}
                                          disabled={isPassportQtyLocked}
                                          title={
                                            isPassportQtyLocked
                                              ? "خدمات الجوازات (# / ##) عددها ثابت 1 لكل مواطن ولا يمكن تغييره"
                                              : undefined
                                          }
                                          onChange={(e) => {
                                            if (isPassportQtyLocked) return;
                                            handleQtyChange(cIdx, sIdx, parseInt(e.target.value) || 1);
                                          }}
                                          className={`w-full border-2 rounded-xl px-3 py-3 text-base sm:text-lg font-mono font-black text-black text-center tabular-nums ${
                                            isPassportQtyLocked
                                              ? "bg-slate-100 border-slate-300 cursor-not-allowed select-none"
                                              : "bg-white border-slate-300 focus:outline-hidden focus:border-red-500 focus:ring-2 focus:ring-red-100"
                                          }`}
                                          required
                                        />
                                      </div>
                                    );
                                  })()}

                                  {/* Computed Price */}
                                  <div className="col-span-6 md:col-span-2 space-y-1.5">
                                    <label className="text-sm sm:text-base font-extrabold text-black block text-center">السعر (ج.م)</label>
                                    <div className="w-full bg-slate-100 border-2 border-slate-300 text-black rounded-xl px-3 py-3 text-base sm:text-lg font-mono font-black tabular-nums text-center truncate">
                                      {srv.price.toFixed(0)}
                                    </div>
                                  </div>
                                </div>

                                {errors[`c-${cIdx}-s-${sIdx}-id`] && (
                                  <p className="text-sm text-rose-600 flex items-center gap-1.5 font-bold">
                                    <AlertCircle className="w-4 h-4 shrink-0" />
                                    <span>{errors[`c-${cIdx}-s-${sIdx}-id`]}</span>
                                  </p>
                                )}

                                {/* Embedded Service Metadata: Duration & Delivery Date -> Direct Fine Selector -> Collapsed Instructions */}
                                {selectedServiceObj && (
                                  <div className="space-y-2.5 text-sm">
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 items-center">
                                      {/* 1. Duration + Delivery Date */}
                                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-slate-700">
                                        <span>
                                          <strong className="text-slate-900">المدة:</strong> {selectedServiceObj.duration}
                                        </span>
                                        <span className="text-amber-800 font-extrabold flex items-center gap-1.5">
                                          <Calendar className="w-4 h-4 shrink-0" />
                                          <span>
                                            الاستلام: {srv.deliveryDate ? `${getArabicDayName(srv.deliveryDate) ? getArabicDayName(srv.deliveryDate) + " " : ""}${srv.deliveryDate}` : "غير محدد"}
                                          </span>
                                        </span>
                                      </div>

                                      {/* 2. Direct Fine Selector (for # / ## passport services) */}
                                      {selectedServiceObj.name.trim().startsWith("#") && (() => {
                                        const currentFines: { name: string; amount: number }[] = Array.isArray(srv.fines) && srv.fines.length > 0
                                          ? srv.fines
                                          : (srv.fineName || (srv.fineAmount && srv.fineAmount > 0))
                                            ? [{ name: srv.fineName || "غرامة حكومية", amount: srv.fineAmount || 0 }]
                                            : [];

                                        return (
                                          <div className={currentFines.length > 0 ? "bg-amber-50/80 border border-amber-300 rounded-xl p-2.5 space-y-2 text-xs sm:text-sm" : "text-xs sm:text-sm"}>
                                            {currentFines.length > 0 && (
                                              <div className="space-y-1.5">
                                                {currentFines.map((fine, fIdx) => (
                                                  <div key={fIdx} className="flex items-center gap-2 bg-white border border-amber-300 rounded-lg p-1.5">
                                                    <input
                                                      type="text"
                                                      value={fine.name}
                                                      onChange={(e) => handleUpdateFineInService(cIdx, sIdx, fIdx, { name: e.target.value })}
                                                      placeholder="مسمى الغرامة..."
                                                      className="flex-1 min-w-0 bg-amber-50/30 border border-amber-200 rounded-md px-2.5 py-1.5 text-xs sm:text-sm text-amber-950 font-bold focus:outline-hidden focus:ring-1 focus:ring-amber-500"
                                                    />
                                                    <div className="relative w-24 shrink-0">
                                                      <input
                                                        type="number"
                                                        min="0"
                                                        value={fine.amount}
                                                        onChange={(e) => handleUpdateFineInService(cIdx, sIdx, fIdx, { amount: parseFloat(e.target.value) || 0 })}
                                                        className="w-full bg-amber-50/30 border border-amber-200 rounded-md px-2 py-1.5 text-xs sm:text-sm font-mono font-bold text-left tabular-nums text-amber-950 focus:outline-hidden focus:ring-1 focus:ring-amber-500"
                                                      />
                                                    </div>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleRemoveFineFromService(cIdx, sIdx, fIdx)}
                                                      className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer shrink-0"
                                                      title="حذف الغرامة"
                                                    >
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                  </div>
                                                ))}
                                              </div>
                                            )}

                                            <select
                                              value=""
                                              onChange={(e) => {
                                                if (e.target.value) {
                                                  handleAddFineToService(cIdx, sIdx, e.target.value);
                                                  e.target.value = "";
                                                }
                                              }}
                                              className="w-full bg-amber-50/60 border border-amber-300 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-amber-950 font-extrabold cursor-pointer hover:bg-amber-50 transition-colors"
                                            >
                                              <option value="">
                                                {currentFines.length === 0 ? "+ اختيار غرامة حكومية (عند الحاجة)..." : "+ إضافة غرامة أخرى..."}
                                              </option>
                                              {governmentFines.map((f) => (
                                                <option key={f.id} value={f.name}>
                                                  {f.name} (+{f.amount} ج.م)
                                                </option>
                                              ))}
                                              <option value="__custom__">غرامة أخرى بمبلغ مخصص...</option>
                                            </select>

                                            {currentFines.length > 0 && (
                                              <div className="flex items-center justify-between gap-2 text-xs font-bold text-amber-950 bg-amber-100/80 rounded-lg px-2.5 py-1.5">
                                                <span>إجمالي الغرامات ({currentFines.length}):</span>
                                                <div className="flex items-center gap-2.5">
                                                  <span className="font-mono tabular-nums font-black">
                                                    +{(srv.fineAmount || 0) * srv.quantity} ج.م
                                                  </span>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleRemoveAllFines(cIdx, sIdx)}
                                                    className="text-xs text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                                                  >
                                                    إلغاء الكل ✕
                                                  </button>
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })()}
                                    </div>

                                    {sIdx > 0 && customer.services[sIdx - 1]?.deliveryDate && (
                                      <div className="text-xs text-blue-800 bg-blue-50/70 px-3 py-1.5 rounded-lg border border-blue-200/70 font-bold">
                                        يبدأ احتسابها بعد انتهاء الخدمة السابقة ({customer.services[sIdx - 1].deliveryDate})
                                      </div>
                                    )}

                                    {/* 3. Delivery Instructions & Notes (collapsed by default) */}
                                    {(() => {
                                      const detailsKey = `${cIdx}-${sIdx}`;
                                      const isDetailsOpen = Boolean(expandedServiceDetails[detailsKey]);
                                      return (
                                        <div className="border border-slate-200/90 rounded-xl bg-slate-50/70 overflow-hidden">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setExpandedServiceDetails((prev) => ({
                                                ...prev,
                                                [detailsKey]: !prev[detailsKey],
                                              }))
                                            }
                                            className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100/80 transition-colors cursor-pointer"
                                          >
                                            <span className="flex items-center gap-1.5">
                                              <Info className="w-4 h-4 text-blue-600 shrink-0" />
                                              <span>
                                                تعليمات التسليم{selectedServiceObj.notes ? " والملاحظات" : ""}
                                              </span>
                                            </span>
                                            <span className="flex items-center gap-1 text-xs text-slate-500">
                                              <span>{isDetailsOpen ? "إخفاء" : "عرض"}</span>
                                              {isDetailsOpen ? (
                                                <ChevronUp className="w-4 h-4" />
                                              ) : (
                                                <ChevronDown className="w-4 h-4" />
                                              )}
                                            </span>
                                          </button>
                                          {isDetailsOpen && (
                                            <div className="px-3.5 pb-3 pt-2 space-y-2 border-t border-slate-200/80 bg-white text-xs sm:text-sm">
                                              <div className="bg-blue-50/70 border border-blue-200/80 rounded-lg px-3 py-2 text-blue-950 leading-relaxed">
                                                <span className="font-bold text-blue-900">تعليمات التسليم: </span>
                                                <span>
                                                  {selectedServiceObj.instructions || "يرجى إحضار أصل بطاقة الرقم القومي سارية أو المستندات الأصلية للمطابقة عند الاستلام."}
                                                </span>
                                              </div>
                                              {selectedServiceObj.notes && (
                                                <div className="text-slate-700 bg-slate-50 border border-slate-200 px-3 py-2 rounded-lg text-xs">
                                                  <span className="font-bold text-slate-900">ملاحظات:</span> {selectedServiceObj.notes}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </div>
                                )}
                              </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Cumulative Delivery Date Summary for Multiple Services */}
                      {customer.services.length > 1 && (() => {
                        const validDates = customer.services.map((s) => s.deliveryDate).filter(Boolean);
                        const finalDelivery = validDates.length > 0 ? validDates[validDates.length - 1] : "";
                        const finalDayName = finalDelivery ? getArabicDayName(finalDelivery) : "";
                        return finalDelivery ? (
                          <div className="bg-emerald-50 border border-emerald-300 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                            <span className="text-emerald-950 font-bold flex items-center gap-1.5">
                              <CalendarCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>الاستلام النهائي المتتابع:</span>
                            </span>
                            <span className="font-mono font-black text-emerald-900 tabular-nums">
                              {finalDayName ? `${finalDayName} ` : ""}{finalDelivery}
                            </span>
                          </div>
                        ) : null;
                      })()}

                      {customer.services.length > 1 && (
                        <button
                          type="button"
                          onClick={() => addServiceToCustomer(cIdx)}
                          className="w-full py-2 border border-dashed border-slate-300 hover:border-slate-500 bg-white/80 hover:bg-white text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          <span>إضافة خدمة تالية للعميل {customerOrdinal}</span>
                        </button>
                      )}
                    </div>
                      );
                    })()}

                    {/* =================================================================== */}
                    {/* STEP 2 (BELOW SERVICES): Shown only after a service is selected     */}
                    {/* =================================================================== */}
                    {hasSelectedService && (() => {
                      const hasAnyStep2Error = Boolean(
                        errors[`c-${cIdx}-phone`] ||
                        errors[`c-${cIdx}-arabicName`] ||
                        errors[`c-${cIdx}-applicantCapacity`] ||
                        errors[`c-${cIdx}-englishName`] ||
                        errors[`c-${cIdx}-profession`] ||
                        errors[`c-${cIdx}-nationalId`] ||
                        errors[`c-${cIdx}-passportReview`]
                      );
                      const isStep2Collapsed = Boolean(collapsedStep2ByCustomer[cIdx]) && !hasAnyStep2Error;

                      const collapseAllCustomerServices = () => {
                        setCollapsedServices((prev) => {
                          const next = { ...prev };
                          customer.services.forEach((srv, sIdx) => {
                            const hasObj = services.some((s) => s.id === srv.serviceId || s.name === srv.serviceId);
                            if (hasObj) next[`${cIdx}-${sIdx}`] = true;
                          });
                          return next;
                        });
                      };

                      const renderPhoneVerifyBadge = () => {
                        const status = phoneVerifyStatus[cIdx];
                        if (!status) return null;
                        if (status.state === "sending") {
                          return (
                            <div className="bg-blue-50 border border-blue-200 text-blue-900 px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5">
                              <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                              <span>{status.message}</span>
                            </div>
                          );
                        }
                        if (status.state === "sent") {
                          return (
                            <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold flex items-center justify-between gap-1.5">
                              <span className="flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{status.message}</span>
                              </span>
                            </div>
                          );
                        }
                        return (
                          <div className="bg-rose-50 border-2 border-rose-400 text-rose-900 px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold space-y-1">
                            <div className="flex items-start gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                              <span>{status.message}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handlePhoneBlur(cIdx, true)}
                              className="px-2 py-0.5 bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 rounded text-[10px] font-black cursor-pointer"
                            >
                              إعادة إرسال رسالة التحقق
                            </button>
                          </div>
                        );
                      };

                      if (isStep2Collapsed) {
                        return (
                          <div
                            onClick={() => {
                              collapseAllCustomerServices();
                              setCollapsedStep2ByCustomer((prev) => ({ ...prev, [cIdx]: false }));
                            }}
                            className="px-4 py-3 sm:px-5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-slate-50 transition-colors"
                          >
                            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-slate-800">
                              <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-xs font-black font-mono flex items-center justify-center shrink-0">
                                2
                              </span>
                              <span>بيانات البطاقة والعميل{isPass ? " والترجمة" : ""}</span>
                              {customer.arabicName.trim() && (
                                <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs">
                                  {customer.arabicName.trim()}
                                </span>
                              )}
                              {customer.phone.trim() && (
                                <span dir="ltr" className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 font-mono text-xs">
                                  {customer.phone.trim()}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                collapseAllCustomerServices();
                                setCollapsedStep2ByCustomer((prev) => ({ ...prev, [cIdx]: false }));
                              }}
                              className="px-3 py-1 rounded-lg bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 text-indigo-900 text-xs font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>فتح البيانات</span>
                              <ChevronDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      }

                      const row1Complete = isPassportRow1Complete(customer, cIdx);
                      const row1HasError = Boolean(
                        errors[`c-${cIdx}-phone`] ||
                        errors[`c-${cIdx}-arabicName`] ||
                        errors[`c-${cIdx}-applicantCapacity`] ||
                        errors[`c-${cIdx}-englishName`]
                      );
                      const row2InputsHasError = Boolean(
                        errors[`c-${cIdx}-profession`] ||
                        errors[`c-${cIdx}-nationalId`]
                      );
                      const row2HasError = Boolean(
                        row2InputsHasError ||
                        errors[`c-${cIdx}-passportReview`]
                      );
                      const currentZone = activePassportZone[cIdx] || "row1";
                      const isRow1Expanded = row1HasError || currentZone === "row1";
                      const isRow2Expanded = row2HasError || currentZone === "row2";
                      const parsedNidForSummary = parseEgyptianNationalId(
                        customer.nationalId,
                        passportRules.abroadGovCode
                      );
                      const row2InputsComplete =
                        parsedNidForSummary.valid &&
                        customer.profession.trim().length > 0 &&
                        !/[a-zA-Z]/.test(customer.profession);
                      const isRow2InputsCollapsed =
                        Boolean(collapsedRow2Inputs[cIdx]) &&
                        row2InputsComplete &&
                        !row2InputsHasError;

                      return (
                    <div className="p-4 sm:p-6 space-y-5 bg-white min-w-0 animate-fade-in">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-indigo-600 text-white text-xs font-black font-mono flex items-center justify-center shrink-0">
                            2
                          </span>
                          <span className="text-base sm:text-lg font-black text-black">
                            بيانات البطاقة والعميل{isPass ? " والترجمة" : ""}
                          </span>
                          {isPass && (
                            <span className="text-xs font-extrabold text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg inline-flex items-center gap-1 whitespace-nowrap">
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>خدمة جوازات</span>
                            </span>
                          )}
                        </div>

                        {/* Direct National ID Photography / OCR Control */}
                        <button
                          type="button"
                          onClick={() => openDocumentScannerForCustomer(cIdx)}
                          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 cursor-pointer whitespace-nowrap transition-colors shadow-xs"
                          title="تصوير وجه وظهر البطاقة الشخصية لتعبئة بيانات هذا العميل دفعة واحدة"
                        >
                          <Camera className="w-4 h-4 shrink-0" />
                          <span>تصوير البطاقة (OCR)</span>
                        </button>
                      </div>

                      {/* Photo Scan Result / Error Feedback */}
                      {scanFeedbackByCustomer[cIdx] && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-sm flex items-start justify-between gap-2 border ${
                            scanFeedbackByCustomer[cIdx].type === "success"
                              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                              : "bg-rose-50 border-rose-200 text-rose-900"
                          }`}
                        >
                          <div className="min-w-0 font-bold flex items-center gap-2">
                            {scanFeedbackByCustomer[cIdx].type === "success" ? (
                              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                            ) : (
                              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            )}
                            <span>{scanFeedbackByCustomer[cIdx].text}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setScanFeedbackByCustomer((prev) => {
                                const next = { ...prev };
                                delete next[cIdx];
                                return next;
                              })
                            }
                            className="p-0.5 opacity-60 hover:opacity-100 cursor-pointer shrink-0"
                            title="إغلاق التنبيه"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      )}

                      <fieldset className="space-y-5">
                      {!isPass ? (
                        /* Standard Non-Passport Services: Arabic Name & Phone spaciously side by side */
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <label htmlFor={`customer-arabic-name-${cIdx}`} className="text-sm sm:text-base font-extrabold text-black flex items-center gap-1">
                              <span>الاسم العربي</span>
                              <span className="text-rose-500 font-mono">*</span>
                            </label>
                            <input
                              id={`customer-arabic-name-${cIdx}`}
                              name={`c-${cIdx}-arabicName`}
                              type="text"
                              value={customer.arabicName}
                              onChange={(e) => handleArabicNameChange(cIdx, e.target.value)}
                              onBlur={() => handleArabicNameBlur(cIdx)}
                              placeholder="مثال: أحمد محمد علي"
                              className={`w-full bg-white border-2 rounded-xl px-4 py-3 text-base sm:text-lg font-bold text-black placeholder:text-slate-400 focus:outline-hidden focus:ring-2 transition-all ${
                                errors[`c-${cIdx}-arabicName`]
                                  ? "border-rose-400 focus:ring-rose-200 bg-rose-50/20"
                                  : "border-slate-300 focus:border-red-500 focus:bg-white focus:ring-red-100"
                              }`}
                              required
                            />
                            {/[a-zA-Z]/.test(customer.arabicName) && (
                              <div className="bg-amber-100 border border-amber-300 text-amber-950 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 animate-pulse">
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                                <span>حروف إنجليزية في الاسم العربي! اضغط (Alt + Shift)</span>
                              </div>
                            )}
                            {errors[`c-${cIdx}-arabicName`] && (
                              <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                <AlertCircle className="w-4 h-4 shrink-0" />
                                <span>{errors[`c-${cIdx}-arabicName`]}</span>
                              </p>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-sm sm:text-base font-extrabold text-black flex justify-between items-center">
                              <span>
                                رقم الهاتف{" "}
                                {cIdx === 0 ? (
                                  <span className="text-rose-500 font-mono">*</span>
                                ) : (
                                  <span className="text-xs font-normal text-slate-500">(اختياري - يتبع الفاتورة)</span>
                                )}
                              </span>
                              {(cIdx === 0 || customer.phone.length > 0) && (
                                <span className={`text-xs sm:text-sm font-mono tabular-nums ${customer.phone.length === 11 ? "text-emerald-700 font-bold" : "text-slate-500"}`}>
                                  {customer.phone.length}/11
                                </span>
                              )}
                            </label>
                            <input
                              name={`c-${cIdx}-phone`}
                              type="text"
                              value={customer.phone}
                              onChange={(e) => handlePhoneChange(cIdx, e.target.value)}
                              onBlur={() => void handlePhoneBlur(cIdx)}
                              placeholder={cIdx === 0 ? "01XXXXXXXXX" : "اختياري (يُعتمد هاتف الفاتورة)"}
                              dir={cIdx === 0 || customer.phone.length > 0 ? "ltr" : "rtl"}
                              className={`w-full bg-white border-2 rounded-xl px-4 py-3 text-base sm:text-lg font-bold text-black placeholder:text-slate-400 text-right focus:outline-hidden focus:ring-2 transition-all ${
                                customer.phone.length > 0 || cIdx === 0 ? "font-mono" : "font-cairo"
                              } ${
                                errors[`c-${cIdx}-phone`]
                                  ? "border-rose-400 focus:ring-rose-200 bg-rose-50/20"
                                  : "border-slate-300 focus:border-red-500 focus:bg-white focus:ring-red-100"
                              }`}
                              required={cIdx === 0}
                            />
                            {renderPhoneVerifyBadge()}
                            {errors[`c-${cIdx}-phone`] && (
                              <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                <AlertCircle className="w-4 h-4 shrink-0" />
                                <span>{errors[`c-${cIdx}-phone`]}</span>
                              </p>
                            )}
                          </div>
                        </div>
                      ) : (
                        /* Passport Services (# / ##): Ordered 2-Row Anti-Distraction Accordion Flow
                           Row 1: Phone -> Arabic Name -> Applicant Capacity -> English Translation Options (stacked vertically)
                           Row 2: Profession -> 14-digit National ID (+ Progressive Document Review below) */
                        <div className="space-y-3.5 animate-fade-in">

                          {/* ROW 1: Phone + Arabic Name + Applicant Capacity + Translation Options (Auto-collapses when finished!) */}
                          {!isRow1Expanded ? (
                            <div
                              onClick={() => {
                                collapseAllCustomerServices();
                                setActivePassportZone((prev) => ({ ...prev, [cIdx]: "row1" }));
                              }}
                              className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/75 hover:bg-emerald-100/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
                            >
                              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-emerald-950">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                <span className="text-emerald-800">البيانات الأساسية:</span>
                                {customer.phone && (
                                  <span dir="ltr" className="px-2 py-0.5 rounded-lg bg-white border border-emerald-300 font-mono text-slate-900">
                                    {customer.phone}
                                  </span>
                                )}
                                <span className="px-2.5 py-0.5 rounded-lg bg-white border border-emerald-300 text-slate-950">
                                  {customer.arabicName || "—"}
                                </span>
                                {customer.applicantCapacity && (
                                  <span className="px-2 py-0.5 rounded-lg bg-white border border-emerald-300 text-slate-800">
                                    {customer.applicantCapacity}
                                  </span>
                                )}
                                {isMandatoryPassportTranslationOption(customer.englishNameOption) && (
                                  <span className="px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs">
                                    {getFixedEnglishOptionText(customer.englishNameOption)}
                                  </span>
                                )}
                                {phoneVerifyStatus[cIdx]?.state === "sent" && (
                                  <span className="px-2 py-0.5 rounded-lg bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px]">
                                    ✓ تم التحقق من الرقم
                                  </span>
                                )}
                                {phoneVerifyStatus[cIdx]?.state === "error" && (
                                  <span className="px-2 py-0.5 rounded-lg bg-rose-100 border border-rose-300 text-rose-800 text-[11px]">
                                    ⚠️ خطأ بالرقم
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  collapseAllCustomerServices();
                                  setActivePassportZone((prev) => ({ ...prev, [cIdx]: "row1" }));
                                }}
                                className="px-3 py-1 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-900 text-xs font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <span>تعديل</span>
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div
                              onBlur={(e) => {
                                if (
                                  row1Complete &&
                                  !e.currentTarget.contains(e.relatedTarget as Node | null)
                                ) {
                                  setActivePassportZone((prev) => ({ ...prev, [cIdx]: "row2" }));
                                }
                              }}
                              className="rounded-2xl border-2 border-indigo-200/90 bg-indigo-50/35 p-4 sm:p-5 space-y-3"
                            >
                              {row1Complete && (
                                <div className="flex items-center justify-between gap-2 pb-1 border-b border-indigo-200/70">
                                  <span className="text-xs font-black text-emerald-800 flex items-center gap-1.5">
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                    <span>اكتمل الصف الأول</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => advanceToPassportRow2(cIdx, customer)}
                                    className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <span>طي والانتقال للمهنة والرقم القومي</span>
                                    <ChevronUp className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}

                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[minmax(150px,1.25fr)_minmax(210px,2.1fr)_minmax(150px,1.2fr)_minmax(220px,1.75fr)] gap-3.5 items-start">
                                {/* 1. Phone Number */}
                                <div className="space-y-1.5">
                                  <label
                                    htmlFor={`customer-phone-${cIdx}`}
                                    className="text-sm sm:text-base font-extrabold text-black flex justify-between items-center gap-1"
                                  >
                                    <span>
                                      رقم الهاتف{" "}
                                      {cIdx === 0 ? (
                                        <span className="text-rose-500 font-mono">*</span>
                                      ) : (
                                        <span className="text-xs font-normal text-slate-500">(يتبع الفاتورة)</span>
                                      )}
                                    </span>
                                    {(cIdx === 0 || customer.phone.length > 0) && (
                                      <span className={`text-xs sm:text-sm font-mono tabular-nums ${customer.phone.length === 11 ? "text-emerald-700 font-black" : "text-slate-500"}`}>
                                        {customer.phone.length}/11
                                      </span>
                                    )}
                                  </label>
                                  <input
                                    id={`customer-phone-${cIdx}`}
                                    name={`c-${cIdx}-phone`}
                                    type="text"
                                    value={customer.phone}
                                    onChange={(e) => handlePhoneChange(cIdx, e.target.value)}
                                    onBlur={() => void handlePhoneBlur(cIdx)}
                                    placeholder={cIdx === 0 ? "01XXXXXXXXX" : "اختياري (يُعتمد هاتف الفاتورة)"}
                                    dir={cIdx === 0 || customer.phone.length > 0 ? "ltr" : "rtl"}
                                    className={`w-full bg-white border-2 rounded-xl px-3.5 py-3 text-base sm:text-lg font-extrabold text-black placeholder:text-slate-400 text-right focus:outline-hidden focus:ring-2 transition-all ${
                                      customer.phone.length > 0 || cIdx === 0 ? "font-mono" : "font-cairo"
                                    } ${
                                      errors[`c-${cIdx}-phone`]
                                        ? "border-rose-400 focus:ring-rose-200 bg-rose-50/20"
                                        : "border-indigo-200 focus:border-indigo-500 focus:bg-white focus:ring-indigo-100"
                                    }`}
                                    required={cIdx === 0}
                                  />
                                  {renderPhoneVerifyBadge()}
                                  {errors[`c-${cIdx}-phone`] && (
                                    <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                      <AlertCircle className="w-4 h-4 shrink-0" />
                                      <span>{errors[`c-${cIdx}-phone`]}</span>
                                    </p>
                                  )}
                                </div>

                                {/* 2. Arabic Name */}
                                <div className="space-y-1.5">
                                  <label htmlFor={`customer-arabic-name-${cIdx}`} className="text-sm sm:text-base font-extrabold text-black flex items-center justify-between gap-2">
                                    <span className="flex items-center gap-1">
                                      <span>الاسم العربي</span>
                                      <span className="text-rose-500 font-mono">*</span>
                                    </span>
                                  </label>
                                  <input
                                    id={`customer-arabic-name-${cIdx}`}
                                    name={`c-${cIdx}-arabicName`}
                                    type="text"
                                    value={customer.arabicName}
                                    onChange={(e) => handleArabicNameChange(cIdx, e.target.value)}
                                    onBlur={() => handleArabicNameBlur(cIdx)}
                                    placeholder="مثال: أحمد محمد علي"
                                    className={`w-full bg-white border-2 rounded-xl px-3.5 py-3 text-base sm:text-lg font-bold text-black placeholder:text-slate-400 focus:outline-hidden focus:ring-2 transition-all ${
                                      errors[`c-${cIdx}-arabicName`]
                                        ? "border-rose-400 focus:ring-rose-200 bg-rose-50/20"
                                        : "border-indigo-200 focus:border-indigo-500 focus:bg-white focus:ring-indigo-100"
                                    }`}
                                    required
                                  />
                                  {(() => {
                                    const trimmedAr = customer.arabicName.trim();
                                    if (trimmedAr.length < 2) return null;
                                    const dictBreakdown = breakdownArabicName(trimmedAr, dictionary);
                                    const matchedTokens = dictBreakdown.tokens.filter((t) => t.found && t.variants.length > 0);
                                    if (matchedTokens.length === 0) return null;
                                    return (
                                      <div className="bg-white border border-blue-200 rounded-xl px-3 py-2 space-y-1.5 shadow-2xs">
                                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                                          <span className="text-[11px] font-extrabold text-blue-900 flex items-center gap-1">
                                            <BookOpen className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                            <span>مقترح القاموس:</span>
                                          </span>
                                          {dictBreakdown.assembledEnglish && (
                                            <span dir="ltr" className="font-mono font-black text-xs text-slate-950 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-lg tracking-wide">
                                              {dictBreakdown.assembledEnglish}
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1">
                                          {dictBreakdown.tokens.map((tok, tIdx) => (
                                            <div
                                              key={`${tok.word}-${tIdx}`}
                                              className={`inline-flex flex-wrap items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-bold ${
                                                tok.found
                                                  ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                                                  : "bg-slate-50 border-slate-200 text-slate-500"
                                              }`}
                                            >
                                              <span>{tok.word}:</span>
                                              {tok.found ? (
                                                <span dir="ltr" className="font-mono font-black text-emerald-900">
                                                  {tok.variants.join(" / ")}
                                                </span>
                                              ) : (
                                                <span className="text-[10px]">غير مسجل</span>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    );
                                  })()}
                                  {/[a-zA-Z]/.test(customer.arabicName) && (
                                    <div className="bg-amber-100 border border-amber-300 text-amber-950 px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 animate-pulse">
                                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                                      <span>حروف إنجليزية في الاسم العربي! اضغط (Alt + Shift)</span>
                                    </div>
                                  )}
                                  {errors[`c-${cIdx}-arabicName`] && (
                                    <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                      <AlertCircle className="w-4 h-4 shrink-0" />
                                      <span>{errors[`c-${cIdx}-arabicName`]}</span>
                                    </p>
                                  )}
                                </div>

                                {/* 3. Applicant Capacity */}
                                <div className="space-y-1.5">
                                  <label className="text-sm sm:text-base font-extrabold text-black flex justify-between items-center gap-1">
                                    <span>صفة مقدم الطلب <span className="text-rose-500">*</span></span>
                                    <span className={`text-xs font-extrabold ${customer.applicantCapacity ? "text-emerald-700" : "text-amber-700"}`}>
                                      {customer.applicantCapacity ? "محدد ✓" : "مطلوب"}
                                    </span>
                                  </label>
                                  <select
                                    name={`c-${cIdx}-applicantCapacity`}
                                    value={customer.applicantCapacity || ""}
                                    onChange={(e) => {
                                      const updated = [...customers];
                                      updated[cIdx] = { ...updated[cIdx], applicantCapacity: e.target.value };
                                      setCustomers(updated);
                                      if (errors[`c-${cIdx}-applicantCapacity`]) {
                                        const errs = { ...errors };
                                        delete errs[`c-${cIdx}-applicantCapacity`];
                                        setErrors(errs);
                                      }
                                    }}
                                    className={`w-full border-2 rounded-xl px-3.5 py-3 text-base sm:text-lg font-extrabold text-black focus:outline-hidden cursor-pointer transition-all ${
                                      errors[`c-${cIdx}-applicantCapacity`]
                                        ? "border-rose-400 bg-rose-50/40 ring-2 ring-rose-200"
                                        : !customer.applicantCapacity
                                          ? "border-amber-400 bg-amber-50/60"
                                          : "bg-white border-indigo-200"
                                    }`}
                                  >
                                    <option value="" disabled className="text-slate-400 font-normal">
                                      -- اختر الصفة (إلزامي) --
                                    </option>
                                    {applicantCapacityOptions.map((opt) => (
                                      <option key={opt} value={opt} className="text-black font-bold">
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                  {errors[`c-${cIdx}-applicantCapacity`] && (
                                    <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                      <AlertCircle className="w-4 h-4 shrink-0" />
                                      <span>{errors[`c-${cIdx}-applicantCapacity`]}</span>
                                    </p>
                                  )}
                                </div>

                                {/* 4. Translation Options (End of Row 1, stacked vertically) */}
                                <div className="space-y-1.5">
                                  <label className="text-sm sm:text-base font-extrabold text-black flex items-center justify-between gap-1">
                                    <span className="flex items-center gap-1">
                                      <span>خيارات الترجمة</span>
                                      <span className="text-rose-500 font-mono">*</span>
                                    </span>
                                    {isMandatoryPassportTranslationOption(customer.englishNameOption) && (
                                      <span className="text-xs font-extrabold text-emerald-700">محدد ✓</span>
                                    )}
                                  </label>

                                  <div
                                    className={`flex flex-col gap-1.5 text-xs sm:text-sm font-extrabold p-1 rounded-xl border-2 transition-colors ${
                                      errors[`c-${cIdx}-englishName`]
                                        ? "border-rose-400 bg-rose-50/40"
                                        : "border-transparent"
                                    }`}
                                  >
                                    {(
                                      [
                                        {
                                          value: "previous",
                                          label: "نفس الجواز السابق",
                                          text: "نفس ترجمة الجواز السابق",
                                          activeCls: "bg-blue-50 border-blue-600 text-blue-950 shadow-2xs",
                                          accentCls: "accent-blue-600",
                                        },
                                        {
                                          value: "different_from_previous",
                                          label: "الترجمة مختلفة عن الجواز السابق",
                                          text: "الترجمة مختلفة عن الجواز السابق",
                                          activeCls: "bg-amber-50 border-amber-500 text-amber-950 shadow-2xs",
                                          accentCls: "accent-amber-600",
                                        },
                                        {
                                          value: "client_authorization",
                                          label: "من واقع تفويض العميل",
                                          text: "من واقع تفويض العميل",
                                          activeCls: "bg-indigo-50 border-indigo-600 text-indigo-950 shadow-2xs",
                                          accentCls: "accent-indigo-600",
                                        },
                                      ] as const
                                    ).map((opt) => (
                                      <label
                                        key={opt.value}
                                        className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border-2 cursor-pointer transition-all ${
                                          customer.englishNameOption === opt.value
                                            ? opt.activeCls
                                            : "bg-white border-slate-200 text-slate-800 hover:bg-slate-50 hover:border-slate-300"
                                        }`}
                                      >
                                        <input
                                          type="radio"
                                          name={`c-${cIdx}-eng-opt`}
                                          checked={customer.englishNameOption === opt.value}
                                          onChange={() => {
                                            const updated = [...customers];
                                            updated[cIdx] = {
                                              ...updated[cIdx],
                                              englishNameOption: opt.value,
                                              englishName: opt.text,
                                            };
                                            setCustomers(updated);
                                            if (errors[`c-${cIdx}-englishName`]) {
                                              setErrors((prev) => {
                                                const next = { ...prev };
                                                delete next[`c-${cIdx}-englishName`];
                                                return next;
                                              });
                                            }
                                            // If all Row 1 fields are now complete, collapse Row 1 and jump smoothly into Row 2!
                                            advanceToPassportRow2(cIdx, updated[cIdx]);
                                          }}
                                          className={`w-4 h-4 ${opt.accentCls} cursor-pointer shrink-0`}
                                        />
                                        <span className="leading-snug">{opt.label}</span>
                                      </label>
                                    ))}
                                  </div>

                                  {errors[`c-${cIdx}-englishName`] && (
                                    <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                      <AlertCircle className="w-4 h-4 shrink-0" />
                                      <span>{errors[`c-${cIdx}-englishName`]}</span>
                                    </p>
                                  )}
                                </div>
                              </div>

                              {/* Clear confirmation of what will be saved/printed/sent */}
                              {isMandatoryPassportTranslationOption(customer.englishNameOption) && (
                                <div
                                  className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
                                    customer.englishNameOption === "previous"
                                      ? "bg-blue-50/70 border-blue-200 text-blue-900"
                                      : customer.englishNameOption === "different_from_previous"
                                        ? "bg-amber-50/80 border-amber-300 text-amber-950"
                                        : "bg-indigo-50/80 border-indigo-300 text-indigo-950"
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5">
                                    <Check className="w-4 h-4 shrink-0" />
                                    <span>
                                      سيُطبع في الفاتورة ويُرسل للعميل:{" "}
                                      <strong className="underline">
                                        {getFixedEnglishOptionText(customer.englishNameOption)}
                                      </strong>
                                    </span>
                                  </span>
                                  {(customer.englishNameOption === "different_from_previous" ||
                                    customer.englishNameOption === "client_authorization") && (
                                    <span className="text-[11px] bg-white/90 px-2.5 py-0.5 rounded-lg border border-current/20">
                                      سيظهر في قسم (بيانات الجوازات A5) لاستكمال الاسم الإنجليزي لاحقاً
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* ROW 2: Profession + Mandatory 14-digit National ID + Progressive Document Review */}
                          {!isRow2Expanded ? (
                            <div
                              onClick={() => {
                                collapseAllCustomerServices();
                                setActivePassportZone((prev) => ({ ...prev, [cIdx]: "row2" }));
                                window.setTimeout(() => {
                                  const targetId = customer.profession.trim()
                                    ? `customer-national-id-${cIdx}`
                                    : `customer-profession-${cIdx}`;
                                  (document.getElementById(targetId) as HTMLInputElement | null)?.focus();
                                }, 60);
                              }}
                              className={`rounded-2xl border-2 px-4 py-3 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors ${
                                parsedNidForSummary.valid && customer.profession.trim()
                                  ? "border-emerald-300 bg-emerald-50/70 hover:bg-emerald-100/60"
                                  : "border-slate-200 bg-slate-50 hover:bg-indigo-50/60"
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-slate-800">
                                <span>المهنة والرقم القومي ومراجعة المستندات:</span>
                                {customer.profession.trim() ? (
                                  <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-300 text-slate-900">
                                    {customer.profession.trim()}
                                  </span>
                                ) : (
                                  <span className="text-xs font-bold text-slate-500">يفتح تلقائياً بعد استكمال الصف الأول</span>
                                )}
                                {parsedNidForSummary.valid && (
                                  <span dir="ltr" className="px-2 py-0.5 rounded-lg bg-white border border-emerald-300 font-mono text-emerald-900">
                                    {customer.nationalId}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  collapseAllCustomerServices();
                                  setActivePassportZone((prev) => ({ ...prev, [cIdx]: "row2" }));
                                }}
                                className="px-3 py-1 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <span>فتح</span>
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="rounded-2xl border-2 border-indigo-200/90 bg-indigo-50/35 p-4 sm:p-5 space-y-4">
                              {/* Auto-collapsing Profession + National ID Row once both are completed */}
                              {isRow2InputsCollapsed ? (
                                <div
                                  onClick={() => {
                                    setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: false }));
                                    window.setTimeout(() => {
                                      (document.getElementById(`customer-profession-${cIdx}`) as HTMLInputElement | null)?.focus();
                                    }, 50);
                                  }}
                                  className="rounded-xl border-2 border-emerald-300 bg-emerald-50/85 hover:bg-emerald-100/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
                                >
                                  <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-emerald-950">
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                    <span className="text-emerald-800">المهنة والرقم القومي:</span>
                                    <span className="px-2.5 py-0.5 rounded-lg bg-white border border-emerald-300 text-slate-950">
                                      {customer.profession.trim()}
                                    </span>
                                    <span dir="ltr" className="px-2.5 py-0.5 rounded-lg bg-white border border-emerald-300 font-mono text-emerald-900">
                                      {customer.nationalId}
                                    </span>
                                    {parsedNidForSummary.valid && (
                                      <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px]">
                                        {parsedNidForSummary.gender === "male" ? "ذكر" : "أنثى"}
                                        {parsedNidForSummary.age !== null
                                          ? ` · السن: ${formatArabicAgeYearsMonths(parsedNidForSummary.age, parsedNidForSummary.ageMonths)}`
                                          : ""}
                                      </span>
                                    )}
                                    {parsedNidForSummary.valid && parsedNidForSummary.isBornAbroad && (
                                      <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-400 text-[11px]">
                                        مواليد الخارج ({parsedNidForSummary.govCode})
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: false }));
                                      window.setTimeout(() => {
                                        (document.getElementById(`customer-profession-${cIdx}`) as HTMLInputElement | null)?.focus();
                                      }, 50);
                                    }}
                                    className="px-3 py-1 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-900 text-xs font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
                                  >
                                    <span>تعديل</span>
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <div
                                  onBlur={(e) => {
                                    if (
                                      row2InputsComplete &&
                                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                                    ) {
                                      setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: true }));
                                    }
                                  }}
                                  className="space-y-2.5"
                                >
                                  {row2InputsComplete && (
                                    <div className="flex items-center justify-between gap-2 pb-1 border-b border-indigo-200/70">
                                      <span className="text-xs font-black text-emerald-800 flex items-center gap-1.5">
                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                        <span>تم استكمال المهنة والرقم القومي</span>
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: true }))
                                        }
                                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1 cursor-pointer transition-colors"
                                      >
                                        <span>طي السطر</span>
                                        <ChevronUp className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}

                                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                                    {/* 1. Profession */}
                                    <div className="md:col-span-6 space-y-1.5">
                                      <label
                                        htmlFor={`customer-profession-${cIdx}`}
                                        className="text-sm sm:text-base font-extrabold text-black flex justify-between items-center"
                                      >
                                        <span>المهنة بالبطاقة <span className="text-rose-500">*</span></span>
                                        <span className={`text-xs sm:text-sm font-mono tabular-nums ${customer.profession.length >= 32 ? "text-rose-600 font-black" : "text-slate-500"}`}>
                                          {customer.profession.length}/32
                                        </span>
                                      </label>
                                      <input
                                        id={`customer-profession-${cIdx}`}
                                        name={`c-${cIdx}-profession`}
                                        type="text"
                                        value={customer.profession}
                                        onChange={(e) => {
                                          if (/[a-zA-Z]/.test(e.target.value)) {
                                            playLanguageWarningSound();
                                          }
                                          handleProfessionChange(cIdx, e.target.value);
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter" && row2InputsComplete) {
                                            e.preventDefault();
                                            setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: true }));
                                          }
                                        }}
                                        maxLength={32}
                                        placeholder="المهنة (أقصى 32 حرف)"
                                        className={`w-full bg-white border-2 rounded-xl px-4 py-3 text-base sm:text-lg font-bold text-black placeholder:text-slate-400 focus:outline-hidden transition-all ${
                                          /[a-zA-Z]/.test(customer.profession)
                                            ? "border-amber-500 ring-2 ring-amber-300 bg-amber-50/40"
                                            : errors[`c-${cIdx}-profession`]
                                              ? "border-rose-400 bg-rose-50/20"
                                              : "border-slate-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                                        }`}
                                      />
                                      {/[a-zA-Z]/.test(customer.profession) && (
                                        <p className="text-xs text-amber-800 font-bold">
                                          ⚠️ حروف إنجليزية بالمهنة! حوّل للعربية (Alt + Shift)
                                        </p>
                                      )}
                                      {errors[`c-${cIdx}-profession`] && (
                                        <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                          <AlertCircle className="w-4 h-4 shrink-0" />
                                          <span>{errors[`c-${cIdx}-profession`]}</span>
                                        </p>
                                      )}
                                    </div>

                                    {/* 2. Mandatory 14-digit National ID for Passport Services */}
                                    {(() => {
                                      const parsedNid = parseEgyptianNationalId(
                                        customer.nationalId,
                                        passportRules.abroadGovCode
                                      );
                                      const nidLen = customer.nationalId.length;
                                      const isInvalidCompleteNid = nidLen === 14 && !parsedNid.valid;
                                      return (
                                        <div className="md:col-span-6 space-y-1.5">
                                          <label
                                            htmlFor={`customer-national-id-${cIdx}`}
                                            className="text-sm sm:text-base font-extrabold text-black flex items-center justify-between gap-2"
                                          >
                                            <span className="flex items-center gap-1">
                                              <span>الرقم القومي</span>
                                              <span className="text-rose-500 font-mono">*</span>
                                            </span>
                                            <span
                                              className={`text-xs sm:text-sm font-mono tabular-nums font-black ${
                                                parsedNid.valid
                                                  ? "text-emerald-700"
                                                  : isInvalidCompleteNid
                                                    ? "text-rose-600"
                                                    : "text-amber-700"
                                              }`}
                                            >
                                              {nidLen}/14
                                            </span>
                                          </label>
                                          <input
                                            id={`customer-national-id-${cIdx}`}
                                            name={`c-${cIdx}-nationalId`}
                                            type="text"
                                            inputMode="numeric"
                                            dir="ltr"
                                            maxLength={14}
                                            value={customer.nationalId}
                                            onChange={(e) => handleNationalIdChange(cIdx, e.target.value)}
                                            onKeyDown={(e) => {
                                              if (e.key === "Enter" && row2InputsComplete) {
                                                e.preventDefault();
                                                setCollapsedRow2Inputs((prev) => ({ ...prev, [cIdx]: true }));
                                              }
                                            }}
                                            placeholder="اكتب الـ 14 رقماً..."
                                            className={`w-full bg-white border-2 rounded-xl px-4 py-3 text-base sm:text-lg font-mono font-black tracking-wider text-black text-center placeholder:text-slate-400 placeholder:font-cairo placeholder:tracking-normal focus:outline-hidden focus:ring-2 transition-all ${
                                              errors[`c-${cIdx}-nationalId`] || isInvalidCompleteNid
                                                ? "border-rose-400 focus:ring-rose-200 bg-rose-50/20"
                                                : parsedNid.valid
                                                  ? "border-emerald-400 focus:border-emerald-500 focus:ring-emerald-100 bg-emerald-50/20"
                                                  : "border-amber-400 focus:border-indigo-500 focus:ring-indigo-100 bg-amber-50/30"
                                            }`}
                                            required
                                          />
                                          {parsedNid.valid && (
                                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
                                              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300">
                                                {parsedNid.gender === "male" ? "ذكر" : "أنثى"}
                                              </span>
                                              {parsedNid.age !== null && (
                                                <span className="px-2.5 py-0.5 rounded-md bg-slate-900 text-white">
                                                  السن: {formatArabicAgeYearsMonths(parsedNid.age, parsedNid.ageMonths)}
                                                </span>
                                              )}
                                              {parsedNid.birthYear !== null && (
                                                <span className="px-2 py-0.5 rounded-md bg-white border border-slate-300 text-slate-800 font-mono">
                                                  مواليد {parsedNid.birthYear}
                                                </span>
                                              )}
                                              {parsedNid.isBornAbroad && (
                                                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-400">
                                                  مواليد الخارج ({parsedNid.govCode})
                                                </span>
                                              )}
                                            </div>
                                          )}
                                          {isInvalidCompleteNid && !errors[`c-${cIdx}-nationalId`] && (
                                            <p className="text-xs text-rose-600 flex items-center gap-1 font-bold">
                                              <AlertCircle className="w-4 h-4 shrink-0" />
                                              <span>الرقم القومي غير صحيح (تأكد من القرن 2 أو 3 وتاريخ الميلاد).</span>
                                            </p>
                                          )}
                                          {errors[`c-${cIdx}-nationalId`] && (
                                            <p className="text-xs sm:text-sm text-rose-600 flex items-center gap-1 font-bold">
                                              <AlertCircle className="w-4 h-4 shrink-0" />
                                              <span>{errors[`c-${cIdx}-nationalId`]}</span>
                                            </p>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </div>
                                </div>
                              )}

                              {/* MANDATORY PASSPORT DOCUMENT REVIEW CHECKLIST (Auto-triggered from National ID; each answered row auto-collapses!) */}
                              <PassportReviewSelector
                                customer={customer}
                                rules={passportRules}
                                requireNationalId
                                errors={
                                  errors[`c-${cIdx}-passportReview`]
                                    ? errors[`c-${cIdx}-passportReview`].split(" | ").filter(Boolean)
                                    : []
                                }
                                onChange={(nextReview, suggestedProf) =>
                                  handlePassportReviewChange(cIdx, nextReview, suggestedProf)
                                }
                              />
                            </div>
                          )}
                        </div>
                      )}
                      </fieldset>
                    </div>
                      );
                    })()}

                  </div>
                )}
              </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* Optional Deferred Balance Strip */}
        <div className="bg-white border-2 border-slate-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs sm:text-sm font-extrabold text-slate-800 whitespace-nowrap flex items-center gap-1.5">
              <span>متبقي مبلغ آجل على العميل (اختياري):</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                max={Math.max(0, liveTotals.grand)}
                step="any"
                value={deferredAmountInput}
                onChange={(e) => setDeferredAmountInput(e.target.value)}
                placeholder="0"
                className={`w-28 rounded-xl border-2 px-3 py-1.5 text-sm font-mono font-black text-center focus:outline-hidden ${
                  (Number(deferredAmountInput) || 0) > 0
                    ? "bg-rose-50 border-rose-400 text-rose-900"
                    : "bg-slate-50 border-slate-300 text-slate-900"
                }`}
              />
              <span className="text-xs font-bold text-slate-500">ج.م</span>
            </div>
            {(Number(deferredAmountInput) || 0) > 0 && (
              <input
                type="text"
                value={deferredNotesInput}
                onChange={(e) => setDeferredNotesInput(e.target.value)}
                placeholder="ملاحظة الآجل (مثال: سيسدد عند الاستلام)"
                className="w-60 sm:w-72 bg-rose-50/50 border border-rose-300 rounded-xl px-3 py-1.5 text-xs font-bold text-rose-950 placeholder:text-rose-400 focus:outline-hidden focus:border-rose-500"
              />
            )}
          </div>
          {(Number(deferredAmountInput) || 0) > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-xs font-black">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                المدفوع الآن:{" "}
                <span className="font-mono">
                  {Math.max(0, liveTotals.grand - Math.min(liveTotals.grand, Number(deferredAmountInput) || 0)).toFixed(2)} ج.م
                </span>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-100 border border-rose-300 text-rose-900">
                المتبقي آجل:{" "}
                <span className="font-mono">
                  {Math.min(liveTotals.grand, Math.max(0, Number(deferredAmountInput) || 0)).toFixed(2)} ج.م
                </span>
              </span>
            </div>
          )}
        </div>

        {/* Spacious Totals & Primary Action Bar */}
        <div className="bg-slate-900 text-white rounded-2xl px-5 py-4 shadow-md flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
          
          {/* Right: Add Family Member Button */}
          <button
            type="button"
            onClick={addCustomer}
            className="px-5 py-3 border border-dashed border-sky-400/70 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 hover:text-white rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4 text-sky-300" />
            <span>إضافة عميل / فرد أسرة جديد</span>
          </button>

          {/* Center: Totals Breakdown */}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm">
            <div className="flex items-center gap-1.5 text-slate-300">
              <span>العملاء:</span>
              <span className="font-mono font-bold text-white tabular-nums">{customers.length}</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span>الخدمات:</span>
              <span className="font-mono font-bold text-white tabular-nums">{liveTotals.totalServicesCount}</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-300">
              <span>حكومي وغرامات:</span>
              <span className="font-mono font-bold text-slate-100 tabular-nums">{liveTotals.govWithFines.toFixed(0)} ج.م</span>
            </div>
            <div className="flex items-center gap-1.5 text-slate-300">
              <span>أتعاب المكتب:</span>
              <span className="font-mono font-bold text-slate-100 tabular-nums">{liveTotals.office.toFixed(0)} ج.م</span>
            </div>
            <div className="flex items-center gap-2 border-r border-slate-700 pr-5">
              <span className="font-extrabold text-emerald-400">الإجمالي النهائي:</span>
              <span className="font-mono text-lg sm:text-xl font-black text-emerald-400 tabular-nums">
                {liveTotals.grand.toFixed(2)} ج.م
              </span>
            </div>
          </div>

          {/* Left: Save & Issue Receipt Primary CTA */}
          <button
            type="submit"
            disabled={loading}
            className={`font-black text-sm sm:text-base py-3 px-6 rounded-xl flex items-center justify-center gap-2 shadow-sm transition-all whitespace-nowrap shrink-0 ${
              loading
                ? "bg-emerald-800 text-emerald-200 cursor-not-allowed opacity-75 pointer-events-none"
                : "bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer active:scale-98"
            }`}
            title={loading ? "جاري المعالجة، يرجى الانتظار..." : "حفظ الفاتورة الحالية وإصدار الإيصال"}
          >
            {loading ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin text-emerald-300" />
                <span>جاري الحفظ...</span>
              </>
            ) : (
              <>
                <FileText className="w-5 h-5" />
                <span>حفظ الفاتورة وإصدار الإيصال</span>
              </>
            )}
          </button>

        </div>

      </form>

      {/* Modal: Select From Potential Customers (Full-width comfortable view for 19" screens) */}
      {isSelectProspectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs font-cairo">
          <div className="bg-white rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200 w-[96vw] max-w-6xl max-h-[92vh] flex flex-col space-y-4">
            
            <div className="flex items-center justify-between border-b border-slate-150 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-xl">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-slate-900">
                    اختيار من قائمة العملاء المحتملين
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-500">
                    حدد عميلاً واحداً أو أكثر ليتم إدراج بياناتهم فوراً في الفاتورة وتوفير وقت الكتابة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSelectProspectModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-800 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search within available prospects */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={prospectSearchTerm}
                onChange={(e) => setProspectSearchTerm(e.target.value)}
                placeholder="ابحث بالاسم أو الرقم القومي أو المهنة..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl pr-10 pl-3 py-2.5 text-sm font-bold text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {/* List of available customers (grouped by family) */}
            <div className="flex-1 overflow-y-auto space-y-3 max-h-[65vh] pr-1">
              {groupedAvailableProspects.map((group) => {
                const isFamilyGroup = group.members.length > 1;
                const memberIds = group.members.map((m) => m.id);
                const allGroupChecked = memberIds.every((id) => selectedProspectIds.includes(id));

                if (isFamilyGroup) {
                  return (
                    <div
                      key={group.key}
                      className={`rounded-2xl border-2 overflow-hidden transition-all ${
                        allGroupChecked
                          ? "border-indigo-400 bg-indigo-50/40 shadow-xs"
                          : "border-indigo-200/90 bg-white"
                      }`}
                    >
                      {/* Family Group Header */}
                      <div
                        onClick={() => {
                          if (allGroupChecked) {
                            setSelectedProspectIds((prev) => prev.filter((id) => !memberIds.includes(id)));
                          } else {
                            setSelectedProspectIds((prev) => Array.from(new Set([...prev, ...memberIds])));
                          }
                        }}
                        className="px-3.5 py-2.5 bg-indigo-50/90 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-indigo-100/70 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button type="button" className="text-indigo-700 shrink-0">
                            {allGroupChecked ? (
                              <CheckSquare className="w-5 h-5" />
                            ) : (
                              <Square className="w-5 h-5 text-indigo-400" />
                            )}
                          </button>
                          <div className="min-w-0">
                            <div className="font-extrabold text-xs text-indigo-950 flex flex-wrap items-center gap-2">
                              <Users className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>{group.label}</span>
                              <span className="text-[10px] font-bold bg-white text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-md">
                                {group.members.length} أفراد معاً — فاتورة واحدة
                              </span>
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            insertProspectsIntoInvoice(group.members);
                          }}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] font-extrabold flex items-center gap-1.5 shadow-2xs cursor-pointer shrink-0 transition-colors"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-amber-200" />
                          <span>إدراج الأسرة معاً ({group.members.length})</span>
                        </button>
                      </div>

                      {/* Consecutive Family Members */}
                      <div className="divide-y divide-slate-100">
                        {group.members.map((p, mIdx) => {
                          const isChecked = selectedProspectIds.includes(p.id);
                          return (
                            <div
                              key={p.id}
                              onClick={() => {
                                setSelectedProspectIds((prev) =>
                                  prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                                );
                              }}
                              className={`px-3.5 py-2.5 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                                isChecked ? "bg-indigo-50/70" : "bg-white hover:bg-slate-50"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button type="button" className="text-indigo-600 shrink-0">
                                  {isChecked ? (
                                    <CheckSquare className="w-4 h-4" />
                                  ) : (
                                    <Square className="w-4 h-4 text-slate-300" />
                                  )}
                                </button>
                                <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-indigo-100 text-indigo-800 font-mono text-[10px] font-extrabold shrink-0">
                                  {mIdx + 1}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-bold text-xs text-slate-900 flex flex-wrap items-center gap-1.5">
                                    <span>{p.arabicName}</span>
                                    <span className="text-[10px] bg-slate-50 border border-slate-200 px-1.5 py-0.2 rounded-md text-slate-500 font-normal">
                                      {p.documentType === "شهادة_ميلاد"
                                        ? "📜 شهادة ميلاد"
                                        : !p.nationalId
                                          ? "📝 خدمة عامة"
                                          : "🆔 بطاقة رقم قومي"}
                                    </span>
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                    {p.nationalId && <span>الرقم القومي: {p.nationalId}</span>}
                                    {p.birthDate && <span>الميلاد: {p.birthDate}</span>}
                                    {p.profession && <span className="font-bold text-slate-800 font-cairo">المهنة: {p.profession}</span>}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                // Single prospect card
                const p = group.members[0];
                const isChecked = selectedProspectIds.includes(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      setSelectedProspectIds((prev) =>
                        prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                      );
                    }}
                    className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      isChecked
                        ? "bg-indigo-50/80 border-indigo-300 shadow-2xs"
                        : "bg-slate-50/70 border-slate-200 hover:bg-slate-100/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <button type="button" className="text-indigo-600">
                        {isChecked ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5 text-slate-300" />}
                      </button>
                      <div>
                        <div className="font-bold text-xs text-slate-900 flex flex-wrap items-center gap-2">
                          <span>{p.arabicName}</span>
                          <span className="text-[10px] bg-white border border-slate-200 px-1.5 py-0.2 rounded-md text-slate-500 font-normal">
                            {p.documentType === "شهادة_ميلاد"
                              ? "📜 شهادة ميلاد"
                              : !p.nationalId
                                ? "📝 خدمة عامة"
                                : "🆔 بطاقة رقم قومي"}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                          {p.nationalId && <span>الرقم القومي: {p.nationalId}</span>}
                          {p.birthDate && <span>الميلاد: {p.birthDate}</span>}
                          {p.profession && <span className="font-bold text-slate-800 font-cairo">المهنة: {p.profession}</span>}
                        </div>
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100/60 px-2 py-0.5 rounded-md">
                        جاهز للإدراج
                      </span>
                    </div>
                  </div>
                );
              })}

              {groupedAvailableProspects.length === 0 && (
                <div className="text-center py-10 text-slate-400 space-y-2">
                  <Users className="w-10 h-10 mx-auto text-slate-300" />
                  <p className="font-bold text-xs text-slate-600">
                    {prospectSearchTerm.trim()
                      ? "لا توجد نتائج مطابقة للبحث في العملاء المحتملين"
                      : "لا يوجد عملاء محتملون متاحون حالياً"}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    يمكنك تسجيل العملاء والأسر من تبويب «العملاء المحتملين» لتظهر مجمّعة هنا
                  </p>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between border-t border-slate-150 pt-3">
              <span className="text-xs text-slate-500 font-bold">
                تم تحديد: {selectedProspectIds.length} عميل
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsSelectProspectModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={selectedProspectIds.length === 0}
                  onClick={handleConfirmSelectProspects}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md cursor-pointer transition-all"
                >
                  <Sparkles className="w-4 h-4 text-emerald-300" />
                  <span>تأكيد إدراج بيانات العملاء المحددين ({selectedProspectIds.length})</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* AI Document Photography / OCR Scanner Modal */}
      <DocumentScannerModal
        isOpen={isScannerOpen}
        onClose={() => {
          setIsScannerOpen(false);
          setScannerTargetIdx(null);
        }}
        onSaveCustomer={(cust, useImmediately, meta) => handleScannedCustomerDirect(cust, useImmediately, meta)}
        dictionary={dictionary}
        applicantCapacities={applicantCapacityOptions}
        allowDirectUse={true}
        invoiceDirectMode={true}
        targetCustomerLabel={
          scannerTargetIdx !== null
            ? `العميل ${getArabicOrdinalLabel(scannerTargetIdx)}`
            : undefined
        }
      />

      {/* Embedded Thermal receipt rendering when active */}
      {printInvoice && (
        <ThermalReceipt 
          invoice={printInvoice}
          settings={settings}
          services={services}
          activeEmployee={activeEmployee}
          onInvoiceUpdated={(updated) => {
            setPrintInvoice(updated);
            setLastCreatedInvoice(updated);
            onInvoiceUpdated?.(updated);
          }}
          onClose={() => setPrintInvoice(null)}
          onSendWhatsApp={() => handleSendWhatsAppWelcome(printInvoice)}
          sendingWhatsApp={sendingWhatsApp}
          requireWhatsAppBeforePrint={whatsAppGateResolvedInvoiceId !== printInvoice.invoiceId}
          onWhatsAppGateResolved={() => setWhatsAppGateResolvedInvoiceId(printInvoice.invoiceId)}
          whatsappNotice={whatsappNotice}
          whatsAppSent={whatsAppSentInvoiceId === printInvoice.invoiceId}
        />
      )}

    </div>
  );
}
