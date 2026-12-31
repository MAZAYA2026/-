import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { Invoice, InvoiceStatus, AppSettings, Service, Employee, CustomerInput, GovernmentFine, DEFAULT_APPLICANT_CAPACITIES, MojeebTemplateScenario, DeferredPaymentRecord } from "../types";
import { updateInvoiceOnServer, deleteInvoiceOnServer, importInvoicesFromGoogleSheet, syncDeferredToGoogleSheets } from "../lib/api";
import { calculateWorkingDaysDeliveryDate, getArabicDayName, recalculateCustomerServicesDeliveryDates, formatArabicInvoiceDateTime } from "../lib/businessDays";
import { generateWhatsAppWelcomeMessage, generateWhatsAppReadyMessage, generateWhatsAppPartialReadyMessage, buildInvoiceTemplateVariables, dispatchWhatsAppViaMojeebSmart, invoiceHasPassportService } from "../lib/whatsapp";
import { getInvoiceDeferredSummary } from "../lib/deferred";
import { playDeferredAlertSound, playDeferredDeliveryBlockedSound } from "../lib/audio";
import { Search, Edit3, Trash2, Printer, Send, CheckCircle, PackageOpen, X, MapPin, Calendar, Info, RefreshCw, AlertCircle, Save, AlertTriangle, CheckSquare, Square, Clock, MessageSquare, Check, Sparkles, Banknote, CheckCircle2, UserCheck, Volume2, Lock, ShieldAlert, Keyboard } from "lucide-react";
import ThermalReceipt from "./ThermalReceipt";
import OnScreenEnglishKeyboard from "./OnScreenEnglishKeyboard";
import { getCustomerTheme, getArabicOrdinalLabel, getServiceItemTheme } from "../lib/customerVisualThemes";

interface InvoiceQueryProps {
  invoices: Invoice[];
  services: Service[];
  settings: AppSettings;
  activeEmployee: Employee;
  employees?: Employee[];
  onInvoiceUpdated: (updated: Invoice) => void;
  onInvoiceDeleted: (invoiceId: number) => void;
  onInvoicesLoaded?: (invoices: Invoice[]) => void;
  governmentFines?: GovernmentFine[];
  onOpenFirstContact?: (preset?: { customerName?: string; phone?: string; topic?: string }) => void;
}

