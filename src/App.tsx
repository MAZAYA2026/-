import React, { useState, useEffect, useMemo } from "react";
import { Invoice, Service, AppSettings, Employee, CollectionClosing, DictionaryItem, GovernmentFine, PotentialCustomer } from "./types";
import { fetchDB, saveDB, updateEmployeesOnServer } from "./lib/api";
import { countDueUnsentPassportReminders } from "./lib/whatsapp";
import EmployeeLogin from "./components/EmployeeLogin";
import InvoiceCreator from "./components/InvoiceCreator";
import InvoiceQuery from "./components/InvoiceQuery";
import AmanReport from "./components/AmanReport";
import NotificationsPanel from "./components/NotificationsPanel";
import CollectionPanel from "./components/CollectionPanel";
import ServicesConfig from "./components/ServicesConfig";
import SettingsConfig from "./components/SettingsConfig";
import PotentialCustomersPanel from "./components/PotentialCustomersPanel";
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
  MessageCircle
} from "lucide-react";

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
  const [dictionary, setDictionary] = useState<DictionaryItem[]>([]);
  const [governmentFines, setGovernmentFines] = useState<GovernmentFine[]>([]);
  const [potentialCustomers, setPotentialCustomers] = useState<PotentialCustomer[]>([]);
  const [customersToCreate, setCustomersToCreate] = useState<PotentialCustomer[] | null>(null);
  const [isFirstContactOpen, setIsFirstContactOpen] = useState(false);
  const [firstContactPreset, setFirstContactPreset] = useState<FirstContactPreset | null>(null);
  
  const [activeTab, setActiveTab] = useState<"create" | "query" | "aman" | "reminders" | "collection" | "services" | "settings" | "prospects">("create");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const openFirstContactModal = (preset?: FirstContactPreset) => {
    setFirstContactPreset(preset || null);
    setIsFirstContactOpen(true);
  };

  // Load the full database on login / mount
  const syncDatabase = async () => {
    setSyncing(true);
    try {
      const data = await fetchDB();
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
    } catch (err) {
      console.error("Error syncing database:", err);
    } finally {
      setSyncing(false);
      setLoading(false);
    }
  };

  const isLoggedIn = Boolean(activeEmployee);
  useEffect(() => {
    syncDatabase();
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
        <div className="max-w-[1720px] 2xl:max-w-[1850px] w-full mx-auto px-3 sm:px-4 lg:px-6 h-16 flex items-center justify-between">
          
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 bg-amber-500 text-slate-950 rounded-xl flex items-center justify-center font-black text-lg shadow-md font-cairo">م</div>
            <div className="text-right">
              <h1 className="font-extrabold text-sm tracking-tight font-cairo leading-none">{settings?.headerText || "مكتب مزايا للجوازات"}</h1>
              <p className="text-[10px] text-slate-400 font-cairo mt-1">نظام فوترة العائلات والأسر المتكامل</p>
            </div>
          </div>

          {/* Sync indicator */}
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-400 font-cairo bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-full">
            <span className={`w-2 h-2 rounded-full ${syncing ? "bg-amber-500 animate-pulse" : "bg-emerald-500"}`} />
            <span>قاعدة البيانات: متصلة ونشطة</span>
            <button onClick={syncDatabase} disabled={syncing} className="p-0.5 hover:text-white" title="تحديث يدوي">
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* Logged Employee Actions */}
          <div className="flex items-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              onClick={() => openFirstContactModal()}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-extrabold font-cairo flex items-center gap-1.5 shadow-md hover:shadow-emerald-500/20 transition-all cursor-pointer whitespace-nowrap"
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
              className="p-2 bg-slate-900 border border-slate-800 text-slate-400 hover:text-white rounded-lg transition-colors flex items-center gap-1 text-xs font-bold font-cairo"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden md:inline">الخروج</span>
            </button>
          </div>

        </div>
      </header>

      {/* Primary Workspace Layout (Sidebar on Desktop, Top buttons on Mobile) */}
      <div className="max-w-[1760px] 2xl:max-w-[1900px] w-full mx-auto flex-1 flex flex-col md:flex-row p-2.5 sm:p-3 lg:p-4 gap-3.5 lg:gap-4">
        
        {/* Sidebar Nav Panels */}
        <aside className="w-full md:w-52 lg:w-56 shrink-0 flex flex-col gap-2 no-print font-cairo">
          
          <button
            onClick={() => setActiveTab("create")}
            className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
              activeTab === "create" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-2">
              <PlusCircle className="w-4.5 h-4.5" />
              إنشاء فاتورة جديدة
            </span>
            <span className="bg-slate-800 text-slate-300 text-[9px] px-1.5 py-0.5 rounded-sm font-mono">F1</span>
          </button>

          <button
            onClick={() => setActiveTab("prospects")}
            className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
              activeTab === "prospects" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-2">
              <Users className="w-4.5 h-4.5 text-indigo-500" />
              العملاء المحتملين (OCR)
            </span>
            {potentialCustomers.length > 0 && (
              <span className="bg-indigo-600 text-white text-[9px] px-1.5 py-0.5 rounded-full font-mono font-bold">
                {potentialCustomers.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("query")}
            className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
              activeTab === "query" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-2">
              <Search className="w-4.5 h-4.5" />
              الاستعلام والمحفوظات
            </span>
          </button>

          <button
            onClick={() => setActiveTab("aman")}
            className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
              activeTab === "aman" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4.5 h-4.5" />
              كشف أمان للجوازات (#)
            </span>
          </button>

          <button
            onClick={() => setActiveTab("reminders")}
            className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
              activeTab === "reminders" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-2">
              <Bell className="w-4.5 h-4.5" />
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
              className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
                activeTab === "collection" 
                  ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                  : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
              }`}
            >
              <span className="flex items-center gap-2">
                <LineChart className="w-4.5 h-4.5" />
                التحصيل واليومية
              </span>
            </button>
          )}

          <button
            onClick={() => setActiveTab("services")}
            className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
              activeTab === "services" 
                ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
            }`}
          >
            <span className="flex items-center gap-2">
              <FolderLock className="w-4.5 h-4.5" />
              كتالوج الخدمات
            </span>
          </button>

          {activeEmployee.role === "admin" && (
            <button
              onClick={() => setActiveTab("settings")}
              className={`w-full text-right px-4 py-3 rounded-xl flex items-center justify-between text-xs font-bold transition-all ${
                activeTab === "settings" 
                  ? "bg-slate-950 text-white shadow-md shadow-slate-950/10" 
                  : "bg-white text-slate-600 hover:bg-slate-200 border border-slate-200/60"
              }`}
            >
              <span className="flex items-center gap-2">
                <Settings className="w-4.5 h-4.5 text-amber-500" />
                إعدادات النظام
              </span>
              <span className="bg-amber-100 text-amber-900 text-[9px] px-1.5 py-0.5 rounded-sm font-bold font-cairo">المدير 🛡️</span>
            </button>
          )}

        </aside>

        {/* Primary Workspace View Area */}
        <main className="min-w-0 flex-1 bg-white border border-slate-200/60 shadow-xs rounded-3xl p-3 sm:p-4 lg:p-4 min-h-[600px] overflow-hidden">
          {activeTab === "create" && (
            <InvoiceCreator 
              services={services} 
              settings={settings || { officeName: "مكتب مزايا للجوازات", phone: "", deliveryTerms: "" }} 
              activeEmployee={activeEmployee} 
              onInvoiceCreated={handleInvoiceCreated} 
              dictionary={dictionary}
              onDictionaryUpdated={(newDict) => setDictionary(newDict)}
              governmentFines={governmentFines}
              potentialCustomers={potentialCustomers}
              initialCustomersToCreate={customersToCreate}
            />
          )}

          {activeTab === "query" && (
            <InvoiceQuery 
              invoices={invoices} 
              services={services}
              settings={settings || { officeName: "مكتب مزايا للجوازات", phone: "", deliveryTerms: "" }} 
              activeEmployee={activeEmployee} 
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
              onOpenFirstContact={openFirstContactModal}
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
        onOpenSettings={
          activeEmployee.role === "admin"
            ? () => setActiveTab("settings")
            : undefined
        }
      />

    </div>
  );
}
