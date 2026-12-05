import React, { useState } from "react";
import { Invoice, InvoiceStatus, AppSettings, Service } from "../types";
import { updateInvoiceOnServer } from "../lib/api";
import { getArabicDayName } from "../lib/businessDays";
import {
  generateWhatsAppReminderMessage,
  buildInvoiceTemplateVariables,
  dispatchWhatsAppViaMojeebSmart,
  isPassportServiceName,
  resolveServiceDisplayName,
  getLocalDateString,
  PASSPORT_REMINDER_ADVANCE_DAYS,
} from "../lib/whatsapp";
import { Bell, Send, CheckCircle, Clock, Calendar, Search, AlertTriangle, RefreshCw, X } from "lucide-react";

interface NotificationsPanelProps {
  invoices: Invoice[];
  services?: Service[];
  settings: AppSettings;
  onInvoiceUpdated: (updated: Invoice) => void;
}

type ReminderTimeFilter = "due_two_days" | "in_two_days" | "tomorrow" | "today" | "all";

interface PassportReminderRecord {
  invoice: Invoice;
  customerName: string;
  phone: string;
  servicesDue: string[];
  deliveryDate: string;
  isSent: boolean;
}

export default function NotificationsPanel({ invoices, services = [], settings, onInvoiceUpdated }: NotificationsPanelProps) {
  // Default filter: reminders due starting 2 days before delivery (for # passport services only)
  const [timeFilter, setTimeFilter] = useState<ReminderTimeFilter>("due_two_days");
  const [searchQuery, setSearchQuery] = useState("");
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [whatsappNotice, setWhatsappNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const todayStr = getLocalDateString(0);
  const tomorrowStr = getLocalDateString(1);
  const twoDaysAheadStr = getLocalDateString(PASSPORT_REMINDER_ADVANCE_DAYS);

  // Extract active passport-only (#) notification records for a given time filter
  const buildPassportReminderRecords = (filter: ReminderTimeFilter, applySearch: boolean): PassportReminderRecord[] => {
    const list: PassportReminderRecord[] = [];
    const normalizedQuery = searchQuery.trim().toLowerCase();

    invoices.forEach((inv) => {
      // Delivered invoices no longer need pre-delivery reminders
      if (inv.status === InvoiceStatus.DELIVERED) return;

      inv.customers.forEach((cust) => {
        const servicesDueList: string[] = [];
        let earliestDeliveryDate = "";

        cust.services.forEach((s) => {
          if (!s.deliveryDate) return;

          // Strictly restrict reminders to passport services starting with #
          const serviceName = resolveServiceDisplayName(s.serviceId, services);
          if (!isPassportServiceName(serviceName)) return;

          let matchesFilter = false;
          if (filter === "due_two_days") {
            // Appears starting 2 days before delivery (2 days ahead, tomorrow, today, or overdue)
            matchesFilter = s.deliveryDate <= twoDaysAheadStr;
          } else if (filter === "in_two_days") {
            matchesFilter = s.deliveryDate === twoDaysAheadStr;
          } else if (filter === "tomorrow") {
            matchesFilter = s.deliveryDate === tomorrowStr;
          } else if (filter === "today") {
            matchesFilter = s.deliveryDate === todayStr;
          } else {
            // "all" - all active non-delivered # passport appointments
            matchesFilter = true;
          }

          if (matchesFilter) {
            servicesDueList.push(serviceName);
            if (!earliestDeliveryDate || s.deliveryDate < earliestDeliveryDate) {
              earliestDeliveryDate = s.deliveryDate;
            }
          }
        });

        if (servicesDueList.length > 0) {
          if (
            applySearch &&
            normalizedQuery &&
            !cust.arabicName.toLowerCase().includes(normalizedQuery) &&
            !inv.invoiceId.toString().includes(normalizedQuery) &&
            !(cust.phone || "").includes(normalizedQuery)
          ) {
            return;
          }

          list.push({
            invoice: inv,
            customerName: cust.arabicName,
            phone: cust.phone,
            servicesDue: servicesDueList,
            deliveryDate: earliestDeliveryDate,
            isSent: !!inv.notificationSent
          });
        }
      });
    });

    // Sort by delivery date ascending (most urgent first)
    return list.sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
  };

  // Summary counts computed across all active # passport appointments
  const allPassportRecords = buildPassportReminderRecords("all", false);
  const duePassportRecords = buildPassportReminderRecords("due_two_days", false);
  const unsentDueCount = duePassportRecords.filter((n) => !n.isSent).length;
  const inTwoDaysCount = allPassportRecords.filter((n) => n.deliveryDate === twoDaysAheadStr).length;
  const todayOrTomorrowCount = allPassportRecords.filter(
    (n) => n.deliveryDate === todayStr || n.deliveryDate === tomorrowStr
  ).length;

  // Filtered list displayed in the table
  const notifications = buildPassportReminderRecords(timeFilter, true);

  // Handle WhatsApp Reminder click via Mojeeb API
  const handleSendReminder = async (record: PassportReminderRecord, rowKey: string) => {
    if (sendingKey) return;

    const rawPhone = (record.phone || "").trim();
    if (!rawPhone) {
      setWhatsappNotice({
        type: "error",
        text: `رقم هاتف العميل (${record.customerName}) غير متوفر لإرسال رسالة التذكير.`
      });
      return;
    }

    const cleanServicesDue = record.servicesDue.map((s) => s.replace(/^#+\s*/, "").trim() || s);
    const reminderText = generateWhatsAppReminderMessage({
      invoice: record.invoice,
      customerName: record.customerName,
      servicesDue: record.servicesDue,
      deliveryDate: record.deliveryDate,
      services,
      settings,
    });

    const vars = buildInvoiceTemplateVariables(record.invoice, services, settings, {
      customerName: record.customerName,
      servicesSummary: cleanServicesDue.join(" + "),
      dueServicesSummary: cleanServicesDue.join(" + "),
      deliveryDate: record.deliveryDate,
      fullMessage: reminderText,
    });

    setSendingKey(rowKey);
    setWhatsappNotice(null);
    try {
      const result = await dispatchWhatsAppViaMojeebSmart({
        scenario: "reminder",
        settings,
        to: rawPhone,
        freeTextBody: reminderText,
        variables: vars,
        idempotencyKey: `reminder-${record.invoice.invoiceId}-${record.deliveryDate}-${Math.floor(Date.now() / 10000)}`
      });

      if (!result.success) {
        setWhatsappNotice({
          type: "error",
          text: result.error || "تعذر إرسال رسالة التذكير عبر واجهة مجيب (Mojeeb API)."
        });
        return;
      }

      const msgIdText = result.data?.id ? ` (مرجع: ${result.data.id})` : "";
      const modeLabel = result.dispatchMode === "template"
        ? `قالب معتمد "${result.templateName}"`
        : "رسالة نصية حرة";
      setWhatsappNotice({
        type: "success",
        text: `تم إدراج رسالة التذكير للعميل "${record.customerName}" (${modeLabel}) في طابور الإرسال عبر مجيب API بنجاح${msgIdText}.`
      });

      // Update notification state to "Sent" on backend only after Mojeeb accepted the message
      try {
        const updatedInvoice = {
          ...record.invoice,
          notificationSent: true
        };
        const updated = await updateInvoiceOnServer(record.invoice.invoiceId, updatedInvoice);
        onInvoiceUpdated(updated);
      } catch (err) {
        console.error("Failed to update notification sent state:", err);
      }
    } finally {
      setSendingKey(null);
    }
  };

  return (
    <div className="space-y-6 font-cairo">
      
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900">شاشة التذكير وإشعارات مواعيد الجوازات (#)</h2>
          <p className="text-sm text-slate-500 mt-1">
            تختص بخدمات الجوازات فقط التي تبدأ بعلامة (#) — يظهر الإشعار تلقائياً قبل موعد التسليم بيومين لاستعداد العميل
          </p>
        </div>
      </div>

      {/* Mojeeb WhatsApp Dispatch Status Banner */}
      {whatsappNotice && (
        <div
          className={`rounded-xl p-4 border flex items-start justify-between gap-3 shadow-xs ${
            whatsappNotice.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-rose-50 border-rose-200 text-rose-900"
          }`}
        >
          <div className="flex items-start gap-2.5 text-xs font-bold leading-relaxed">
            {whatsappNotice.type === "success" ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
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

      {/* Notifications Indicator Badge Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        
        {/* Unsent Due Counter Card */}
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 flex items-center justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs text-rose-800 font-bold">تذكيرات مستحقة لم تُرسل</span>
            <div className="text-3xl font-black font-mono text-rose-700">{unsentDueCount}</div>
          </div>
          <div className="p-3 bg-rose-500 rounded-xl text-white animate-pulse">
            <Bell className="w-6 h-6" />
          </div>
        </div>

        {/* 2 Days Before Delivery Card */}
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex items-center justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs text-emerald-800 font-bold">قبل الموعد بيومين (للاستعداد)</span>
            <div className="text-3xl font-black font-mono text-emerald-700">{inTwoDaysCount}</div>
          </div>
          <div className="p-3 bg-emerald-500 rounded-xl text-white">
            <CheckCircle className="w-6 h-6" />
          </div>
        </div>

        {/* Today & Tomorrow Card */}
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-5 flex items-center justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs text-blue-800 font-bold">يستحق الاستلام اليوم أو غداً</span>
            <div className="text-3xl font-black font-mono text-blue-700">{todayOrTomorrowCount}</div>
          </div>
          <div className="p-3 bg-blue-500 rounded-xl text-white">
            <Clock className="w-6 h-6" />
          </div>
        </div>

        {/* Total Active Passport Appointments Card */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 flex items-center justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs text-slate-600 font-bold">إجمالي مواعيد الجوازات (#)</span>
            <div className="text-3xl font-black font-mono text-slate-800">{allPassportRecords.length}</div>
          </div>
          <div className="p-3 bg-slate-800 rounded-xl text-white">
            <Calendar className="w-6 h-6" />
          </div>
        </div>

      </div>

      {/* Filter Options */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        
        {/* Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="البحث باسم العميل أو رقم الفاتورة للسرعة..."
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pr-10 pl-4 py-2 text-xs focus:outline-hidden"
          />
        </div>

        {/* Time Filter Buttons */}
        <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold no-print">
          <button
            type="button"
            onClick={() => setTimeFilter("due_two_days")}
            className={`px-3.5 py-2 rounded-lg transition-colors cursor-pointer ${timeFilter === "due_two_days" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
          >
            المستحق للتذكير (قبل بيومين)
          </button>
          <button
            type="button"
            onClick={() => setTimeFilter("in_two_days")}
            className={`px-3.5 py-2 rounded-lg transition-colors cursor-pointer ${timeFilter === "in_two_days" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
          >
            بعد يومين ({twoDaysAheadStr})
          </button>
          <button
            type="button"
            onClick={() => setTimeFilter("tomorrow")}
            className={`px-3.5 py-2 rounded-lg transition-colors cursor-pointer ${timeFilter === "tomorrow" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
          >
            مواعيد الغد
          </button>
          <button
            type="button"
            onClick={() => setTimeFilter("today")}
            className={`px-3.5 py-2 rounded-lg transition-colors cursor-pointer ${timeFilter === "today" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
          >
            مواعيد اليوم
          </button>
          <button
            type="button"
            onClick={() => setTimeFilter("all")}
            className={`px-3.5 py-2 rounded-lg transition-colors cursor-pointer ${timeFilter === "all" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"}`}
          >
            كل مواعيد الجوازات (#)
          </button>
        </div>

      </div>

      {/* Notification List Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        {notifications.length === 0 ? (
          <div className="text-center py-12 space-y-2 px-4">
            <Clock className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs text-slate-500 font-bold">
              لا توجد إشعارات جوازات (#) مستحقة في هذا النطاق الزمني حالياً.
            </p>
            <p className="text-[11px] text-slate-400">
              تظهر هنا خدمات الجوازات التي تبدأ بعلامة (#) فقط وذلك قبل موعد تسليمها بيومين.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {notifications.map((record, idx) => {
              const isOverdue = record.deliveryDate < todayStr;
              const isToday = record.deliveryDate === todayStr;
              const isTomorrow = record.deliveryDate === tomorrowStr;
              const isTwoDaysBefore = record.deliveryDate === twoDaysAheadStr;
              const rowKey = `${record.invoice.invoiceId}-${idx}`;
              const isSendingRow = sendingKey === rowKey;
              
              return (
                <div key={idx} className="p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 hover:bg-slate-50/50 transition-colors">
                  
                  {/* Info details */}
                  <div className="space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-xs text-slate-900">فاتورة #{record.invoice.invoiceId}</span>
                      <span className="text-slate-300">|</span>
                      <span className="font-bold text-sm text-slate-800">{record.customerName}</span>
                      {isOverdue && !record.isSent && (
                        <span className="bg-rose-50 border border-rose-200 text-rose-700 text-[10px] px-2 py-0.5 rounded-sm font-bold flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 text-rose-500" />
                          متأخر
                        </span>
                      )}
                      {isToday && (
                        <span className="bg-blue-50 border border-blue-200 text-blue-700 text-[10px] px-2 py-0.5 rounded-sm font-bold">
                          موعد اليوم
                        </span>
                      )}
                      {isTomorrow && (
                        <span className="bg-amber-50 border border-amber-200 text-amber-800 text-[10px] px-2 py-0.5 rounded-sm font-bold">
                          موعد الغد
                        </span>
                      )}
                      {isTwoDaysBefore && (
                        <span className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] px-2 py-0.5 rounded-sm font-bold">
                          قبل الموعد بيومين (للاستعداد)
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
                      <span>الهاتف: {record.phone || "غير مسجل"}</span>
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-700 font-cairo">الخدمة: <strong>{record.servicesDue.join(" ، ")}</strong></span>
                      <span className="text-slate-300">•</span>
                      <span className={`font-bold flex items-center gap-1 ${isOverdue ? "text-rose-600" : isTwoDaysBefore ? "text-emerald-700" : "text-amber-700"}`}>
                        <Calendar className="w-3.5 h-3.5" />
                        موعد التسليم: {getArabicDayName(record.deliveryDate) ? `${getArabicDayName(record.deliveryDate)} ` : ""}{record.deliveryDate}
                      </span>
                    </div>
                  </div>

                  {/* Actions / Sent Status */}
                  <div className="flex items-center gap-3 w-full sm:w-auto justify-end border-t border-slate-50 sm:border-0 pt-3 sm:pt-0">
                    <div className="text-xs flex items-center gap-1.5 font-bold">
                      {record.isSent ? (
                        <span className="text-emerald-600 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100 flex items-center gap-1">
                          <CheckCircle className="w-3.5 h-3.5" />
                          تم الإرسال مسبقاً
                        </span>
                      ) : (
                        <span className="text-slate-500 bg-slate-50 px-2.5 py-1 rounded-full border border-slate-200">
                          بانتظار التنبيه
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(sendingKey)}
                      onClick={() => handleSendReminder(record, rowKey)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold font-cairo flex items-center justify-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                      title="إرسال تذكير واتساب مباشرة عبر Mojeeb API"
                    >
                      {isSendingRow ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          جاري الإرسال...
                        </>
                      ) : (
                        <>
                          <Send className="w-3.5 h-3.5" />
                          إرسال تذكير واتساب (API)
                        </>
                      )}
                    </button>
                  </div>

                </div>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