export default function InvoiceQuery({ 
  invoices, 
  services, 
  settings, 
  activeEmployee,
  employees = [],
  onInvoiceUpdated, 
  onInvoiceDeleted,
  onInvoicesLoaded,
  governmentFines = [],
  onOpenFirstContact
}: InvoiceQueryProps) {
  const applicantCapacityOptions = (settings.applicantCapacities && settings.applicantCapacities.length > 0)
    ? settings.applicantCapacities
    : DEFAULT_APPLICANT_CAPACITIES;
  // Search parameters
  const [searchId, setSearchId] = useState("");
  const [searchName, setSearchName] = useState("");
  const [searchNationalId, setSearchNationalId] = useState("");
  const [searchPhone, setSearchPhone] = useState("");
  const [searchService, setSearchService] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [onlyDeferredFilter, setOnlyDeferredFilter] = useState(false);

  // UI state for Drawer Number Prompt
  const [promptDrawerInvoice, setPromptDrawerInvoice] = useState<Invoice | null>(null);
  const [drawerNo, setDrawerNo] = useState("");

  // Edit Invoice modal state
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [editCustomers, setEditCustomers] = useState<CustomerInput[]>([]);
  const [editEnKeyboardIdx, setEditEnKeyboardIdx] = useState<number | null>(null);

  // Print Receipt modal state
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);

  // Deferred Balance & Collection Modal State
  const [deferredModalInvoice, setDeferredModalInvoice] = useState<Invoice | null>(null);
  const [deferredTab, setDeferredTab] = useState<"collect" | "edit">("collect");
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>("");
  const [collectorNameInput, setCollectorNameInput] = useState<string>(activeEmployee.name);
  const [paymentNoteInput, setPaymentNoteInput] = useState<string>("");
  const [editDeferredAmountInput, setEditDeferredAmountInput] = useState<string>("");
  const [editDeferredNotesInput, setEditDeferredNotesInput] = useState<string>("");
  const [savingDeferred, setSavingDeferred] = useState<boolean>(false);
  const [deferredNotice, setDeferredNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [deliveryBlockedInvoice, setDeliveryBlockedInvoice] = useState<Invoice | null>(null);
  const lastDeferredAlertSigRef = useRef<string>("");

  // Execution Note and Partial WhatsApp Modal State
  const [noteModal, setNoteModal] = useState<{
    invoice: Invoice;
    customerIndex: number;
    serviceIndex: number;
    currentNote: string;
    completed: boolean;
    serviceName: string;
    customerName: string;
  } | null>(null);

  // Loading from Google Sheets state
  const [isLoadingSheets, setIsLoadingSheets] = useState(false);
  const [isSyncingDeferred, setIsSyncingDeferred] = useState(false);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [sendingWhatsAppKey, setSendingWhatsAppKey] = useState<string | null>(null);
  const [whatsappNotice, setWhatsappNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Track that initial fetch from Google Sheets happens only once upon mount
  const hasFetchedOnMountRef = useRef(false);

  // Function to load all invoices directly from Google Sheets
  const handleLoadInvoicesFromSheet = useCallback(async (isSilent = false) => {
    const webhookUrl = settings?.googleSheetWebhookUrl;
    if (!webhookUrl || !webhookUrl.startsWith("http")) return;

    if (!isSilent) setIsLoadingSheets(true);
    try {
      const res = await importInvoicesFromGoogleSheet(webhookUrl);
      if (res && Array.isArray(res.invoices)) {
        onInvoicesLoaded?.(res.invoices);
        setSheetNotice(`تم جلب وتحميل ${res.invoices.length} فاتورة مسجلة من جوجل شيت بنجاح! 📊📥`);
        setTimeout(() => setSheetNotice(null), 4000);
      }
    } catch (err: any) {
      console.warn("Notice: fetch invoices from sheet:", err.message);
      if (!isSilent) {
        setSheetNotice(`تعذر الاتصال بملف جوجل شيت: ${err.message}`);
        setTimeout(() => setSheetNotice(null), 5000);
      }
    } finally {
      setIsLoadingSheets(false);
    }
  }, [settings?.googleSheetWebhookUrl, onInvoicesLoaded]);

  const handleSyncDeferredToSheet = async () => {
    const webhookUrl = settings?.googleSheetWebhookUrl;
    if (!webhookUrl || !webhookUrl.startsWith("http")) {
      setSheetNotice("يرجى ربط رابط سكربت جوجل شيت أولاً من صفحة الإعدادات لحفظ بنود الآجل.");
      setTimeout(() => setSheetNotice(null), 5000);
      return;
    }
    setIsSyncingDeferred(true);
    try {
      const res = await syncDeferredToGoogleSheets(webhookUrl);
      setSheetNotice(res.message || "تم حفظ بنود الآجل على جوجل شيت بنجاح!");
      setTimeout(() => setSheetNotice(null), 6000);
    } catch (err: any) {
      setSheetNotice(`تعذر حفظ بنود الآجل على جوجل شيت: ${err?.message || ""}`);
      setTimeout(() => setSheetNotice(null), 6000);
    } finally {
      setIsSyncingDeferred(false);
    }
  };

  // Local invoices state for instantaneous optimistic UI updates (0ms delay on checkmarks)
  const [localInvoices, setLocalInvoices] = useState<Invoice[]>(invoices);

  useEffect(() => {
    setLocalInvoices(invoices);
  }, [invoices]);

  // User explicit requirement:
  // "شاشة الاستعلام والمحفوظات لا تعمل جلب للفواتير من جوجل شيت باستمرار انما مرة واحدة فقط عند الفتح اول مرة"
  useEffect(() => {
    if (!hasFetchedOnMountRef.current) {
      hasFetchedOnMountRef.current = true;
      if (invoices.length === 0) {
        handleLoadInvoicesFromSheet(true);
      }
    }
  }, [handleLoadInvoicesFromSheet, invoices.length]);

  // Format invoice date as: DD/MM/YYYY <ArabicDay> h:mmص/م
  const formatInvoiceDateDisplay = (dateVal: string | undefined): string => {
    if (!dateVal) return "";
    return formatArabicInvoiceDateTime(dateVal);
  };

  const unpaidDeferredStats = useMemo(() => {
    let count = 0;
    let totalRemaining = 0;
    for (const inv of localInvoices) {
      const s = getInvoiceDeferredSummary(inv);
      if (s.hasUnpaidDeferred) {
        count += 1;
        totalRemaining += s.remainingDeferred;
      }
    }
    return { count, totalRemaining };
  }, [localInvoices]);

  const collectorOptions = useMemo(() => {
    const names = new Set<string>();
    if (activeEmployee?.name?.trim()) names.add(activeEmployee.name.trim());
    employees.forEach((e) => {
      if (e.name?.trim()) names.add(e.name.trim());
    });
    return Array.from(names);
  }, [activeEmployee?.name, employees]);

  const openDeferredModal = (inv: Invoice, initialTab?: "collect" | "edit") => {
    const summary = getInvoiceDeferredSummary(inv);
    setDeferredModalInvoice(inv);
    const resolvedTab = initialTab || (summary.hasUnpaidDeferred ? "collect" : "edit");
    setDeferredTab(resolvedTab);
    setPaymentAmountInput(summary.remainingDeferred > 0 ? String(summary.remainingDeferred) : "");
    setCollectorNameInput(activeEmployee.name);
    setPaymentNoteInput("");
    setEditDeferredAmountInput(summary.originalDeferred > 0 ? String(summary.originalDeferred) : "");
    setEditDeferredNotesInput(inv.deferredNotes || "");
    setDeferredNotice(null);
  };

  const handleRecordDeferredPayment = async () => {
    if (!deferredModalInvoice || savingDeferred) return;
    const summary = getInvoiceDeferredSummary(deferredModalInvoice);
    const parsedPay = Math.round((Number(paymentAmountInput) || 0) * 100) / 100;
    const collector = collectorNameInput.trim() || activeEmployee.name;

    if (parsedPay <= 0) {
      setDeferredNotice({ type: "error", text: "يرجى كتابة مبلغ السداد بشكل صحيح (أكبر من صفر)." });
      return;
    }
    if (parsedPay > summary.remainingDeferred + 0.01) {
      setDeferredNotice({
        type: "error",
        text: `مبلغ السداد (${parsedPay} ج.م) أكبر من المتبقي الآجل الحالي (${summary.remainingDeferred} ج.م).`,
      });
      return;
    }
    if (!collector) {
      setDeferredNotice({ type: "error", text: "يرجى كتابة أو اختيار اسم الموظف الذي قام بتحصيل المبلغ الآجل." });
      return;
    }

    setSavingDeferred(true);
    setDeferredNotice(null);
    try {
      const now = new Date();
      const newRecord: DeferredPaymentRecord = {
        id: `dp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        amount: parsedPay,
        collectedBy: collector,
        paidAt: now.toISOString(),
        notes: paymentNoteInput.trim() || undefined,
      };
      const existingPayments = Array.isArray(deferredModalInvoice.deferredPayments)
        ? deferredModalInvoice.deferredPayments
        : [];
      const nextPayments = [...existingPayments, newRecord];
      const nextPaid = Math.min(
        summary.originalDeferred,
        Math.round((summary.paidDeferred + parsedPay) * 100) / 100
      );
      const nextRemaining = Math.max(
        0,
        Math.round((summary.originalDeferred - nextPaid) * 100) / 100
      );

      const updatedPayload: Invoice = {
        ...deferredModalInvoice,
        deferredAmount: summary.originalDeferred,
        deferredPaidAmount: nextPaid,
        deferredRemaining: nextRemaining,
        deferredPayments: nextPayments,
      };

      const saved = await updateInvoiceOnServer(deferredModalInvoice.invoiceId, updatedPayload);
      onInvoiceUpdated(saved);
      setDeferredModalInvoice(saved);
      setPaymentAmountInput(nextRemaining > 0 ? String(nextRemaining) : "");
      setPaymentNoteInput("");
      setDeferredNotice({
        type: "success",
        text:
          nextRemaining === 0
            ? `تم سداد المبلغ الآجل بالكامل (${parsedPay} ج.م) بواسطة الموظف (${collector}).`
            : `تم تسجيل سداد جزء من الآجل (${parsedPay} ج.م) بواسطة (${collector}) — المتبقي الآن ${nextRemaining} ج.م.`,
      });
    } catch (err: any) {
      console.error(err);
      setDeferredNotice({
        type: "error",
        text: err?.message || "حدث خطأ أثناء تسجيل سداد المبلغ الآجل.",
      });
    } finally {
      setSavingDeferred(false);
    }
  };

  const handleSaveDeferredAmount = async () => {
    if (!deferredModalInvoice || savingDeferred) return;
    const summary = getInvoiceDeferredSummary(deferredModalInvoice);
    const parsedAmount = Math.max(0, Math.round((Number(editDeferredAmountInput) || 0) * 100) / 100);

    if (parsedAmount > deferredModalInvoice.totalAmount) {
      setDeferredNotice({
        type: "error",
        text: `المبلغ الآجل لا يمكن أن يتجاوز إجمالي الفاتورة (${deferredModalInvoice.totalAmount} ج.م).`,
      });
      return;
    }
    if (parsedAmount < summary.paidDeferred) {
      setDeferredNotice({
        type: "error",
        text: `المبلغ الآجل لا يمكن أن يقل عن المبلغ المُحصّل بالفعل من الآجل (${summary.paidDeferred} ج.م).`,
      });
      return;
    }

    setSavingDeferred(true);
    setDeferredNotice(null);
    try {
      const nextRemaining = Math.max(
        0,
        Math.round((parsedAmount - summary.paidDeferred) * 100) / 100
      );
      const updatedPayload: Invoice = {
        ...deferredModalInvoice,
        deferredAmount: parsedAmount,
        deferredPaidAmount: summary.paidDeferred,
        deferredRemaining: nextRemaining,
        deferredNotes: editDeferredNotesInput.trim(),
        deferredRecordedBy: deferredModalInvoice.deferredRecordedBy || activeEmployee.name,
        deferredRecordedAt: deferredModalInvoice.deferredRecordedAt || new Date().toISOString(),
      };
      const saved = await updateInvoiceOnServer(deferredModalInvoice.invoiceId, updatedPayload);
      onInvoiceUpdated(saved);
      setDeferredModalInvoice(saved);
      setPaymentAmountInput(nextRemaining > 0 ? String(nextRemaining) : "");
      setDeferredNotice({
        type: "success",
        text:
          parsedAmount > 0
            ? `تم حفظ المبلغ الآجل (${parsedAmount} ج.م) على الفاتورة #${saved.invoiceId} — المتبقي حالياً ${nextRemaining} ج.م.`
            : `تم تصفير المبلغ الآجل على الفاتورة #${saved.invoiceId}.`,
      });
    } catch (err: any) {
      console.error(err);
      setDeferredNotice({
        type: "error",
        text: err?.message || "تعذر حفظ بيانات المبلغ الآجل.",
      });
    } finally {
      setSavingDeferred(false);
    }
  };

  // Filtered invoices, sorted by invoiceId descending so newest operations appear at the top
  const filteredInvoices = localInvoices
    .filter((inv) => {
      if (onlyDeferredFilter && !getInvoiceDeferredSummary(inv).hasUnpaidDeferred) return false;
      if (searchId && !inv.invoiceId.toString().includes(searchId)) return false;
      
      // Date Range checks: supports both YYYY-MM-DD and formatted text dates
      if (dateFrom || dateTo) {
        const invDateStr = inv.date || "";
        const parsedTime = Date.parse(invDateStr);
        if (!isNaN(parsedTime)) {
          const iso = new Date(parsedTime).toISOString().split("T")[0];
          if (dateFrom && iso < dateFrom) return false;
          if (dateTo && iso > dateTo) return false;
        } else {
          if (dateFrom && invDateStr < dateFrom) return false;
          if (dateTo && invDateStr > dateTo) return false;
        }
      }

      // Inside customers
      if (searchName || searchNationalId || searchPhone || searchService) {
        const match = inv.customers.some((cust) => {
          if (searchName && !cust.arabicName.includes(searchName) && !(cust.englishName || "").toLowerCase().includes(searchName.toLowerCase())) return false;
          if (searchNationalId && !cust.nationalId.includes(searchNationalId)) return false;
          const effectivePhone =
            cust.phone?.trim() ||
            inv.customers.find((c) => c.phone && c.phone.trim().length > 0)?.phone?.trim() ||
            "";
          if (searchPhone && !effectivePhone.includes(searchPhone)) return false;
          if (searchService) {
            const serviceMatch = cust.services.some((s) => s.serviceId.includes(searchService));
            if (!serviceMatch) return false;
          }
          return true;
        });
        if (!match) return false;
      }

      return true;
    })
    .sort((a, b) => {
      const diff = Number(b.invoiceId) - Number(a.invoiceId);
      if (diff !== 0) return diff;
      const bTime = Date.parse(b.date || "") || 0;
      const aTime = Date.parse(a.date || "") || 0;
      return bTime - aTime;
    });

  const hasActiveSearch = Boolean(
    searchId.trim() ||
    searchName.trim() ||
    searchNationalId.trim() ||
    searchPhone.trim() ||
    searchService.trim() ||
    dateFrom ||
    dateTo ||
    onlyDeferredFilter
  );

  const filteredUnpaidDeferred = useMemo(
    () => filteredInvoices.filter((inv) => getInvoiceDeferredSummary(inv).hasUnpaidDeferred),
    [filteredInvoices]
  );

  const filteredUnpaidDeferredTotal = useMemo(
    () =>
      filteredUnpaidDeferred.reduce(
        (sum, inv) => sum + getInvoiceDeferredSummary(inv).remainingDeferred,
        0
      ),
    [filteredUnpaidDeferred]
  );

  const deferredMatchSignature = useMemo(() => {
    if (!hasActiveSearch || filteredUnpaidDeferred.length === 0) return "";
    return filteredUnpaidDeferred
      .map((inv) => `${inv.invoiceId}:${getInvoiceDeferredSummary(inv).remainingDeferred.toFixed(2)}`)
      .join("|");
  }, [hasActiveSearch, filteredUnpaidDeferred]);

  // Audible alert whenever an inquiry/search returns customer(s) with unpaid deferred balances
  useEffect(() => {
    if (!deferredMatchSignature) {
      lastDeferredAlertSigRef.current = "";
      return;
    }
    if (deferredMatchSignature === lastDeferredAlertSigRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      lastDeferredAlertSigRef.current = deferredMatchSignature;
      playDeferredAlertSound();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [deferredMatchSignature]);

  const handleOpenDrawerPrompt = (inv: Invoice) => {
    setPromptDrawerInvoice(inv);
    setDrawerNo(inv.archiveDrawer || "");
  };

  const handleSaveDrawerNo = async () => {
    if (!promptDrawerInvoice) return;
    if (!drawerNo.trim()) {
      alert("الرجاء إدخال رقم الدرج لتسهيل الأرشفة.");
      return;
    }

    try {
      const updatedData = {
        ...promptDrawerInvoice,
        status: InvoiceStatus.READY,
        archiveDrawer: drawerNo.trim()
      };

      const result = await updateInvoiceOnServer(promptDrawerInvoice.invoiceId, updatedData);
      onInvoiceUpdated(result);
      setPromptDrawerInvoice(null);
      setDrawerNo("");

      // Trigger automatic WhatsApp dispatch
      handleSendWhatsAppReady(result);
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء حفظ درج الأرشيف.");
    }
  };

  const handleSetDelivered = async (inv: Invoice) => {
    // Strictly block final delivery if any unpaid deferred balance remains
    const deferred = getInvoiceDeferredSummary(inv);
    if (deferred.hasUnpaidDeferred) {
      playDeferredDeliveryBlockedSound(true);
      setDeliveryBlockedInvoice(inv);
      return;
    }

    if (!confirm("هل أنت متأكد من تسليم الأوراق للعميل وتغيير الحالة إلى تم التسليم؟")) return;

    try {
      const updatedData = {
        ...inv,
        status: InvoiceStatus.DELIVERED
      };

      const result = await updateInvoiceOnServer(inv.invoiceId, updatedData);
      onInvoiceUpdated(result);

      // Trigger automatic WhatsApp Delivered dispatch
      handleSendWhatsAppDelivered(result);
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء تحديث حالة التسليم.");
    }
  };

  const handleDeleteInvoice = async (invoiceId: number) => {
    if (!activeEmployee.permissions.canEditInvoices) {
      alert("ليست لديك صلاحية حذف الفواتير.");
      return;
    }

    if (!confirm(`⚠️ تأكيد الحذف:\nهل أنت متأكد تماماً من حذف الفاتورة رقم #${invoiceId} بشكل نهائي؟\nسيتم حذفها نهائياً من قاعدة البيانات وملف جوجل شيت ولا يمكن استرجاعها.`)) return;

    try {
      await deleteInvoiceOnServer(invoiceId);
      onInvoiceDeleted(invoiceId);
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء حذف الفاتورة.");
    }
  };

  const lastWhatsAppDispatchTime = useRef<number>(0);

  const dispatchMojeebWhatsApp = async (
    scenario: MojeebTemplateScenario,
    dispatchKey: string,
    rawPhone: string,
    message: string,
    variables: Record<string, string>,
    idempotencyKey: string,
    successSummary: string
  ) => {
    if (sendingWhatsAppKey) return;

    const trimmedPhone = (rawPhone || "").trim();
    if (!trimmedPhone) {
      setWhatsappNotice({
        type: "error",
        text: "رقم هاتف العميل غير متوفر في هذه الفاتورة لإرسال رسالة الواتساب."
      });
      return;
    }

    setSendingWhatsAppKey(dispatchKey);
    setWhatsappNotice(null);
    try {
      const result = await dispatchWhatsAppViaMojeebSmart({
        scenario,
        settings,
        to: trimmedPhone,
        freeTextBody: message,
        variables,
        idempotencyKey
      });

      if (!result.success) {
        setWhatsappNotice({
          type: "error",
          text: result.error || "تعذر إرسال رسالة الواتساب عبر مجيب API."
        });
        return;
      }

      const msgIdText = result.data?.id ? ` (مرجع: ${result.data.id})` : "";
      const modeLabel = result.dispatchMode === "template"
        ? `قالب معتمد "${result.templateName}"`
        : "رسالة نصية حرة";
      setWhatsappNotice({
        type: "success",
        text: `${successSummary} (${modeLabel}) عبر مجيب API بنجاح${msgIdText}.`
      });
    } finally {
      setSendingWhatsAppKey(null);
    }
  };

  // WhatsApp triggers via Mojeeb API (supports approved templates for first-time / outside 24h window)
  const handleSendWhatsAppWelcome = async (inv: Invoice) => {
    if (!inv) return;

    const now = Date.now();
    if (now - lastWhatsAppDispatchTime.current < 2000) {
      return;
    }
    lastWhatsAppDispatchTime.current = now;

    const isPassportInvoice = invoiceHasPassportService(inv, services);
    const formattedMessage = generateWhatsAppWelcomeMessage(inv, services, settings);
    const targetCustomer = inv.customers.find(c => c.phone && c.phone.trim().length > 0) || inv.customers[0];
    const rawPhone = targetCustomer?.phone ? targetCustomer.phone.trim() : "";
    const vars = buildInvoiceTemplateVariables(inv, services, settings, { fullMessage: formattedMessage });

    await dispatchMojeebWhatsApp(
      isPassportInvoice ? "welcomePassport" : "welcome",
      `inv-${inv.invoiceId}`,
      rawPhone,
      formattedMessage,
      vars,
      `welcome-${inv.invoiceId}-${Math.floor(Date.now() / 10000)}`,
      `تم إدراج رسالة الترحيب للفاتورة #${inv.invoiceId} في طابور الإرسال`
    );
  };

  const handleSendWhatsAppReady = async (inv: Invoice) => {
    const { message: msg, isPassport } = generateWhatsAppReadyMessage(inv, services, settings);
    const targetCustomer = inv.customers.find(c => c.phone && c.phone.trim().length > 0) || inv.customers[0];
    const rawPhone = targetCustomer?.phone ? targetCustomer.phone.trim() : "";
    const vars = buildInvoiceTemplateVariables(inv, services, settings, { fullMessage: msg });

    await dispatchMojeebWhatsApp(
      isPassport ? "readyPassport" : "ready",
      `inv-${inv.invoiceId}`,
      rawPhone,
      msg,
      vars,
      `ready-${inv.invoiceId}-${Math.floor(Date.now() / 10000)}`,
      isPassport
        ? `تم إدراج إشعار جاهزية جواز السفر للفاتورة #${inv.invoiceId} في طابور الإرسال`
        : `تم إدراج إشعار جاهزية الفاتورة #${inv.invoiceId} في طابور الإرسال`
    );
  };

  const handleSendWhatsAppDelivered = async (inv: Invoice) => {
    const deliveryTemplate = settings.deliveryMessage || "تم تسليم أوراقك بنجاح يا {اسم_العميل} الفاتورة {رقم_الفاتورة}.";
    const customerNames = inv.customers.length > 1
      ? inv.customers.map(c => c.arabicName).join(" و ")
      : (inv.customers[0]?.arabicName || "");

    const msg = deliveryTemplate
      .replace(/{اسم_العميل}/g, customerNames)
      .replace(/{رقم_الفاتورة}/g, inv.invoiceId.toString());

    const targetCustomer = inv.customers.find(c => c.phone && c.phone.trim().length > 0) || inv.customers[0];
    const rawPhone = targetCustomer?.phone ? targetCustomer.phone.trim() : "";
    const vars = buildInvoiceTemplateVariables(inv, services, settings, {
      customerName: customerNames,
      fullMessage: msg
    });

    await dispatchMojeebWhatsApp(
      "delivered",
      `inv-${inv.invoiceId}`,
      rawPhone,
      msg,
      vars,
      `delivered-${inv.invoiceId}-${Math.floor(Date.now() / 10000)}`,
      `تم إدراج إشعار تسليم الفاتورة #${inv.invoiceId} في طابور الإرسال`
    );
  };

  // WhatsApp Partial Execution Notification via Mojeeb API
  const handleSendWhatsAppPartial = async (inv: Invoice, custIdx: number, sIdx: number) => {
    const { message: msg, targetPhone: rawPhone } = generateWhatsAppPartialReadyMessage(inv, custIdx, sIdx, services, settings);
    const cust = inv.customers[custIdx];
    const srv = cust?.services[sIdx];
    const matched = srv ? services.find(s => s.id === srv.serviceId || s.name === srv.serviceId) : undefined;
    const completedName = matched?.name || srv?.serviceId || "";
    const vars = buildInvoiceTemplateVariables(inv, services, settings, {
      customerName: cust?.arabicName,
      servicesSummary: completedName,
      completedServiceName: completedName,
      completedAt: srv?.completedAt || new Date().toISOString().split("T")[0],
      completedCustomerIdx: custIdx,
      completedServiceIdx: sIdx,
      executionNote: srv?.executionNote || "",
      fullMessage: msg,
    });

    await dispatchMojeebWhatsApp(
      "partialReady",
      `partial-${inv.invoiceId}-${custIdx}-${sIdx}`,
      rawPhone,
      msg,
      vars,
      `partial-${inv.invoiceId}-${custIdx}-${sIdx}-${Math.floor(Date.now() / 10000)}`,
      `تم إدراج الإشعار الجزئي للفاتورة #${inv.invoiceId} في طابور الإرسال`
    );
  };

  // Toggle individual service completion with timestamp and instantaneous optimistic UI update (0ms response)
  const handleToggleServiceCompleted = async (inv: Invoice, custIdx: number, sIdx: number) => {
    const targetInvId = inv.invoiceId;
    let targetUpdatedInvoice: Invoice | null = null;

    // 1. ⚡ Synchronous instantaneous local state update - 0ms response!
    setLocalInvoices((prev) => {
      return prev.map((item) => {
        if (item.invoiceId !== targetInvId) return item;
        const copy = JSON.parse(JSON.stringify(item)) as Invoice;
        const targetService = copy.customers[custIdx]?.services[sIdx];
        if (!targetService) return item;

        const newCompleted = !targetService.completed;
        targetService.completed = newCompleted;
        if (newCompleted) {
          const now = new Date();
          const dateStr = now.toISOString().split("T")[0];
          const timeStr = now.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", hour12: true });
          targetService.completedAt = `${dateStr} (${timeStr})`;
        } else {
          targetService.completedAt = undefined;
        }
        targetUpdatedInvoice = copy;
        return copy;
      });
    });

    if (targetUpdatedInvoice) {
      // 2. Notify parent App
      onInvoiceUpdated(targetUpdatedInvoice);

      // 3. Save to server asynchronously in background without blocking UI
      try {
        await updateInvoiceOnServer((targetUpdatedInvoice as Invoice).invoiceId, targetUpdatedInvoice as Invoice);
      } catch (err) {
        console.error("Failed to update service completion:", err);
        // Revert on error
        setLocalInvoices(invoices);
        onInvoiceUpdated(inv);
        alert("حدث خطأ أثناء حفظ حالة إنجاز الخدمة.");
      }
    }
  };

  // Save execution note from note modal
  const handleSaveExecutionNote = async (noteText: string, andSendWhatsApp: boolean) => {
    if (!noteModal) return;
    const { invoice: currentInv, customerIndex: cIdx, serviceIndex: sIdx } = noteModal;
    try {
      const cloned = JSON.parse(JSON.stringify(currentInv)) as Invoice;
      cloned.customers[cIdx].services[sIdx].executionNote = noteText.trim();
      const result = await updateInvoiceOnServer(cloned.invoiceId, cloned);
      onInvoiceUpdated(result);
      setNoteModal(null);

      if (andSendWhatsApp) {
        handleSendWhatsAppPartial(result, cIdx, sIdx);
      }
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء حفظ ملاحظة الخدمة.");
    }
  };

  // EDIT INVOICE LOGIC
  const handleOpenEdit = (inv: Invoice) => {
    if (!activeEmployee.permissions.canEditInvoices) {
      alert("عذراً، ليست لديك صلاحية تعديل مدخلات الفواتير.");
      return;
    }
    setEditingInvoice(inv);
    // clone customers array so we can edit
    setEditCustomers(JSON.parse(JSON.stringify(inv.customers)));
  };

  const handleSaveEdit = async () => {
    if (!editingInvoice) return;

    try {
      // Recalculate invoice totals
      let totalGov = 0;
      let totalOffice = 0;
      let totalAmount = 0;

      const customHolidays = settings.customHolidays || [];
      const includeSaturday = settings.includeSaturdayAsWeekend !== false;

      editCustomers.forEach((cust) => {
        cust.services.forEach((s) => {
          const matched = services.find(srv => srv.id === s.serviceId || srv.name === s.serviceId);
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

        // Recalculate delivery dates sequentially (service 2 starts after service 1, etc.)
        cust.services = recalculateCustomerServicesDeliveryDates(
          cust.services,
          editingInvoice.date || new Date(),
          services,
          customHolidays,
          includeSaturday
        );
      });

      const updated = {
        ...editingInvoice,
        customers: editCustomers,
        totalGov,
        totalOffice,
        totalAmount,
        employeeName: activeEmployee.name
      };

      const result = await updateInvoiceOnServer(editingInvoice.invoiceId, updated);
      onInvoiceUpdated(result);
      setEditingInvoice(null);
      alert("تم حفظ تعديلات الفاتورة بنجاح في قاعدة البيانات.");
    } catch (err) {
      console.error(err);
      alert("حدث خطأ أثناء تعديل وحفظ بيانات الفاتورة بالخادم.");
    }
  };

  const handleEditCustomerField = (cIdx: number, field: keyof CustomerInput, value: any) => {
    const updated = [...editCustomers];
    updated[cIdx] = { ...updated[cIdx], [field]: value };
    setEditCustomers(updated);
  };

  return (
    <div className="space-y-6">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-extrabold text-slate-900 font-cairo">شاشة الاستعلام والمحفوظات</h2>
            <span className="text-[11px] font-bold bg-slate-100 text-slate-600 px-2.5 py-0.5 rounded-full border border-slate-200 font-mono">
              {invoices.length} فاتورة مسجلة
            </span>
            {isLoadingSheets && (
              <span className="flex items-center gap-1.5 text-xs font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-full border border-blue-200 animate-pulse">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                جاري جلب الفواتير من جوجل شيت...
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 mt-1">
            يتم جلب الفواتير مباشرة من جوجل شيت عند فتح الشاشة، والبحث وتعيين الأدراج وتحديث الحالات.
          </p>
        </div>

        {/* Actions & Refresh */}
        <div className="flex items-center gap-3">
          {sheetNotice && (
            <div className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl flex items-center gap-1.5 shadow-xs">
              <Check className="w-4 h-4 text-emerald-600" />
              <span>{sheetNotice}</span>
            </div>
          )}

          <button
            type="button"
            disabled={isLoadingSheets}
            onClick={() => handleLoadInvoicesFromSheet(false)}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 shadow-sm hover:shadow active:scale-95"
            title="جلب الفواتير المسجلة على جوجل شيت عند الحاجة"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingSheets ? "animate-spin text-white" : ""}`} />
            <span>{isLoadingSheets ? "جاري الجلب من شيت..." : "جلب الفواتير من جوجل شيت 📥"}</span>
          </button>
        </div>
      </div>

      {/* Mojeeb WhatsApp Dispatch Status Banner */}
      {whatsappNotice && (
        <div
          className={`rounded-xl p-4 border flex items-start justify-between gap-3 shadow-xs font-cairo ${
            whatsappNotice.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-rose-50 border-rose-200 text-rose-900"
          }`}
        >
          <div className="flex items-start gap-2.5 text-xs font-bold leading-relaxed">
            {whatsappNotice.type === "success" ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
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

      {/* Search Panel Filter Cards */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 space-y-4">
        <h3 className="font-bold text-sm text-slate-800 font-cairo flex items-center gap-1.5 mb-2">
          <Search className="w-4 h-4 text-slate-500" />
          محددات البحث المتقدم:
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">رقم الفاتورة</label>
            <input 
              type="text" 
              value={searchId} 
              onChange={(e) => setSearchId(e.target.value)} 
              placeholder="e.g. 104"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">اسم العميل</label>
            <input 
              type="text" 
              value={searchName} 
              onChange={(e) => setSearchName(e.target.value)} 
              placeholder="أحمد أو علي..."
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-cairo"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">الرقم القومي</label>
            <input 
              type="text" 
              value={searchNationalId} 
              onChange={(e) => setSearchNationalId(e.target.value)} 
              placeholder="14 رقم"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">رقم الهاتف</label>
            <input 
              type="text" 
              value={searchPhone} 
              onChange={(e) => setSearchPhone(e.target.value)} 
              placeholder="01xxxxxxxxx"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">نوع الخدمة</label>
            <input 
              type="text" 
              value={searchService} 
              onChange={(e) => setSearchService(e.target.value)} 
              placeholder="جواز أو تجديد..."
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-cairo"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">من تاريخ</label>
            <input 
              type="date" 
              value={dateFrom} 
              onChange={(e) => setDateFrom(e.target.value)} 
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[10px] font-bold text-slate-500 font-cairo">إلى تاريخ</label>
            <input 
              type="date" 
              value={dateTo} 
              onChange={(e) => setDateTo(e.target.value)} 
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono"
            />
          </div>

        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyDeferredFilter((prev) => !prev)}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold font-cairo flex items-center gap-2 transition-all cursor-pointer border ${
                onlyDeferredFilter
                  ? "bg-rose-600 text-white border-rose-700 shadow-sm"
                  : unpaidDeferredStats.count > 0
                    ? "bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <Banknote className="w-4 h-4 shrink-0" />
              <span>
                فواتير عليها مبلغ آجل متبقي ({unpaidDeferredStats.count})
              </span>
              {unpaidDeferredStats.totalRemaining > 0 && (
                <span className={`font-mono px-1.5 py-0.5 rounded text-[11px] font-black ${
                  onlyDeferredFilter ? "bg-white/20 text-white" : "bg-rose-600 text-white"
                }`}>
                  {unpaidDeferredStats.totalRemaining.toFixed(0)} ج.م
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={isSyncingDeferred}
              onClick={handleSyncDeferredToSheet}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold font-cairo flex items-center gap-1.5 transition-all cursor-pointer border bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300 disabled:opacity-50"
              title="حفظ جميع بنود الآجل وسجل السداد مباشرة في ورقة Deferred_الآجل بملف جوجل شيت"
            >
              <Save className={`w-3.5 h-3.5 shrink-0 ${isSyncingDeferred ? "animate-pulse" : ""}`} />
              <span>{isSyncingDeferred ? "جاري حفظ الآجل..." : "حفظ بنود الآجل على جوجل شيت"}</span>
            </button>
          </div>

          <button 
            onClick={() => {
              setSearchId("");
              setSearchName("");
              setSearchNationalId("");
              setSearchPhone("");
              setSearchService("");
              setDateFrom("");
              setDateTo("");
              setOnlyDeferredFilter(false);
            }}
            className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-100 rounded-lg text-xs font-bold font-cairo flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            تصفير الفلترة
          </button>
        </div>
      </div>

      {/* HIGH-VISIBILITY VISUAL + AUDIBLE INQUIRY ALERT FOR UNPAID DEFERRED BALANCES */}
      {hasActiveSearch && filteredUnpaidDeferred.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-rose-700 bg-linear-to-l from-rose-600 via-red-600 to-rose-700 text-white p-4 sm:p-5 shadow-lg ring-4 ring-rose-200 font-cairo space-y-3 animate-fade-in"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-white/15 border border-white/30 rounded-xl shrink-0 animate-pulse">
                <ShieldAlert className="w-6 h-6 text-amber-300" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm sm:text-base font-black">
                    تنبيه هام للموظف: يوجد مبلغ آجل غير مسدد على العميل المُستعلَم عنه!
                  </h4>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-300 text-rose-950 text-[11px] font-black">
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>تنبيه صوتي ونظري</span>
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-rose-50 font-bold leading-relaxed">
                  يوجد{" "}
                  <strong className="underline decoration-amber-300">
                    {filteredUnpaidDeferred.length} {filteredUnpaidDeferred.length === 1 ? "فاتورة" : "فواتير"}
                  </strong>{" "}
                  في نتائج البحث عليها متبقي آجل بإجمالي{" "}
                  <strong className="font-mono text-base text-amber-200">
                    {filteredUnpaidDeferredTotal.toFixed(2)} ج.م
                  </strong>{" "}
                  — لا يمكن إتمام تسليم الأوراق النهائي قبل تقفيل المبلغ الآجل بالكامل.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => playDeferredAlertSound(true)}
              className="px-3 py-1.5 bg-white/15 hover:bg-white/25 border border-white/30 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
              title="إعادة تشغيل صوت التنبيه"
            >
              <Volume2 className="w-4 h-4 text-amber-300" />
              <span>إعادة الصوت</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {filteredUnpaidDeferred.slice(0, 4).map((inv) => {
              const def = getInvoiceDeferredSummary(inv);
              const primaryName = inv.customers[0]?.arabicName || "عميل";
              return (
                <div
                  key={inv.invoiceId}
                  className="bg-white/12 border border-white/25 rounded-xl px-3 py-2 flex flex-wrap items-center gap-2.5 text-xs"
                >
                  <span className="font-mono font-black text-amber-200">#{inv.invoiceId}</span>
                  <span className="font-extrabold text-white">{primaryName}</span>
                  <span className="px-2 py-0.5 rounded-md bg-amber-300 text-rose-950 font-mono font-black">
                    متبقي {def.remainingDeferred.toFixed(0)} ج.م
                  </span>
                  <button
                    type="button"
                    onClick={() => openDeferredModal(inv, "collect")}
                    className="px-2.5 py-1 bg-white hover:bg-amber-100 text-rose-700 rounded-lg text-[11px] font-black flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>تحصيل وتقفيل الآجل</span>
                  </button>
                </div>
              );
            })}
            {filteredUnpaidDeferred.length > 4 && (
              <span className="self-center text-xs font-extrabold text-amber-200 px-2">
                + {filteredUnpaidDeferred.length - 4} فواتير أخرى عليها آجل بالأسفل
              </span>
            )}
          </div>
        </div>
      )}

      {/* Results Header */}
      <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-slate-500 px-1 font-cairo">
        <span>عرض النتائج: {filteredInvoices.length} فاتورة مطابقة من أصل {invoices.length}</span>
        {unpaidDeferredStats.count > 0 && (
          <span className="text-rose-700 font-extrabold bg-rose-50 border border-rose-200 px-3 py-1 rounded-lg">
            ⚠️ تنبيه: يوجد {unpaidDeferredStats.count} فاتورة عليها متبقي آجل بإجمالي {unpaidDeferredStats.totalRemaining.toFixed(2)} ج.م (مُميزة بالأحمر)
          </span>
        )}
      </div>

      {/* Grid of Invoices */}
      <div className="grid md:grid-cols-2 gap-5">
        {filteredInvoices.map((inv) => {
          const deferred = getInvoiceDeferredSummary(inv);
          const hasUnpaidDeferred = deferred.hasUnpaidDeferred;
          const isDeferredSettled = deferred.isDeferredSettled;

          return (
            <div 
              key={inv.invoiceId} 
              className={`rounded-2xl shadow-xs overflow-hidden transition-all duration-200 hover:shadow-md flex flex-col justify-between border-r-8 ${
                hasUnpaidDeferred
                  ? "bg-rose-50/45 border-2 border-rose-600 ring-2 ring-rose-200 border-r-rose-600"
                  : `bg-white border ${
                      inv.status === "NEW"
                        ? "border-r-blue-500"
                        : inv.status === "READY"
                          ? "border-r-emerald-500"
                          : "border-r-rose-500"
                    }`
              }`}
            >
              {/* RED UNPAID DEFERRED ALERT BANNER */}
              {hasUnpaidDeferred && (
                <div className="bg-rose-600 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 font-cairo">
                  <div className="flex items-center gap-2 text-xs font-black">
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>
                      تنبيه هام: متبقي على العميل مبلغ آجل{" "}
                      <span className="font-mono text-sm underline decoration-amber-300">
                        {deferred.remainingDeferred.toFixed(2)} ج.م
                      </span>
                      {deferred.paidDeferred > 0
                        ? ` (سُدد من الآجل ${deferred.paidDeferred.toFixed(0)} ج.م من أصل ${deferred.originalDeferred.toFixed(0)} ج.م)`
                        : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDeferredModal(inv, "collect")}
                    className="px-3 py-1 bg-white hover:bg-amber-100 text-rose-700 rounded-lg text-[11px] font-black flex items-center gap-1 shadow-xs cursor-pointer transition-colors"
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>سداد الآجل الآن</span>
                  </button>
                </div>
              )}

              {/* GREEN SETTLED DEFERRED BANNER */}
              {isDeferredSettled && (
                <div className="bg-emerald-50 border-b border-emerald-200 text-emerald-950 px-4 py-2 flex flex-wrap items-center justify-between gap-2 font-cairo text-[11px] font-extrabold">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      تم سداد المبلغ الآجل بالكامل ({deferred.originalDeferred.toFixed(2)} ج.م)
                      {deferred.lastPayment?.collectedBy ? ` — التحصيل بواسطة: ${deferred.lastPayment.collectedBy}` : ""}
                      {deferred.lastPayment?.paidAt ? ` (${formatInvoiceDateDisplay(deferred.lastPayment.paidAt)})` : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDeferredModal(inv, "collect")}
                    className="text-emerald-800 hover:underline font-black cursor-pointer"
                  >
                    عرض سجل السداد
                  </button>
                </div>
              )}

              {/* Card Header */}
              <div className={`p-5 border-b flex justify-between items-start ${
                hasUnpaidDeferred ? "border-rose-200 bg-rose-50/70" : "border-slate-100 bg-slate-50/50"
              }`}>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 font-mono">فاتورة #{inv.invoiceId}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold font-cairo ${
                      inv.status === "NEW" ? "bg-blue-50 text-blue-700 border border-blue-100" :
                      inv.status === "READY" ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-rose-50 text-rose-700 border border-rose-100"
                    }`}>
                      {inv.status === "NEW" ? "جديدة" : inv.status === "READY" ? "جاهزة للتسليم" : "تم التسليم للعميل"}
                    </span>
                    {hasUnpaidDeferred && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black font-cairo bg-rose-600 text-white">
                        متبقي آجل: {deferred.remainingDeferred.toFixed(0)} ج.م
                      </span>
                    )}
                    {isDeferredSettled && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black font-cairo bg-emerald-100 text-emerald-800 border border-emerald-300">
                        ✓ تم رد الآجل
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-300" />
                    <span>تاريخ: {formatInvoiceDateDisplay(inv.date)}</span>
                    <span className="text-slate-300">|</span>
                    <span>بواسطة: {inv.employeeName}</span>
                  </div>
                  {(() => {
                    const customHolidays = settings.customHolidays || [];
                    const includeSaturday = settings.includeSaturdayAsWeekend !== false;
                    const allDates: string[] = [];
                    let hasMultiple = false;
                    inv.customers.forEach((c) => {
                      if (c.services.length > 1) hasMultiple = true;
                      const seqServices = recalculateCustomerServicesDeliveryDates(
                        c.services,
                        inv.date || new Date(),
                        services,
                        customHolidays,
                        includeSaturday
                      );
                      seqServices.forEach((s) => {
                        if (s.deliveryDate) allDates.push(s.deliveryDate);
                      });
                    });
                    const maxDate = allDates.length > 0 ? [...allDates].sort().reverse()[0] : "";
                    if (!maxDate) return null;
                    const dayName = getArabicDayName(maxDate);
                    return (
                      <div className="text-[10px] text-indigo-700 bg-indigo-50/80 border border-indigo-100 rounded-md px-2 py-0.5 mt-1 inline-flex items-center gap-1 font-bold font-cairo">
                        <Calendar className="w-3 h-3 text-indigo-500" />
                        <span>موعد التسليم النهائي: {dayName ? `${dayName} ` : ""}{maxDate}</span>
                        {hasMultiple && <span className="text-[9px] text-indigo-500 font-normal font-cairo">(تراكمي)</span>}
                      </div>
                    );
                  })()}
                </div>

                <div className="flex gap-1.5 no-print">
                  <button 
                    onClick={() => handleOpenEdit(inv)}
                    className="p-1.5 text-slate-500 hover:bg-slate-200/50 hover:text-slate-950 rounded-lg transition-colors"
                    title="تعديل الفاتورة"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button 
                    onClick={() => setPrintInvoice(inv)}
                    className="p-1.5 text-slate-500 hover:bg-slate-200/50 hover:text-slate-950 rounded-lg transition-colors"
                    title="طباعة إيصال حراري"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                  <button 
                    onClick={() => handleDeleteInvoice(inv.invoiceId)}
                    className="p-1.5 text-rose-400 hover:bg-rose-50 hover:text-rose-600 rounded-lg transition-colors"
                    title="حذف الفاتورة"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Card Body - Customer breakdowns */}
              <div className={`p-5 flex-1 ${inv.customers.length > 1 ? "space-y-3.5" : "space-y-4"}`}>
                {inv.customers.map((cust, cIdx) => {
                  const isMultiCustomer = inv.customers.length > 1;
                  const customerOrdinal = getArabicOrdinalLabel(cIdx);
                  return (
                    <div
                      key={cIdx}
                      className={
                        isMultiCustomer
                          ? "border-2 border-black rounded-xl p-3 bg-white shadow-xs text-xs"
                          : "border-b border-slate-100 pb-3 last:border-0 last:pb-0 text-xs"
                      }
                    >
                      {isMultiCustomer && (
                        <div className="mb-2 pb-1.5 border-b border-black/20 flex items-center justify-between">
                          <span className="px-2 py-0.5 rounded bg-black text-white text-[10px] font-extrabold font-cairo">
                            العميل {customerOrdinal}
                          </span>
                          <span className="font-mono font-bold text-black text-[11px]">{cust.phone}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-extrabold text-black text-sm font-cairo">
                        <span>{cIdx + 1}. {cust.arabicName}</span>
                        {!isMultiCustomer && <span className="font-mono font-bold text-black">{cust.phone}</span>}
                      </div>
                      
                      {cust.englishName && (
                        <div className="text-xs text-black font-bold font-mono mt-0.5 pr-3">
                          EN: {cust.englishName}
                        </div>
                      )}

                      {cust.profession && (
                        <div className="text-xs text-black font-bold font-cairo pr-3">
                          المهنة بالاستمارة: {cust.profession}
                        </div>
                      )}

                      {cust.applicantCapacity && (
                        <div className="text-xs text-black font-bold font-cairo pr-3">
                          صفة مقدم الطلب: {cust.applicantCapacity}
                        </div>
                      )}

                      {/* Customer services list */}
                      <div className="mt-2 space-y-2 pl-1">
                        {cust.services.map((s, sIdx) => {
                          const matched = services.find(srv => srv.id === s.serviceId || srv.name === s.serviceId);
                          const isCompleted = !!s.completed;
                          return (
                            <div 
                              key={sIdx} 
                              className={`p-2.5 rounded-xl border transition-all ${
                                isCompleted 
                                  ? "bg-emerald-50/70 border-emerald-200/90 text-emerald-950" 
                                  : "bg-slate-50/70 border-slate-150 text-slate-800"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2 text-xs">
                                <div className="flex items-start gap-2 flex-1">
                                  {/* Completion Checkbox */}
                                  <button
                                    type="button"
                                    onClick={() => handleToggleServiceCompleted(inv, cIdx, sIdx)}
                                    className={`mt-0.5 p-1 rounded-lg border transition-all flex items-center justify-center shrink-0 cursor-pointer ${
                                      isCompleted
                                        ? "bg-emerald-600 border-emerald-700 text-white shadow-xs"
                                        : "bg-white border-slate-300 text-slate-300 hover:border-emerald-500 hover:text-emerald-500"
                                    }`}
                                    title={isCompleted ? "اضغط لإلغاء إتمام الخدمة" : "اضغط لوضع علامة تم الانتهاء من تنفيذ هذه الخدمة"}
                                  >
                                    <Check className={`w-3.5 h-3.5 ${isCompleted ? "stroke-[3]" : "opacity-0 hover:opacity-100"}`} />
                                  </button>

                                  <div className="flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5 font-bold font-cairo">
                                      <span className={isCompleted ? "line-through text-emerald-800" : "text-slate-800"}>
                                        {s.serviceId}
                                      </span>
                                      {isCompleted && (
                                        <span className="bg-emerald-600 text-white text-[10px] px-1.5 py-0.2 rounded-md font-bold">
                                          ✓ تم الإنجاز
                                        </span>
                                      )}
                                    </div>

                                    {/* Completion Timestamp */}
                                    {s.completedAt && (
                                      <div className="flex items-center gap-1 text-[10px] text-emerald-700 font-mono font-medium">
                                        <Clock className="w-3 h-3 text-emerald-600 shrink-0" />
                                        <span>تاريخ الإنجاز: {s.completedAt}</span>
                                      </div>
                                    )}

                                    {/* Execution Note */}
                                    {s.executionNote && s.executionNote.trim() && (
                                      <div className="bg-white/90 border border-emerald-200 text-emerald-900 text-[10px] rounded-lg p-1.5 font-cairo">
                                        <span className="font-bold text-emerald-700">📝 ملاحظة التنفيذ: </span>
                                        <span>{s.executionNote}</span>
                                      </div>
                                    )}

                                    {/* Action buttons for this specific service: Note & WhatsApp Partial */}
                                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setNoteModal({
                                            invoice: inv,
                                            customerIndex: cIdx,
                                            serviceIndex: sIdx,
                                            currentNote: s.executionNote || "",
                                            completed: isCompleted,
                                            serviceName: matched?.name || s.serviceId,
                                            customerName: cust.arabicName
                                          });
                                        }}
                                        className="text-[10px] font-bold text-blue-700 hover:text-blue-900 bg-white border border-blue-200 hover:bg-blue-50 px-2 py-0.5 rounded-md flex items-center gap-1 transition-colors shadow-2xs cursor-pointer font-cairo"
                                        title="كتابة أو تعديل ملاحظة أثناء تنفيذ هذه الخدمة (تأخير، مندوب، إلخ)"
                                      >
                                        <Edit3 className="w-2.5 h-2.5 text-blue-600" />
                                        <span>{s.executionNote ? "تعديل الملاحظة" : "إضافة ملاحظة تنفيذ"}</span>
                                      </button>

                                      {isCompleted && (
                                        <button
                                          type="button"
                                          disabled={Boolean(sendingWhatsAppKey)}
                                          onClick={() => handleSendWhatsAppPartial(inv, cIdx, sIdx)}
                                          className="text-[10px] font-bold text-emerald-800 hover:text-emerald-950 bg-emerald-100 hover:bg-emerald-200 disabled:opacity-60 disabled:cursor-not-allowed border border-emerald-300 px-2 py-0.5 rounded-md flex items-center gap-1 transition-colors shadow-2xs cursor-pointer font-cairo"
                                          title="إرسال إشعار واتساب عبر Mojeeb API بانتهاء هذه الخدمة وجاري استكمال باقي المعاملات"
                                        >
                                          {sendingWhatsAppKey === `partial-${inv.invoiceId}-${cIdx}-${sIdx}` ? (
                                            <>
                                              <RefreshCw className="w-2.5 h-2.5 text-emerald-700 animate-spin" />
                                              <span>جاري الإرسال...</span>
                                            </>
                                          ) : (
                                            <>
                                              <MessageSquare className="w-2.5 h-2.5 text-emerald-700" />
                                              <span>إشعار جزئي (API)</span>
                                            </>
                                          )}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex flex-col items-end gap-1 font-mono text-[10px]">
                                  <div className="flex items-center gap-1">
                                    {s.fineAmount && s.fineAmount > 0 ? (
                                      <span className="text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded-sm border border-amber-200 font-cairo">
                                        {s.fineName || "غرامة"}: +{s.fineAmount * s.quantity} ج.م
                                      </span>
                                    ) : null}
                                    {s.deliveryDate && (
                                      <span className="text-indigo-800 bg-indigo-50 px-1.5 py-0.5 rounded-sm border border-indigo-200">
                                        {s.deliveryDate}
                                      </span>
                                    )}
                                    <span className="text-slate-500 font-bold">x{s.quantity}</span>
                                  </div>
                                </div>
                              </div>

                              {/* Individual Delivery Instructions */}
                              {matched?.instructions && (
                                <div className="text-[10px] text-blue-800 bg-blue-50/80 px-2 py-1 rounded-md border border-blue-100/90 mt-1 leading-tight">
                                  <span className="font-bold">📋 تعليمات التسليم: </span>
                                  <span>{matched.instructions}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Archive Drawer badge if ready */}
                {inv.archiveDrawer && (
                  <div className="bg-amber-50 border border-amber-100 text-amber-800 rounded-lg p-2.5 text-xs font-cairo flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-amber-500" />
                    <span>مكان الحفظ: <strong>درج حفظ الأرشيف رقم ({inv.archiveDrawer})</strong></span>
                  </div>
                )}
              </div>

              {/* Card Footer Actions - Change state triggers */}
              <div className={`p-5 border-t flex flex-wrap items-center justify-between gap-3 ${
                hasUnpaidDeferred ? "border-rose-200 bg-rose-50/60" : "border-slate-100 bg-slate-50/20"
              }`}>
                <div className="space-y-0.5">
                  <div className="text-sm font-bold text-slate-900 font-mono">
                    {inv.totalAmount.toFixed(2)} <span className="text-[10px] text-slate-500 font-cairo">ج.م</span>
                  </div>
                  {hasUnpaidDeferred && (
                    <div className="text-[11px] font-extrabold font-cairo text-rose-700">
                      مدفوع: <span className="font-mono">{deferred.paidTotal.toFixed(0)}</span> · متبقي آجل:{" "}
                      <span className="font-mono">{deferred.remainingDeferred.toFixed(0)} ج.م</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 items-center">
                  <button
                    type="button"
                    onClick={() => openDeferredModal(inv, hasUnpaidDeferred ? "collect" : "edit")}
                    className={`font-bold font-cairo text-[11px] px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors border ${
                      hasUnpaidDeferred
                        ? "bg-rose-600 hover:bg-rose-700 text-white border-rose-700 shadow-xs"
                        : isDeferredSettled
                          ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300"
                          : "bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300"
                    }`}
                    title={
                      hasUnpaidDeferred
                        ? "تسجيل سداد المبلغ الآجل واسم الموظف المُحصِّل"
                        : isDeferredSettled
                          ? "عرض سجل سداد المبلغ الآجل"
                          : "تسجيل مبلغ متبقي آجل على العميل"
                    }
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>
                      {hasUnpaidDeferred
                        ? "سداد الآجل"
                        : isDeferredSettled
                          ? "سجل الآجل ✓"
                          : "تسجيل آجل"}
                    </span>
                  </button>
                  {inv.status === InvoiceStatus.NEW && (() => {
                    const totalServices = inv.customers.reduce((acc, c) => acc + c.services.length, 0);
                    const completedServices = inv.customers.reduce((acc, c) => acc + c.services.filter(s => s.completed).length, 0);
                    const hasCompletedSome = completedServices > 0;
                    const allCompleted = totalServices > 0 && completedServices === totalServices;
                    const isMulti = totalServices > 1 || inv.customers.length > 1;

                    return (
                      <div className="flex items-center gap-1.5">
                        {isMulti && (
                          <span className={`text-[10px] font-bold px-2 py-1 rounded-md font-cairo ${
                            allCompleted 
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-300" 
                              : (hasCompletedSome ? "bg-amber-100 text-amber-800 border border-amber-300" : "bg-slate-100 text-slate-500 border border-slate-200")
                          }`}>
                            إنجاز: {completedServices} من {totalServices}
                          </span>
                        )}
                        <button
                          onClick={() => handleOpenDrawerPrompt(inv)}
                          className={`font-bold font-cairo text-[11px] px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                            allCompleted
                              ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-md ring-2 ring-emerald-400 ring-offset-1 animate-pulse"
                              : (hasCompletedSome
                                  ? "bg-emerald-700 hover:bg-emerald-600 text-white shadow-xs"
                                  : "bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs")
                          }`}
                          title={
                            allCompleted
                              ? "تم إنجاز كامل الخدمات بنجاح! جاهز للتسليم الآن"
                              : (hasCompletedSome ? `تم إنجاز ${completedServices} خدمة. اضغط للأرشفة وتجهيز التسليم` : "جاهز للتسليم")
                          }
                        >
                          <PackageOpen className="w-3.5 h-3.5" />
                          <span>جاهز للتسليم</span>
                          {allCompleted && <Sparkles className="w-3 h-3 text-amber-300" />}
                        </button>
                      </div>
                    );
                  })()}

                  {inv.status === InvoiceStatus.READY && (
                    <button
                      type="button"
                      onClick={() => handleSetDelivered(inv)}
                      className={
                        hasUnpaidDeferred
                          ? "bg-amber-600 hover:bg-rose-700 text-white border border-rose-800 ring-2 ring-rose-300 font-black font-cairo text-[11px] px-3 py-1.5 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                          : "bg-rose-600 hover:bg-rose-500 text-white font-bold font-cairo text-[11px] px-3 py-1.5 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                      }
                      title={
                        hasUnpaidDeferred
                          ? `مغلق مؤقتاً: متبقي على العميل ${deferred.remainingDeferred.toFixed(2)} ج.م آجل — يجب تقفيل الآجل قبل إتمام التسليم`
                          : "تسليم الأوراق للعميل وتحويل الحالة إلى تم التسليم"
                      }
                    >
                      {hasUnpaidDeferred ? (
                        <>
                          <Lock className="w-3.5 h-3.5 text-amber-200" />
                          <span>تم تسليم الأوراق (آجل متبقي!)</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>تم تسليم الأوراق</span>
                        </>
                      )}
                    </button>
                  )}

                  {/* Resend buttons for WhatsApp messages via Mojeeb API */}
                  <button
                    type="button"
                    disabled={Boolean(sendingWhatsAppKey)}
                    onClick={() => {
                      if (inv.status === InvoiceStatus.NEW) handleSendWhatsAppWelcome(inv);
                      else if (inv.status === InvoiceStatus.READY) handleSendWhatsAppReady(inv);
                      else handleSendWhatsAppDelivered(inv);
                    }}
                    className="border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-60 disabled:cursor-not-allowed font-bold font-cairo text-[11px] px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                    title={
                      inv.status === InvoiceStatus.NEW 
                        ? "إعادة إرسال رسالة الترحيب بالفاتورة عبر Mojeeb API" 
                        : (inv.status === InvoiceStatus.READY ? "إعادة إرسال إشعار جاهزية الأوراق عبر Mojeeb API" : "إعادة إرسال إشعار تسليم الأوراق عبر Mojeeb API")
                    }
                  >
                    {sendingWhatsAppKey === `inv-${inv.invoiceId}` ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        جاري الإرسال
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        واتساب API
                      </>
                    )}
                  </button>

                  {onOpenFirstContact && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetCustomer =
                          inv.customers.find((c) => c.phone && c.phone.trim().length > 0) ||
                          inv.customers[0];
                        const names =
                          inv.customers.length > 1
                            ? inv.customers.map((c) => c.arabicName).join(" و ")
                            : targetCustomer?.arabicName || "";
                        onOpenFirstContact({
                          customerName: names,
                          phone: targetCustomer?.phone?.trim() || "",
                          topic: `متابعة الفاتورة رقم #${inv.invoiceId}`,
                        });
                      }}
                      className="border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 font-bold font-cairo text-[11px] px-2.5 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                      title="مراسلة العميل لأول مرة (بدء محادثة جديدة عبر قالب أول مرة)"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      مراسلة أول مرة
                    </button>
                  )}
                </div>
              </div>

            </div>
          );
        })}

        {/* Empty state when no invoices match */}
        {filteredInvoices.length === 0 && (
          <div className="col-span-full bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2 shadow-2xs">
            <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-2xl flex items-center justify-center mx-auto">
              <Search className="w-6 h-6" />
            </div>
            <h4 className="font-extrabold text-slate-800 text-sm font-cairo">لا توجد فواتير معروضة</h4>
            <p className="text-xs text-slate-500 font-cairo">
              لم يتم العثور على فواتير تطابق محددات البحث الحالية. يمكنك تعديل خيارات البحث أو إنشاء فاتورة جديدة.
            </p>
          </div>
        )}
      </div>

      {/* DRAWER NUMBER INPUT PROMPT MODAL */}
      {promptDrawerInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl animate-fade-in-up font-cairo">
            <div className="px-6 py-4 bg-slate-950 text-white flex justify-between items-center">
              <h4 className="font-bold text-sm">أرشفة وتجهيز الاستمارة للتسليم</h4>
              <button onClick={() => setPromptDrawerInvoice(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                يرجى كتابة رقم درج حفظ الأرشيف حتى يسهل العثور على أوراق العميل <strong>{promptDrawerInvoice.customers[0]?.arabicName}</strong> عند حضوره للاستلام لاحقاً:
              </p>
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">رقم درج الأرشيف (أحرف أو أرقام):</label>
                <input 
                  type="text" 
                  value={drawerNo}
                  onChange={(e) => setDrawerNo(e.target.value)}
                  placeholder="مثال: درج أ-4 أو درج 12"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm focus:outline-hidden focus:border-blue-500 font-bold"
                  autoFocus
                />
              </div>
            </div>
            <div className="px-6 py-4 bg-slate-50 flex justify-end gap-2 border-t border-slate-100">
              <button 
                onClick={() => setPromptDrawerInvoice(null)}
                className="px-4 py-2 text-slate-500 text-xs font-bold"
              >
                إلغاء
              </button>
              <button 
                onClick={handleSaveDrawerNo}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg flex items-center gap-1 transition-colors"
              >
                حفظ وإرسال إشعار جاهز 🚀
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SERVICE EXECUTION NOTE & PARTIAL WHATSAPP MODAL */}
      {noteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl animate-fade-in-up font-cairo">
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
              <div className="flex items-center gap-2">
                <span className="text-emerald-400 font-bold">✓</span>
                <h4 className="font-bold text-sm">ملاحظة تنفيذ الخدمة وإشعار الواتساب</h4>
              </div>
              <button 
                onClick={() => setNoteModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-sky-50 border border-sky-100 rounded-xl p-3 text-xs text-sky-950 space-y-1">
                <div className="font-bold flex items-center justify-between">
                  <span>الخدمة: <strong>{noteModal.serviceName}</strong></span>
                  <span className="font-mono text-[11px] text-sky-700">فاتورة #{noteModal.invoice.invoiceId}</span>
                </div>
                <div className="text-[11px] text-slate-600">
                  العميل: <strong className="text-slate-800">{noteModal.customerName}</strong>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                  <span>ملاحظة التنفيذ (اختياري):</span>
                  <span className="text-[10px] text-slate-400">مثلاً: تأخير بسبب فحص أمني / مع مندوب كذا</span>
                </label>
                <textarea
                  value={noteModal.currentNote}
                  onChange={(e) => setNoteModal({ ...noteModal, currentNote: e.target.value })}
                  placeholder="اكتب أي ملاحظة تمت أثناء تنفيذ هذه الخدمة (كتأخير بسبب كذا أو مع مندوب كذا أو خلافه)..."
                  rows={3}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs focus:outline-hidden focus:border-blue-500 font-cairo leading-relaxed"
                  autoFocus
                />
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed bg-amber-50/70 border border-amber-200/60 p-2.5 rounded-lg text-amber-900">
                📲 يمكنك حفظ الملاحظة فقط، أو حفظها وإرسال <strong>إشعار واتساب فوري</strong> للعميل يفيد بأن هذه الخدمة تم إنجازها بنجاح وجاري استكمال باقي المعاملات تباعاً.
              </p>
            </div>

            <div className="px-6 py-4 bg-slate-50 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNoteModal(null)}
                className="px-3 py-1.5 text-slate-500 hover:text-slate-700 text-xs font-bold"
              >
                إلغاء
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveExecutionNote(noteModal.currentNote, false)}
                  className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold rounded-lg transition-colors cursor-pointer"
                >
                  حفظ الملاحظة فقط 💾
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveExecutionNote(noteModal.currentNote, true)}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  حفظ وإرسال واتساب 📲
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT INVOICE COMPLETE DETAIL MODAL */}
      {editingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col justify-between overflow-hidden shadow-2xl font-cairo">
            
            <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center">
              <h4 className="font-bold text-md">تعديل بيانات الفاتورة #{editingInvoice.invoiceId}</h4>
              <button onClick={() => setEditingInvoice(null)}>
                <X className="w-5 h-5 text-slate-300" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto flex-1">
              {editCustomers.map((cust, cIdx) => {
                const theme = getCustomerTheme(cIdx);
                const customerOrdinal = getArabicOrdinalLabel(cIdx);
                const isMultiCustomer = editCustomers.length > 1;
                return (
                <React.Fragment key={cIdx}>
                  {isMultiCustomer && cIdx > 0 && (
                    <div className="flex items-center gap-3 py-1 select-none">
                      <div className="flex-1 border-t-[3px] border-black" />
                      <span className="px-3.5 py-0.5 rounded-lg text-[11px] font-extrabold font-cairo bg-black text-white">
                        العميل {customerOrdinal}
                      </span>
                      <div className="flex-1 border-t-[3px] border-black" />
                    </div>
                  )}
                  <div
                    className={`rounded-2xl p-4 space-y-4 bg-white ${
                      isMultiCustomer
                        ? "border-[3px] border-black ring-2 ring-black/15 shadow-md"
                        : theme.cardBorder
                    }`}
                  >
                    <div className={`-mx-4 -mt-4 px-4 py-3 mb-2 rounded-t-xl flex items-center justify-between gap-2 ${theme.headerBg}`}>
                      <div className="flex items-center gap-2">
                        <span className={`w-6 h-6 rounded-lg text-xs font-black font-mono flex items-center justify-center ${theme.badgeBg}`}>
                          {cIdx + 1}
                        </span>
                        <h5 className={`font-extrabold text-xs ${theme.titleText}`}>
                          بيانات العميل {customerOrdinal} {cust.arabicName?.trim() ? `— ${cust.arabicName.trim()}` : ""}
                        </h5>
                      </div>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${theme.pillBg}`}>
                        {cust.services.length} {cust.services.length === 1 ? "خدمة" : "خدمات"}
                      </span>
                    </div>
                  
                  <div className="grid md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">الاسم العربي:</label>
                      <input 
                        type="text" 
                        value={cust.arabicName} 
                        onChange={(e) => handleEditCustomerField(cIdx, "arabicName", e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">رقم الهاتف:</label>
                      <input 
                        type="text" 
                        value={cust.phone} 
                        onChange={(e) => handleEditCustomerField(cIdx, "phone", e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  {/* English Name on its own separate full-width row */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-700 font-cairo flex items-center justify-between gap-2">
                      <span>الاسم بالإنجليزي (حروف كبيرة):</span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditEnKeyboardIdx((prev) => (prev === cIdx ? null : cIdx))
                        }
                        className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10.5px] font-black flex items-center gap-1 cursor-pointer"
                      >
                        <Keyboard className="w-3.5 h-3.5" />
                        <span>{editEnKeyboardIdx === cIdx ? "إخفاء لوحة الحروف" : "لوحة الحروف A-Z"}</span>
                      </button>
                    </div>
                    <input 
                      type="text" 
                      value={cust.englishName} 
                      onChange={(e) => handleEditCustomerField(cIdx, "englishName", e.target.value.toUpperCase())}
                      dir="ltr"
                      placeholder="MOHAMED AHMED..."
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3.5 py-2.5 text-xs font-bold font-mono tracking-wide text-slate-800 focus:outline-hidden focus:border-blue-500 focus:bg-white"
                    />
                    {editEnKeyboardIdx === cIdx && (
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
                        onClose={() => setEditEnKeyboardIdx(null)}
                      />
                    )}
                    <p className="text-[10.5px] text-slate-500 font-cairo">
                      تعديل الاسم الإنجليزي هنا خاص بهذه الفاتورة فقط ولن يغيّر الترجمة الثابتة المحفوظة على الشيت.
                    </p>
                  </div>

                  <div className="grid md:grid-cols-3 gap-4">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">الرقم القومي:</label>
                      <input 
                        type="text" 
                        value={cust.nationalId} 
                        onChange={(e) => handleEditCustomerField(cIdx, "nationalId", e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">المهنة:</label>
                      <input 
                        type="text" 
                        value={cust.profession} 
                        onChange={(e) => handleEditCustomerField(cIdx, "profession", e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">صفة مقدم الطلب:</label>
                      <select 
                        value={cust.applicantCapacity || ""} 
                        onChange={(e) => handleEditCustomerField(cIdx, "applicantCapacity", e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-bold font-cairo cursor-pointer"
                      >
                        <option value="" disabled className="text-slate-400">-- اختر صفة مقدم الطلب --</option>
                        {applicantCapacityOptions.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Edit selected services */}
                  <div className={`space-y-3 p-3 rounded-xl border-2 ${theme.servicesBoxBg}`}>
                    <div className="flex justify-between items-center">
                      <span className={`text-[11px] font-extrabold ${theme.titleText}`}>
                        الخدمات للعميل {customerOrdinal} ({cust.services.length}):
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const updated = [...editCustomers];
                          updated[cIdx].services.push({
                            serviceId: services[0]?.name || "",
                            quantity: 1,
                            price: 0,
                            deliveryDate: ""
                          });
                          setEditCustomers(updated);
                        }}
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer font-cairo ${theme.addServiceBtn}`}
                      >
                        + إضافة خدمة للعميل {customerOrdinal}
                      </button>
                    </div>
                    {cust.services.map((s, sIdx) => {
                      const isPass = s.serviceId.trim().startsWith("#");
                      const sTheme = getServiceItemTheme(sIdx);
                      return (
                        <React.Fragment key={sIdx}>
                          {sIdx > 0 && (
                            <div className="flex items-center gap-2">
                              <div className="flex-1 border-t border-dashed border-slate-300" />
                              <span className="text-[10px] font-bold bg-white border border-slate-300 text-slate-700 px-2.5 py-0.5 rounded-full font-cairo">
                                ➕ خدمة ({sIdx + 1}) لنفس العميل {customerOrdinal}
                              </span>
                              <div className="flex-1 border-t border-dashed border-slate-300" />
                            </div>
                          )}
                          <div className={`space-y-1.5 p-2.5 rounded-xl overflow-hidden ${sTheme.wrapper}`}>
                            <div className={`-mx-2.5 -mt-2.5 px-3 py-1.5 mb-2 flex items-center justify-between text-[11px] ${sTheme.headerBg}`}>
                              <div className="flex items-center gap-1.5">
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${sTheme.badge}`}>
                                  خدمة {sIdx + 1}
                                </span>
                                <span className={`font-bold ${sTheme.title}`}>
                                  {s.serviceId || "خدمة"}
                                </span>
                              </div>
                              <span className="text-[10px] text-slate-600 font-bold">العميل {customerOrdinal}</span>
                            </div>
                            <div className="flex gap-2 items-center">
                            <select
                              value={s.serviceId}
                              onChange={(e) => {
                                const updated = [...editCustomers];
                                updated[cIdx].services[sIdx].serviceId = e.target.value;
                                if (e.target.value.trim().startsWith("#")) {
                                  updated[cIdx].services[sIdx].quantity = 1;
                                } else {
                                  updated[cIdx].services[sIdx].fineName = "";
                                  updated[cIdx].services[sIdx].fineAmount = 0;
                                }
                                setEditCustomers(updated);
                              }}
                              className="flex-1 bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-cairo"
                            >
                              {services.map((srv, idx) => (
                                <option key={srv.id} value={srv.name}>
                                  {idx + 1}. {srv.name}
                                </option>
                              ))}
                            </select>
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-slate-400 font-cairo">الكمية:</span>
                              <input
                                type="number"
                                min="1"
                                max={isPass ? "1" : undefined}
                                value={isPass ? 1 : s.quantity}
                                readOnly={isPass}
                                disabled={isPass}
                                title={
                                  isPass
                                    ? "خدمات الجوازات (# / ##) عددها ثابت 1 لكل مواطن ولا يمكن تغييره"
                                    : undefined
                                }
                                onChange={(e) => {
                                  if (isPass) return;
                                  const updated = [...editCustomers];
                                  updated[cIdx].services[sIdx].quantity = parseInt(e.target.value) || 1;
                                  setEditCustomers(updated);
                                }}
                                className={`w-14 border rounded-lg px-2 py-1.5 text-xs font-mono text-center font-bold ${
                                  isPass
                                    ? "bg-slate-100 border-slate-300 text-black cursor-not-allowed select-none"
                                    : "bg-white border-slate-200 text-black"
                                }`}
                              />
                            </div>
                            {cust.services.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = [...editCustomers];
                                  updated[cIdx].services = updated[cIdx].services.filter((_, i) => i !== sIdx);
                                  setEditCustomers(updated);
                                }}
                                className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                title="حذف هذه الخدمة"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>

                          {/* Government fine selection when service starts with # */}
                          {isPass && (() => {
                            const currentFines: { name: string; amount: number }[] = Array.isArray(s.fines) && s.fines.length > 0
                              ? s.fines
                              : (s.fineName || (s.fineAmount && s.fineAmount > 0))
                                ? [{ name: s.fineName || "غرامة حكومية", amount: s.fineAmount || 0 }]
                                : [];

                            const syncServiceFines = (finesArr: { name: string; amount: number }[]) => {
                              const updated = [...editCustomers];
                              updated[cIdx].services[sIdx].fines = finesArr;
                              updated[cIdx].services[sIdx].fineAmount = finesArr.reduce((sum, f) => sum + (f.amount || 0), 0);
                              updated[cIdx].services[sIdx].fineName = finesArr.map((f) => f.name).join(" + ");
                              setEditCustomers(updated);
                            };

                            return (
                              <div className="space-y-1.5 pt-1 border-t border-slate-200/60 text-[11px]">
                                <div className="flex items-center justify-between">
                                  <span className="text-amber-800 font-bold flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                                    غرامات حكومية للجواز (يمكن اختيار أكثر من غرامة):
                                  </span>
                                  {currentFines.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => syncServiceFines([])}
                                      className="text-[10px] text-red-600 hover:text-red-800 font-bold cursor-pointer"
                                    >
                                      إلغاء الغرامات ✕
                                    </button>
                                  )}
                                </div>

                                {currentFines.map((f, fIdx) => (
                                  <div key={fIdx} className="flex items-center gap-1.5 bg-amber-50/50 p-1 rounded-md border border-amber-200">
                                    <input
                                      type="text"
                                      value={f.name}
                                      onChange={(e) => {
                                        const next = [...currentFines];
                                        next[fIdx] = { ...next[fIdx], name: e.target.value };
                                        syncServiceFines(next);
                                      }}
                                      className="flex-1 bg-white border border-amber-300 rounded px-1.5 py-0.5 text-xs font-cairo"
                                      placeholder="مسمى الغرامة..."
                                    />
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        value={f.amount}
                                        onChange={(e) => {
                                          const next = [...currentFines];
                                          next[fIdx] = { ...next[fIdx], amount: parseFloat(e.target.value) || 0 };
                                          syncServiceFines(next);
                                        }}
                                        className="w-16 bg-white border border-amber-300 rounded px-1.5 py-0.5 text-xs font-mono font-bold text-amber-950"
                                      />
                                      <span className="text-[10px] text-slate-400">ج.م</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = currentFines.filter((_, i) => i !== fIdx);
                                        syncServiceFines(next);
                                      }}
                                      className="p-1 text-red-500 hover:text-red-700 cursor-pointer"
                                      title="حذف هذه الغرامة"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                ))}

                                <select
                                  value=""
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    if (!val) return;
                                    const found = governmentFines.find((gf) => gf.name === val);
                                    const next = [
                                      ...currentFines,
                                      {
                                        name: val === "__custom__" ? "غرامة مخصصة" : val,
                                        amount: val === "__custom__" ? 500 : (found ? found.amount : 0)
                                      }
                                    ];
                                    syncServiceFines(next);
                                    e.target.value = "";
                                  }}
                                  className="w-full bg-white border border-amber-300 rounded-md px-2 py-1 text-xs text-amber-950 font-cairo cursor-pointer"
                                >
                                  <option value="">
                                    {currentFines.length === 0 ? "+ إضافة غرامة حكومية للجواز..." : "+ إضافة غرامة أخرى للجواز..."}
                                  </option>
                                  {governmentFines.map((gf) => (
                                    <option key={gf.id} value={gf.name}>
                                      {gf.name} (+{gf.amount} ج.م)
                                    </option>
                                  ))}
                                  <option value="__custom__">غرامة مخصصة...</option>
                                </select>
                              </div>
                            );
                          })()}

                          {/* Service Completion & Execution Note inside Edit Modal */}
                          <div className="pt-2 border-t border-slate-200/60 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="flex items-center gap-2 cursor-pointer text-xs font-bold font-cairo">
                                <input
                                  type="checkbox"
                                  checked={!!s.completed}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    const updated = [...editCustomers];
                                    updated[cIdx].services[sIdx].completed = checked;
                                    if (checked) {
                                      const now = new Date();
                                      const dateStr = now.toISOString().split("T")[0];
                                      const timeStr = now.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", hour12: true });
                                      updated[cIdx].services[sIdx].completedAt = `${dateStr} (${timeStr})`;
                                    } else {
                                      updated[cIdx].services[sIdx].completedAt = undefined;
                                    }
                                    setEditCustomers(updated);
                                  }}
                                  className="w-4 h-4 rounded-sm text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                                />
                                <span className={s.completed ? "text-emerald-700" : "text-slate-700"}>
                                  تم الانتهاء من تنفيذ هذه الخدمة
                                </span>
                              </label>

                              {s.completedAt && (
                                <span className="text-[10px] text-emerald-700 font-mono font-medium bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                                  📅 أُنجزت في: {s.completedAt}
                                </span>
                              )}
                            </div>

                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-slate-500 block">ملاحظة أثناء تنفيذ الخدمة (تأخير، مندوب، إلخ):</label>
                              <input
                                type="text"
                                value={s.executionNote || ""}
                                onChange={(e) => {
                                  const updated = [...editCustomers];
                                  updated[cIdx].services[sIdx].executionNote = e.target.value;
                                  setEditCustomers(updated);
                                }}
                                placeholder="اكتب ملاحظة التنفيذ هنا (اختياري)..."
                                className="w-full bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-xs text-slate-800 font-cairo"
                              />
                            </div>
                          </div>
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>

                </div>
                </React.Fragment>
                );
              })}
            </div>

            <div className="px-6 py-4 bg-slate-50 flex justify-end gap-3 border-t border-slate-100">
              <button 
                onClick={() => setEditingInvoice(null)}
                className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium"
              >
                إلغاء التعديل
              </button>
              <button 
                onClick={handleSaveEdit}
                className="px-5 py-2 bg-slate-900 text-white hover:bg-slate-800 rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors"
              >
                <Save className="w-4 h-4" />
                حفظ التعديلات الفورية
              </button>
            </div>

          </div>
        </div>
      )}

      {/* DEFERRED BALANCE & PAYMENT COLLECTION MODAL */}
      {deferredModalInvoice && (() => {
        const summary = getInvoiceDeferredSummary(deferredModalInvoice);
        const customerLabel = deferredModalInvoice.customers.map((c) => c.arabicName).filter(Boolean).join(" و ");
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl font-cairo border border-slate-200">
              <div className={`px-5 py-4 text-white flex justify-between items-center ${
                summary.hasUnpaidDeferred ? "bg-rose-700" : summary.isDeferredSettled ? "bg-emerald-700" : "bg-slate-900"
              }`}>
                <div className="flex items-center gap-2">
                  <Banknote className="w-5 h-5 text-amber-300" />
                  <div>
                    <h4 className="font-black text-sm leading-tight">
                      إدارة المبلغ الآجل وسداد العميل — فاتورة #{deferredModalInvoice.invoiceId}
                    </h4>
                    <p className="text-[11px] text-white/85 mt-0.5 truncate max-w-[320px]">
                      {customerLabel || "عميل"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeferredModalInvoice(null)}
                  className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
                {/* Financial Summary Strip */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                    <div className="text-[10px] font-bold text-slate-500">إجمالي الفاتورة</div>
                    <div className="text-sm font-black font-mono text-slate-900 mt-0.5">
                      {deferredModalInvoice.totalAmount.toFixed(0)} ج.م
                    </div>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                    <div className="text-[10px] font-bold text-emerald-700">إجمالي المدفوع</div>
                    <div className="text-sm font-black font-mono text-emerald-900 mt-0.5">
                      {summary.paidTotal.toFixed(0)} ج.م
                    </div>
                  </div>
                  <div className={`border rounded-xl p-2.5 ${
                    summary.hasUnpaidDeferred
                      ? "bg-rose-50 border-rose-300"
                      : "bg-emerald-50 border-emerald-200"
                  }`}>
                    <div className={`text-[10px] font-bold ${
                      summary.hasUnpaidDeferred ? "text-rose-700" : "text-emerald-700"
                    }`}>
                      المتبقي الآجل حالياً
                    </div>
                    <div className={`text-sm font-black font-mono mt-0.5 ${
                      summary.hasUnpaidDeferred ? "text-rose-700" : "text-emerald-800"
                    }`}>
                      {summary.remainingDeferred.toFixed(0)} ج.م
                    </div>
                  </div>
                </div>

                {deferredModalInvoice.deferredNotes && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs font-bold text-amber-950">
                    ملاحظة الآجل: {deferredModalInvoice.deferredNotes}
                  </div>
                )}

                {/* Mode Tabs */}
                <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setDeferredTab("collect");
                      setDeferredNotice(null);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-black transition-all cursor-pointer ${
                      deferredTab === "collect"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "text-slate-700 hover:bg-white"
                    }`}
                  >
                    تسجيل سداد الآجل (تحصيل)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeferredTab("edit");
                      setDeferredNotice(null);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-black transition-all cursor-pointer ${
                      deferredTab === "edit"
                        ? "bg-rose-600 text-white shadow-xs"
                        : "text-slate-700 hover:bg-white"
                    }`}
                  >
                    تسجيل / تعديل المبلغ الآجل
                  </button>
                </div>

                {deferredNotice && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs font-bold border ${
                      deferredNotice.type === "success"
                        ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                        : "bg-rose-50 border-rose-300 text-rose-900"
                    }`}
                  >
                    {deferredNotice.text}
                  </div>
                )}

                {deferredTab === "collect" ? (
                  summary.hasUnpaidDeferred ? (
                    <div className="bg-emerald-50/60 border border-emerald-200 rounded-2xl p-4 space-y-3">
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-black text-slate-800 block">
                            المبلغ المُسدَّد من العميل (ج.م):
                          </label>
                          <input
                            type="number"
                            min="1"
                            max={summary.remainingDeferred}
                            step="any"
                            value={paymentAmountInput}
                            onChange={(e) => setPaymentAmountInput(e.target.value)}
                            className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 text-sm font-mono font-black text-emerald-950 focus:outline-hidden focus:border-emerald-600"
                          />
                          <div className="flex gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setPaymentAmountInput(String(summary.remainingDeferred))}
                              className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 hover:bg-emerald-200 cursor-pointer"
                            >
                              سداد كامل ({summary.remainingDeferred} ج.م)
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-black text-slate-800 flex items-center gap-1">
                            <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                            <span>اسم الموظف المُحصِّل للآجل:</span>
                          </label>
                          <input
                            type="text"
                            list="deferred-collectors-list"
                            value={collectorNameInput}
                            onChange={(e) => setCollectorNameInput(e.target.value)}
                            placeholder="اكتب أو اختر اسم الموظف..."
                            className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-2 text-xs font-extrabold text-slate-900 focus:outline-hidden focus:border-emerald-600"
                          />
                          <datalist id="deferred-collectors-list">
                            {collectorOptions.map((name) => (
                              <option key={name} value={name} />
                            ))}
                          </datalist>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700 block">
                          طريقة التحصيل / ملاحظة (اختياري):
                        </label>
                        <input
                          type="text"
                          value={paymentNoteInput}
                          onChange={(e) => setPaymentNoteInput(e.target.value)}
                          placeholder="مثال: نقدي بالمكتب / تحويل إنستا باي / فودافون كاش..."
                          className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-hidden focus:border-emerald-600"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={savingDeferred}
                        onClick={handleRecordDeferredPayment}
                        className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{savingDeferred ? "جاري حفظ السداد..." : "تأكيد استلام وسداد المبلغ الآجل"}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-center space-y-2">
                      <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
                      <div className="text-xs font-black text-emerald-950">
                        {summary.isDeferredSettled
                          ? "تم سداد كامل المبلغ الآجل على هذه الفاتورة بنجاح ✓"
                          : "لا يوجد مبلغ آجل متبقي على هذه الفاتورة حالياً."}
                      </div>
                      {deferredModalInvoice.status === InvoiceStatus.READY && (
                        <button
                          type="button"
                          onClick={() => {
                            const target = deferredModalInvoice;
                            setDeferredModalInvoice(null);
                            handleSetDelivered(target);
                          }}
                          className="mt-1 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-colors"
                        >
                          <CheckCircle className="w-4 h-4" />
                          <span>إتمام تسليم الأوراق للعميل الآن ✓</span>
                        </button>
                      )}
                      {!summary.isDeferredSettled && (
                        <div>
                          <button
                            type="button"
                            onClick={() => setDeferredTab("edit")}
                            className="text-[11px] font-black text-rose-700 hover:underline cursor-pointer"
                          >
                            اضغط هنا لتسجيل مبلغ آجل جديد على الفاتورة
                          </button>
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="bg-rose-50/60 border border-rose-200 rounded-2xl p-4 space-y-3">
                    <p className="text-[11px] font-bold text-rose-900 leading-relaxed">
                      استخدم هذا القسم إذا قال العميل بعد إصدار الفاتورة إنه متبقي عليه مبلغ آجل أو لتعديل قيمة الآجل المسجل.
                    </p>
                    <div className="space-y-1">
                      <label className="text-[11px] font-black text-slate-800 block">
                        إجمالي المبلغ الآجل على العميل (ج.م):
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={deferredModalInvoice.totalAmount}
                        step="any"
                        value={editDeferredAmountInput}
                        onChange={(e) => setEditDeferredAmountInput(e.target.value)}
                        placeholder="0"
                        className="w-full bg-white border border-rose-300 rounded-xl px-3 py-2 text-sm font-mono font-black text-rose-900 focus:outline-hidden focus:border-rose-600"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-700 block">
                        ملاحظة سبب الآجل أو موعد السداد (اختياري):
                      </label>
                      <input
                        type="text"
                        value={editDeferredNotesInput}
                        onChange={(e) => setEditDeferredNotesInput(e.target.value)}
                        placeholder="مثال: سيسدد عند استلام الجواز / تحويل إنستا باي غداً..."
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-hidden focus:border-rose-600"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={savingDeferred}
                      onClick={handleSaveDeferredAmount}
                      className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                    >
                      <Save className="w-4 h-4" />
                      <span>{savingDeferred ? "جاري الحفظ..." : "حفظ المبلغ الآجل على الفاتورة"}</span>
                    </button>
                  </div>
                )}

                {/* Payment History Log */}
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <h5 className="text-xs font-black text-slate-800 flex items-center justify-between">
                    <span>سجل عمليات سداد الآجل ({summary.payments.length})</span>
                    {deferredModalInvoice.deferredRecordedBy && summary.originalDeferred > 0 && (
                      <span className="text-[10px] font-bold text-slate-500">
                        سُجل الآجل بواسطة: {deferredModalInvoice.deferredRecordedBy}
                      </span>
                    )}
                  </h5>
                  {summary.payments.length === 0 ? (
                    <div className="text-[11px] font-bold text-slate-400 bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                      لم يتم تسجيل أي دفعات سداد للآجل بعد.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {summary.payments.map((p, idx) => (
                        <div
                          key={p.id || idx}
                          className="bg-white border border-emerald-200 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="font-black text-emerald-900">
                              سداد مبلغ <span className="font-mono">{Number(p.amount).toFixed(2)} ج.م</span>
                            </div>
                            <div className="text-[11px] font-bold text-slate-600">
                              المُحصِّل: <strong className="text-slate-900">{p.collectedBy}</strong>
                              {p.notes ? ` • ${p.notes}` : ""}
                            </div>
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {formatInvoiceDateDisplay(p.paidAt)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setDeferredModalInvoice(null)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* DELIVERY BLOCKED MODAL — MANDATORY DEFERRED SETTLEMENT BEFORE FINAL DELIVERY */}
      {deliveryBlockedInvoice && (() => {
        const blockedSummary = getInvoiceDeferredSummary(deliveryBlockedInvoice);
        const customerNames = deliveryBlockedInvoice.customers
          .map((c) => c.arabicName)
          .filter(Boolean)
          .join(" ، ");
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 font-cairo">
            <div className="bg-white rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl border-4 border-rose-600 animate-fade-in-up">
              <div className="px-6 py-4 bg-linear-to-l from-rose-700 via-red-600 to-rose-700 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-white/15 border border-white/30 rounded-xl animate-pulse shrink-0">
                    <ShieldAlert className="w-6 h-6 text-amber-300" />
                  </div>
                  <div>
                    <h4 className="font-black text-base leading-tight">
                      توقف! ممنوع إتمام التسليم قبل تقفيل المبلغ الآجل
                    </h4>
                    <p className="text-[11px] text-rose-100 font-bold mt-0.5">
                      فاتورة #{deliveryBlockedInvoice.invoiceId} — {customerNames || "العميل"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeliveryBlockedInvoice(null)}
                  className="p-1.5 rounded-lg hover:bg-white/15 text-white cursor-pointer"
                  title="إغلاق"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                <div className="bg-rose-50 border-2 border-rose-300 rounded-2xl p-4 text-center space-y-2">
                  <div className="text-xs font-extrabold text-rose-800">
                    المبلغ الآجل المتبقي على العميل (واجب التحصيل قبل التسليم)
                  </div>
                  <div className="text-3xl font-black font-mono text-rose-700">
                    {blockedSummary.remainingDeferred.toFixed(2)}{" "}
                    <span className="text-sm font-cairo font-extrabold">ج.م</span>
                  </div>
                  <div className="flex flex-wrap justify-center gap-3 text-[11px] font-bold text-slate-700 pt-1">
                    <span>
                      إجمالي الفاتورة:{" "}
                      <strong className="font-mono text-slate-900">
                        {deliveryBlockedInvoice.totalAmount.toFixed(2)} ج.م
                      </strong>
                    </span>
                    <span>•</span>
                    <span>
                      المدفوع حتى الآن:{" "}
                      <strong className="font-mono text-emerald-700">
                        {blockedSummary.paidTotal.toFixed(2)} ج.م
                      </strong>
                    </span>
                  </div>
                  {deliveryBlockedInvoice.deferredNotes && (
                    <div className="text-xs font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 mt-2">
                      ملاحظة الآجل: {deliveryBlockedInvoice.deferredNotes}
                    </div>
                  )}
                </div>

                <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex items-start gap-2.5 text-xs font-bold text-amber-950 leading-relaxed">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    لا يسمح النظام بتحويل حالة الفاتورة إلى <strong>(تم التسليم للعميل)</strong> ما دام متبقياً مبلغ آجل غير مسدد. يرجى تحصيل وتقفيل المبلغ الآجل بالكامل أولاً، ثم إتمام تسليم الأوراق مباشرة.
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const target = deliveryBlockedInvoice;
                      setDeliveryBlockedInvoice(null);
                      openDeferredModal(target, "collect");
                    }}
                    className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-black flex items-center justify-center gap-2 shadow-md cursor-pointer transition-colors"
                  >
                    <Banknote className="w-5 h-5" />
                    <span>تحصيل وتقفيل المبلغ الآجل الآن</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => playDeferredDeliveryBlockedSound(true)}
                    className="px-3.5 py-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    title="إعادة تشغيل صوت التنبيه"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>الصوت</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliveryBlockedInvoice(null)}
                    className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Thermal receipt overlay */}
      {printInvoice && (
        <ThermalReceipt 
          invoice={printInvoice}
          settings={settings}
          services={services}
          activeEmployee={activeEmployee}
          onInvoiceUpdated={(updated) => {
            onInvoiceUpdated(updated);
            setPrintInvoice(updated);
          }}
          onClose={() => setPrintInvoice(null)}
          onSendWhatsApp={() => handleSendWhatsAppWelcome(printInvoice)}
          sendingWhatsApp={sendingWhatsAppKey === `inv-${printInvoice.invoiceId}`}
        />
      )}

    </div>
  );
}
