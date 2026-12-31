import React, { useState, useEffect, useMemo } from "react";
import { Invoice, Service, AppSettings, Employee, CollectionClosing, DictionaryItem, GovernmentFine, PotentialCustomer } from "./types";
import { fetchDB, saveDB, updateEmployeesOnServer } from "./lib/api";
import { countDueUnsentPassportReminders, invoiceHasPassportService } from "./lib/whatsapp";
import { playCameraReminderSound } from "./lib/audio";
import { countUnpaidDeferredInvoices } from "./lib/deferred";
import EmployeeLogin from "./components/EmployeeLogin";
import InvoiceCreator from "./components/InvoiceCreator";
import InvoiceQuery from "./components/InvoiceQuery";
import AmanReport from "./components/AmanReport";
import NotificationsPanel from "./components/NotificationsPanel";
import CollectionPanel from "./components/CollectionPanel";
import ServicesConfig from "./components/ServicesConfig";
import SettingsConfig from "./components/SettingsConfig";
import PotentialCustomersPanel from "./components/PotentialCustomersPanel";
import CustomerPhotoStudio from "./components/CustomerPhotoStudio";
import PassportDataSheetPrint, { countPendingPassportRecords } from "./components/PassportDataSheetPrint";
import FirstContactWhatsAppModal, { FirstContactPreset } from "./components/FirstContactWhatsAppModal";
import { 
  PlusCircle, 
  Search, 
  ShieldAlert, 
  Bell, 
  LineChart, 
  FolderLock, 
  Settings, 
  User, 
  LogOut, 
  RefreshCw, 
  Activity, 
  Flame,
  HelpCircle,
  Users,
  MessageCircle,
  Camera,
  FileText,
  CheckCircle2,
  Volume2,
  Clock
} from "lucide-react";

const CAMERA_REMINDER_STORAGE_KEY = "mazaya_camera_photo_reminder_v1";
const CAMERA_REMINDER_DELAY_MS = 2 * 60 * 1000; // 2 minutes

interface CameraPhotoReminderState {
  invoiceId: number;
  customerNames: string;
  createdAt: number;
  dueAt: number;
  triggered: boolean;
}

export default function App() {
  const [activeEmployee, setActiveEmployee] = useState<Employee | null>(null);
  
  // App DB data states
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [closings, setClosings] = useState<CollectionClosing[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const duePassportRemindersCount = useMemo(
    () => countDueUnsentPassportReminders(invoices, services),
    [invoices, services]
  );
  const pendingPassportTranslationsCount = useMemo(
    () => countPendingPassportRecords(invoices, services),
    [invoices, services]
  );
  const unpaidDeferredCount = useMemo(
    () => countUnpaidDeferredInvoices(invoices),
    [invoices]
  );
  const [dictionary, setDictionary] = useState<DictionaryItem[]>([]);
  const [governmentFines, setGovernmentFines] = useState<GovernmentFine[]>([]);
  const [potentialCustomers, setPotentialCustomers] = useState<PotentialCustomer[]>([]);
  const [customersToCreate, setCustomersToCreate] = useState<PotentialCustomer[] | null>(null);
  const [isFirstContactOpen, setIsFirstContactOpen] = useState(false);
  const [firstContactPreset, setFirstContactPreset] = useState<FirstContactPreset | null>(null);
  
  const [activeTab, setActiveTab] = useState<"create" | "query" | "aman" | "passport_sheets" | "reminders" | "collection" | "services" | "settings" | "prospects" | "photos">("create");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // 5-minute post-passport-invoice camera photo reminder (visual + audio)
  const [cameraReminder, setCameraReminder] = useState<CameraPhotoReminderState | null>(() => {
    try {
      const raw = localStorage.getItem(CAMERA_REMINDER_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed.invoiceId === "number" ? parsed : null;
    } catch {
      return null;
    }
  });

  const persistCameraReminder = (next: CameraPhotoReminderState | null) => {
    setCameraReminder(next);
    try {
      if (next) {
        localStorage.setItem(CAMERA_REMINDER_STORAGE_KEY, JSON.stringify(next));
      } else {
        localStorage.removeItem(CAMERA_REMINDER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  };

  // Trigger camera photo reminder after 2 minutes from passport invoice completion
  useEffect(() => {
    if (!cameraReminder || cameraReminder.triggered) return;
    const remainingMs = Math.max(0, cameraReminder.dueAt - Date.now());
    const timer = window.setTimeout(() => {
      setCameraReminder((prev) => {
        if (!prev || prev.invoiceId !== cameraReminder.invoiceId) return prev;
        const next: CameraPhotoReminderState = { ...prev, triggered: true };
        try {
          localStorage.setItem(CAMERA_REMINDER_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    }, remainingMs);

    return () => window.clearTimeout(timer);
  }, [cameraReminder?.invoiceId, cameraReminder?.dueAt, cameraReminder?.triggered]);

  // Continuous audible ring while the camera reminder modal is active until the employee clicks "تم" or "مؤجل"
  useEffect(() => {
    if (!cameraReminder?.triggered) return;
    playCameraReminderSound(true);
    const ringInterval = window.setInterval(() => {
      playCameraReminderSound(true);
    }, 2200);
    return () => window.clearInterval(ringInterval);
  }, [cameraReminder?.triggered, cameraReminder?.invoiceId]);

  const openFirstContactModal = (preset?: FirstContactPreset) => {
    setFirstContactPreset(preset || null);
    setIsFirstContactOpen(true);
  };

  // Load the full database on login / mount (with automatic retry in fetchDB)
  const syncDatabase = async (signal?: AbortSignal) => {
    const validSignal = signal instanceof AbortSignal ? signal : undefined;
    setSyncing(true);
    setSyncError(null);
    try {
      const data = await fetchDB({ signal: validSignal });
      if (validSignal?.aborted) return;
      const rawInvoices: Invoice[] = data.invoices || [];
      const sortedInvoices = [...rawInvoices].sort((a, b) => Number(b.invoiceId) - Number(a.invoiceId));
      setInvoices(sortedInvoices);
      setServices(data.services || []);
      setSettings(data.settings || null);
      setClosings(data.collectionClosings || []);
      setEmployees(data.employees || []);
      setDictionary(data.dictionary || []);
      setGovernmentFines(data.governmentFines || []);
      setPotentialCustomers(data.potentialCustomers || []);
    } catch (err: any) {
      if (err?.name === "AbortError" || validSignal?.aborted) {
        return;
      }
      setSyncError("تعذر الاتصال بالخادم لمزامنة البيانات حالياً. يرجى الضغط على إعادة المحاولة.");
    } finally {
      if (!validSignal?.aborted) {
        setSyncing(false);
        setLoading(false);
      }
    }
  };

  const isLoggedIn = Boolean(activeEmployee);
  useEffect(() => {
    const controller = new AbortController();
    void syncDatabase(controller.signal);
    return () => controller.abort();
  }, [isLoggedIn]);

  // Handle successful logins
  const handleLoginSuccess = (employee: Employee) => {
    setActiveEmployee(employee);
  };

  const handleLogout = () => {
    setActiveEmployee(null);
    setActiveTab("create");
  };

  const handleAddEmployee = async (newEmp: Employee) => {
    const updatedEmployees = [...employees, newEmp];
    const res = await updateEmployeesOnServer(updatedEmployees);
    const savedList = res.employees || updatedEmployees;
    setEmployees(savedList);
    return res;
  };

  const handleUpdateEmployees = async (updatedEmployees: Employee[], previousUsername?: string) => {
    const res = await updateEmployeesOnServer(updatedEmployees);
    const savedList = res.employees || updatedEmployees;
    setEmployees(savedList);
    if (activeEmployee) {
      const currentLower = activeEmployee.username.toLowerCase();
      let targetUsername = currentLower;
      if (previousUsername && previousUsername.toLowerCase() === currentLower) {
        const oldIdx = employees.findIndex((e) => e.username.toLowerCase() === previousUsername.toLowerCase());
        if (oldIdx >= 0 && updatedEmployees[oldIdx]) {
          targetUsername = updatedEmployees[oldIdx].username.toLowerCase();
        }
      }
      const fresh = savedList.find((e) => e.username.toLowerCase() === targetUsername);
      if (fresh) {
        setActiveEmployee(fresh);
      }
    }
    return res;
  };

  // State handlers for downstream modifications: ensure latest operations appear first
  const handleInvoiceCreated = (newInv: Invoice & { potentialCustomers?: PotentialCustomer[] }) => {
    setInvoices((prev) => [newInv, ...prev.filter(inv => inv.invoiceId !== newInv.invoiceId)]);

    // Automatically remove used potential customers from state
    if (newInv.potentialCustomers) {
      setPotentialCustomers(newInv.potentialCustomers);
    } else {
      const customerNids = new Set(
        (newInv.customers || [])
          .map(c => (c.nationalId || "").trim())
          .filter(Boolean)
      );
      const customerNames = new Set(
        (newInv.customers || [])
          .map(c => (c.arabicName || "").trim())
          .filter(Boolean)
      );

      setPotentialCustomers((prev) => 
        prev.filter((p) => {
          const pNid = (p.nationalId || "").trim();
          const pName = (p.arabicName || "").trim();
          const matchesNid = pNid && customerNids.has(pNid);
          const matchesName = pName && customerNames.has(pName);
          return !(matchesNid || matchesName);
        })
      );
    }

    setCustomersToCreate(null);

    // Schedule 5-minute visual + audible camera reminder after completing a passport invoice
    if (invoiceHasPassportService(newInv, services)) {
      const namesList =
        (newInv.customers || [])
          .map((c) => (c.arabicName || "").trim())
          .filter(Boolean)
          .join(" ، ") || "عميل الجوازات";
      const now = Date.now();
      persistCameraReminder({
        invoiceId: newInv.invoiceId,
        customerNames: namesList,
        createdAt: now,
        dueAt: now + CAMERA_REMINDER_DELAY_MS,
        triggered: false,
      });
    }
  };

  const handleInvoiceUpdated = (updatedInv: Invoice) => {
    setInvoices((prev) => prev.map((inv) => inv.invoiceId === updatedInv.invoiceId ? updatedInv : inv));
  };

  const handleInvoiceDeleted = (deletedId: number) => {
    setInvoices((prev) => prev.filter((inv) => inv.invoiceId !== deletedId));
  };

  const handleServiceCreated = (newSrv: Service) => {
    setServices((prev) => [...prev, newSrv]);
  };

  const handleServiceUpdated = (updatedSrv: Service) => {
    setServices((prev) => prev.map((srv) => srv.id === updatedSrv.id ? updatedSrv : srv));
  };

  const handleServiceDeleted = (id: string) => {
    setServices((prev) => prev.filter((srv) => srv.id !== id));
  };

  const handleServicesReordered = (newServices: Service[]) => {
    setServices(newServices);
  };

  const handleSettingsUpdated = (newSettings: AppSettings) => {
    setSettings(newSettings);
  };

  const handleClosingCreated = (newClosing: CollectionClosing) => {
    setClosings((prev) => [...prev, newClosing]);
  };

  // Safe reset trigger upon finishing collection drawer closing
  const handleDBResetAfterClosing = () => {
    syncDatabase();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-white space-y-4 font-cairo">
        <RefreshCw className="w-8 h-8 text-blue-500 animate-spin" />
        <div className="text-sm font-bold tracking-wide">جاري الاتصال والتحقق من قاعدة بيانات مزايا...</div>
      </div>
    );
  }

  // Not authenticated? Show the Egyptian Login Gate
  if (!activeEmployee) {
    return (
      <EmployeeLogin 
        employees={employees}
        activeEmployee={activeEmployee}
        onLogin={handleLoginSuccess}
        onAddEmployee={handleAddEmployee}
        onUpdateEmployees={handleUpdateEmployees}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col text-slate-900 font-sans selection:bg-slate-950 selection:text-amber-400">
      
      {/* Upper Navigation Navbar Banner */}
      <header className="bg-slate-950 text-white shadow-lg border-b border-slate-900 no-print">
        <div className={`${activeTab === "create" ? "w-full px-3 sm:px-4" : "max-w-[1720px] 2xl:max-w-[1850px] w-full mx-auto px-3 sm:px-4 lg:px-6"} h-14 flex items-center justify-between`}>
          
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 bg-amber-500 text-slate-950 rounded-xl flex items-center justify-center font-black text-base shadow-md font-cairo">م</div>
            <div className="text-right">
              <h1 className="font-extrabold text-sm tracking-tight font-cairo leading-none">{settings?.headerText || "مكتب مزايا للجوازات"}</h1>
              <p className="text-[10px] text-slate-400 font-cairo mt-0.5">نظام فوترة العائلات والأسر المتكامل</p>
            </div>
          </div>

          {/* Sync indicator */}
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400 font-cairo bg-slate-900 border border-slate-800 px-3 py-1 rounded-full">
            <span className={`w-2 h-2 rounded-full ${syncing ? "bg-amber-500 animate-pulse" : "bg-emerald-500"}`} />
            <span>قاعدة البيانات: متصلة ونشطة</span>
            <button onClick={() => void syncDatabase()} disabled={syncing} className="p-0.5 hover:text-white cursor-pointer" title="تحديث يدوي">
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* Logged Employee Actions */}
          <div className="flex items-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              onClick={() => openFirstContactModal()}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-extrabold font-cairo flex items-center gap-1.5 shadow-md hover:shadow-emerald-500/20 transition-all cursor-pointer whitespace-nowrap"
              title="بدء محادثة واتساب مع عميل لأول مرة باستخدام قالب المراسلة الأولى"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>مراسلة عميل لأول مرة</span>
            </button>

            <div className="text-right">
              <div className="text-xs font-bold font-cairo text-slate-300 flex items-center gap-1">
                <User className="w-3.5 h-3.5 text-amber-500" />
                <span>الوردية: {activeEmployee.name}</span>
              </div>
              <div className="text-[9px] text-slate-500 font-cairo">{activeEmployee.role === "admin" ? "مدير النظام" : "موظف الاستقبال"}</div>
            </div>

            <button 
              onClick={handleLogout}
              className="p-1.5 bg-slate-900 border border-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors flex items-center gap-1 text-xs font-bold font-cairo"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden md:inline">الخروج</span>
            </button>
          </div>

        </div>
      </header>

      {/* Primary Workspace Layout (Full-screen width with compact top nav on Create tab; Sidebar on other tabs) */}
      <div
        className={
          activeTab === "create"
            ? "w-full flex-1 flex flex-col p-1.5 sm:p-2.5 gap-2"
            : "max-w-[1760px] 2xl:max-w-[1900px] w-full mx-auto flex-1 flex flex-col md:flex-row p-2.5 sm:p-3 lg:p-4 gap-3.5 lg:gap-4"
        }
      >
        
        {/* Navigation Panels (Horizontal compact bar during Invoice Creation for full 19" width; vertical sidebar otherwise) */}
        <aside
          className={
            activeTab === "create"
              ? "w-full bg-white border border-slate-200/80 rounded-2xl px-2 py-1.5 shadow-2xs flex flex-wrap items-center gap-1.5 no-print font-cairo"
              : "w-full md:w-52 lg:w-56 shrink-0 flex flex-col gap-2 no-print font-cairo"
          }
        >
          
          <button
            onClick={() => setActiveTab("create")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "create" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <PlusCircle className="w-4 h-4" />
              إنشاء فاتورة جديدة
            </span>
            <span className="bg-slate-800 text-slate-300 text-[9px] px-1.5 py-0.5 rounded-sm font-mono">F1</span>
          </button>

          <button
            onClick={() => setActiveTab("prospects")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "prospects" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Users className="w-4 h-4 text-indigo-500" />
              العملاء المحتملين (OCR)
            </span>
            {potentialCustomers.length > 0 && (
              <span className="bg-indigo-600 text-white text-[9px] px-1.5 py-0.5 rounded-full font-mono font-bold">
                {potentialCustomers.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("photos")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "photos" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-sky-500" />
              صور العملاء (4×6)
            </span>
          </button>

          <button
            onClick={() => setActiveTab("query")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "query" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Search className="w-4 h-4" />
              الاستعلام والمحفوظات
            </span>
            {unpaidDeferredCount > 0 && (
              <span
                className="bg-rose-600 text-white text-[9px] px-1.5 py-0.5 rounded-full font-mono font-black"
                title={`يوجد ${unpaidDeferredCount} فاتورة عليها مبلغ آجل متبقي`}
              >
                {unpaidDeferredCount} آجل
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("aman")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "aman" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              كشف حركة مواطنين
            </span>
          </button>

          <button
            onClick={() => setActiveTab("passport_sheets")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "passport_sheets" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-amber-600" />
              بيانات الجوازات (A5)
            </span>
            {pendingPassportTranslationsCount > 0 && (
              <span
                className="bg-amber-500 text-slate-950 text-[9px] px-1.5 py-0.5 rounded-full font-mono font-black"
                title={`يوجد ${pendingPassportTranslationsCount} عميل جوازات بانتظار استكمال الرقم القومي أو الترجمة`}
              >
                {pendingPassportTranslationsCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("reminders")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "reminders" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Bell className="w-4 h-4" />
              التذكيرات والإشعارات (#)
            </span>
            {duePassportRemindersCount > 0 && (
              <span className="bg-rose-500 text-white text-[9px] px-1.5 py-0.5 rounded-full font-mono font-bold">
                {duePassportRemindersCount}
              </span>
            )}
          </button>

          {activeEmployee.permissions.canViewCollection && (
            <button
              onClick={() => setActiveTab("collection")}
              className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "collection" 
                  ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                  : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <LineChart className="w-4 h-4" />
                التحصيل واليومية
              </span>
            </button>
          )}

          <button
            onClick={() => setActiveTab("services")}
            className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === "services" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-1.5">
              <FolderLock className="w-4 h-4" />
              كتالوج الخدمات
            </span>
          </button>

          {activeEmployee.role === "admin" && (
            <button
              onClick={() => setActiveTab("settings")}
              className={`${activeTab === "create" ? "px-3 py-2 text-xs" : "w-full text-right px-4 py-3 text-xs"} rounded-xl flex items-center justify-between gap-2 font-bold transition-all whitespace-nowrap cursor-pointer ${
                activeTab === "settings" 
                  ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                  : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Settings className="w-4 h-4 text-amber-500" />
                إعدادات النظام
              </span>
              <span className="bg-amber-100 text-amber-900 text-[9px] px-1.5 py-0.5 rounded-sm font-bold font-cairo">المدير 🛡️</span>
            </button>
          )}

        </aside>

        {/* Primary Workspace View Area */}
        <main
          className={
            activeTab === "create"
              ? "min-w-0 w-full flex-1 bg-white border border-slate-200/60 shadow-xs rounded-2xl p-2.5 sm:p-3.5 min-h-[calc(100vh-130px)] overflow-hidden"
              : "min-w-0 flex-1 bg-white border border-slate-200/60 shadow-xs rounded-3xl p-3 sm:p-4 lg:p-4 min-h-[600px] overflow-hidden"
          }
        >
          {syncError && (
            <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-900 flex items-center justify-between gap-3">
              <span>{syncError}</span>
              <button
                type="button"
                onClick={() => void syncDatabase()}
                disabled={syncing}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer shrink-0 disabled:opacity-60"
              >
                {syncing ? "جاري المحاولة..." : "إعادة المحاولة"}
              </button>
            </div>
          )}
          {activeTab === "create" && (
            <InvoiceCreator 
              services={services} 
              settings={settings || { officeName: "مكتب مزايا للجوازات", phone: "", deliveryTerms: "" }} 
              activeEmployee={activeEmployee} 
              onInvoiceCreated={handleInvoiceCreated}
              onInvoiceUpdated={handleInvoiceUpdated}
              dictionary={dictionary}
              onDictionaryUpdated={(newDict) => setDictionary(newDict)}
              governmentFines={governmentFines}
              potentialCustomers={potentialCustomers}
              onPotentialCustomersUpdated={(updatedList) => setPotentialCustomers(updatedList)}
              initialCustomersToCreate={customersToCreate}
            />
          )}

          {activeTab === "query" && (
            <InvoiceQuery 
              invoices={invoices} 
              services={services}
              settings={settings || { officeName: "مكتب مزايا للجوازات", phone: "", deliveryTerms: "" }} 
              activeEmployee={activeEmployee}
              employees={employees}
              onInvoiceUpdated={handleInvoiceUpdated} 
              onInvoiceDeleted={handleInvoiceDeleted} 
              onInvoicesLoaded={(loadedInvoices) => setInvoices(loadedInvoices)}
              governmentFines={governmentFines}
              onOpenFirstContact={openFirstContactModal}
            />
          )}

          {activeTab === "aman" && (
            <AmanReport 
              invoices={invoices} 
              services={services} 
              activeEmployee={activeEmployee}
              settings={settings}
              onInvoiceUpdated={handleInvoiceUpdated}
              onInvoiceCreated={handleInvoiceCreated}
              governmentFines={governmentFines}
              onSettingsUpdated={handleSettingsUpdated}
            />
          )}

          {activeTab === "passport_sheets" && (
            <PassportDataSheetPrint
              invoices={invoices}
              services={services}
              settings={settings || undefined}
              dictionary={dictionary}
              governmentFines={governmentFines}
              activeEmployee={activeEmployee}
              onInvoiceUpdated={handleInvoiceUpdated}
              onDictionaryUpdated={(newDict) => setDictionary(newDict)}
            />
          )}

          {activeTab === "reminders" && (
            <NotificationsPanel 
              invoices={invoices} 
              services={services}
              settings={settings || { officeName: "مكتب مزايا للجوازات", phone: "", deliveryTerms: "" }} 
              onInvoiceUpdated={handleInvoiceUpdated} 
            />
          )}

          {activeTab === "collection" && (
            <CollectionPanel 
              invoices={invoices} 
              closings={closings} 
              activeEmployee={activeEmployee} 
              onClosingCreated={handleClosingCreated} 
              onDBResetAfterClosing={handleDBResetAfterClosing} 
            />
          )}

          {activeTab === "services" && (
            <ServicesConfig 
              services={services} 
              activeEmployee={activeEmployee} 
              onServiceCreated={handleServiceCreated} 
              onServiceUpdated={handleServiceUpdated} 
              onServiceDeleted={handleServiceDeleted} 
              onServicesReordered={handleServicesReordered}
              governmentFines={governmentFines}
              onGovernmentFinesUpdated={(fines) => setGovernmentFines(fines)}
              googleSheetWebhookUrl={settings?.googleSheetWebhookUrl}
              onReloadDatabase={syncDatabase}
            />
          )}

          {activeTab === "settings" && (
            activeEmployee.role === "admin" ? (
              <SettingsConfig 
                settings={settings || { officeName: "مكتب مزايا للجوازات", phone: "", deliveryTerms: "" }} 
                activeEmployee={activeEmployee} 
                onSettingsUpdated={handleSettingsUpdated} 
                employees={employees}
                onEmployeesUpdated={handleUpdateEmployees}
                dictionary={dictionary}
                onDictionaryUpdated={(newDict) => setDictionary(newDict)}
                governmentFines={governmentFines}
                onGovernmentFinesUpdated={(fines) => setGovernmentFines(fines)}
                onReloadDatabase={syncDatabase}
                invoices={invoices}
                services={services}
              />
            ) : (
              <div className="py-20 text-center font-cairo">
                <div className="w-20 h-20 rounded-3xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto mb-5 shadow-xs">
                  <ShieldAlert className="w-10 h-10" />
                </div>
                <h3 className="text-xl font-black text-slate-900 font-cairo">صفحة إعدادات النظام مخصصة لحساب المدير فقط 🔒</h3>
                <p className="text-xs text-slate-500 mt-2 max-w-md mx-auto leading-relaxed">
                  عذراً يا <strong>{activeEmployee.name}</strong>، صفحة إعدادات النظام محمية ولا يمكن الوصول إليها إلا من خلال تسجيل الدخول بحساب المدير (Admin).
                </p>
                <div className="mt-6 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab("create")}
                    className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
                  >
                    العودة لإنشاء الفواتير
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
                  >
                    تسجيل الدخول بحساب المدير 🛡️
                  </button>
                </div>
              </div>
            )
          )}

          {activeTab === "prospects" && (
            <PotentialCustomersPanel 
              potentialCustomers={potentialCustomers}
              onCustomersUpdated={(updatedList) => setPotentialCustomers(updatedList)}
              onUseCustomerInInvoice={(custOrList) => {
                const list = Array.isArray(custOrList) ? [...custOrList] : [custOrList];
                setCustomersToCreate(list);
                setActiveTab("create");
              }}
              dictionary={dictionary}
              settings={settings || undefined}
              onSettingsUpdated={handleSettingsUpdated}
              onOpenFirstContact={openFirstContactModal}
            />
          )}

          {activeTab === "photos" && (
            <CustomerPhotoStudio
              invoices={invoices}
              potentialCustomers={potentialCustomers}
              settings={settings || undefined}
            />
          )}
        </main>

      </div>

      {/* First-Time Customer Contact Modal (Start Conversation via Mojeeb Template) */}
      <FirstContactWhatsAppModal
        isOpen={isFirstContactOpen}
        onClose={() => setIsFirstContactOpen(false)}
        settings={
          settings || {
            headerText: "مكتب مزايا للجوازات",
            footerText: "",
            welcomeMessage: "",
            readyMessage: "",
            deliveryMessage: "",
          }
        }
        activeEmployee={activeEmployee}
        preset={firstContactPreset}
        onSettingsUpdated={handleSettingsUpdated}
        onOpenSettings={
          activeEmployee.role === "admin"
            ? () => setActiveTab("settings")
            : undefined
        }
      />

      {/* 2-Minute Post-Passport-Invoice Camera Photo Reminder (Visual + Continuous Ring until Done or Postponed) */}
      {cameraReminder?.triggered && (
        <div
          dir="rtl"
          className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in font-cairo"
        >
          <div className="bg-white border-4 border-amber-500 rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="bg-gradient-to-l from-amber-500 via-orange-500 to-rose-500 text-white px-6 py-5 flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-white/20 border-2 border-white/50 flex items-center justify-center shrink-0 animate-bounce">
                <Camera className="w-8 h-8 text-white" />
              </div>
              <div>
                <div className="text-xs font-extrabold text-amber-100 uppercase tracking-wide flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 animate-pulse" />
                  <span>تنبيه تصوير عميل الجوازات (بعد دقيقتين) — رنين مستمر</span>
                </div>
                <h3 className="text-lg sm:text-xl font-black text-white mt-0.5">
                  هل تم تصوير آخر عميل بالكاميرا؟
                </h3>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-sm font-bold text-slate-700 leading-relaxed">
                مرّت دقيقتان على تنفيذ فاتورة الجوازات الأخيرة. يرجى التأكد فوراً من تصوير العميل بالكاميرا قبل انصرافه (يستمر الرنين حتى الضغط على «تم» أو «مؤجل»):
              </p>

              <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-amber-900">آخر فاتورة جوازات:</span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white font-mono text-xs font-black">
                    فاتورة #{cameraReminder.invoiceId}
                  </span>
                </div>
                <div className="text-base font-black text-slate-950">
                  {cameraReminder.customerNames}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => persistCameraReminder(null)}
                  className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-black flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors"
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>تم (تم التصوير بالكاميرا)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    persistCameraReminder({
                      ...cameraReminder,
                      dueAt: now + CAMERA_REMINDER_DELAY_MS,
                      triggered: false,
                    });
                  }}
                  className="py-3 px-4 bg-amber-100 hover:bg-amber-200 border border-amber-400 text-amber-950 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>مؤجل (تذكير بعد دقيقتين)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
