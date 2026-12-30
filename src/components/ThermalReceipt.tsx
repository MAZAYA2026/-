import React, { useRef, useState, useEffect } from "react";
import { Invoice, AppSettings, Service, Employee } from "../types";
import { updateInvoiceOnServer } from "../lib/api";
import { getInvoiceDeferredSummary } from "../lib/deferred";
import { calculateWorkingDaysDeliveryDate, getArabicDayName, recalculateCustomerServicesDeliveryDates, formatArabicInvoiceDateTime } from "../lib/businessDays";
import { Printer, X, Send, RefreshCw, Lock, CheckCircle2, AlertTriangle, SkipForward, MessageSquare, Wallet, Save } from "lucide-react";

interface ThermalReceiptProps {
  invoice: Invoice;
  settings: AppSettings;
  services: Service[];
  activeEmployee?: Employee;
  onInvoiceUpdated?: (updated: Invoice) => void;
  onClose: () => void;
  onSendWhatsApp?: () => Promise<boolean | void> | void;
  sendingWhatsApp?: boolean;
  requireWhatsAppBeforePrint?: boolean;
  onWhatsAppGateResolved?: (decision: "sent" | "skipped") => void;
  whatsappNotice?: { type: "success" | "error"; text: string } | null;
  whatsAppSent?: boolean;
}

export default function ThermalReceipt({
  invoice,
  settings,
  services,
  activeEmployee,
  onInvoiceUpdated,
  onClose,
  onSendWhatsApp,
  sendingWhatsApp = false,
  requireWhatsAppBeforePrint = false,
  onWhatsAppGateResolved,
  whatsappNotice = null,
  whatsAppSent = false,
}: ThermalReceiptProps) {
  const receiptRef = useRef<HTMLDivElement>(null);
  const [whatsAppGateStatus, setWhatsAppGateStatus] = useState<"pending" | "sent" | "skipped">(
    requireWhatsAppBeforePrint && onSendWhatsApp ? "pending" : "sent"
  );
  const [resolvedInModal, setResolvedInModal] = useState<"sent" | "skipped" | null>(null);
  const [hasSentWhatsAppInModal, setHasSentWhatsAppInModal] = useState(false);
  const [showWhatsAppConfirm, setShowWhatsAppConfirm] = useState(false);
  const [showQuickDeferred, setShowQuickDeferred] = useState(false);
  const [quickDeferredAmount, setQuickDeferredAmount] = useState<string>(
    invoice.deferredAmount ? String(invoice.deferredAmount) : ""
  );
  const [quickDeferredNotes, setQuickDeferredNotes] = useState<string>(invoice.deferredNotes || "");
  const [savingDeferred, setSavingDeferred] = useState(false);
  const [deferredFeedback, setDeferredFeedback] = useState<string | null>(null);

  const deferredSummary = getInvoiceDeferredSummary(invoice);

  useEffect(() => {
    setWhatsAppGateStatus(requireWhatsAppBeforePrint && onSendWhatsApp ? "pending" : "sent");
    setResolvedInModal(null);
    setHasSentWhatsAppInModal(false);
    setShowWhatsAppConfirm(false);
    setShowQuickDeferred(false);
    setQuickDeferredAmount(invoice.deferredAmount ? String(invoice.deferredAmount) : "");
    setQuickDeferredNotes(invoice.deferredNotes || "");
    setDeferredFeedback(null);
  }, [invoice.invoiceId]);

  const handleSaveQuickDeferred = async () => {
    if (!onInvoiceUpdated || savingDeferred) return;
    const raw = Math.max(0, Number(quickDeferredAmount) || 0);
    const clamped = Math.min(invoice.totalAmount, Number(raw.toFixed(2)));
    const existingPaid = deferredSummary.paidDeferred;
    const remaining = Math.max(0, Number((clamped - existingPaid).toFixed(2)));
    const nowClean = new Date().toString().replace(/\s*GMT[+-]\d+.*$/i, "").replace(/\s*\([^)]*\)$/i, "").trim();

    setSavingDeferred(true);
    setDeferredFeedback(null);
    try {
      const updated = await updateInvoiceOnServer(invoice.invoiceId, {
        ...invoice,
        deferredAmount: clamped,
        deferredPaidAmount: existingPaid,
        deferredRemaining: remaining,
        deferredNotes: quickDeferredNotes.trim(),
        deferredRecordedBy: invoice.deferredRecordedBy || activeEmployee?.name || invoice.employeeName,
        deferredRecordedAt: invoice.deferredRecordedAt || nowClean,
        deferredPayments: invoice.deferredPayments || [],
      });
      onInvoiceUpdated(updated);
      setDeferredFeedback(
        clamped > 0
          ? `تم تسجيل مبلغ آجل (${clamped.toFixed(2)} ج.م) على الفاتورة وسيظهر باللون الأحمر في البحث.`
          : "تم إلغاء المبلغ الآجل من الفاتورة."
      );
      setShowQuickDeferred(false);
    } catch {
      setDeferredFeedback("تعذر حفظ المبلغ الآجل حالياً، يرجى المحاولة مرة أخرى.");
    } finally {
      setSavingDeferred(false);
    }
  };

  useEffect(() => {
    if (requireWhatsAppBeforePrint && onSendWhatsApp && !resolvedInModal) {
      setWhatsAppGateStatus("pending");
    } else if (!requireWhatsAppBeforePrint && whatsAppGateStatus === "pending") {
      setWhatsAppGateStatus("sent");
    }
  }, [requireWhatsAppBeforePrint]);

  const isPrintLocked = Boolean(requireWhatsAppBeforePrint && onSendWhatsApp && whatsAppGateStatus === "pending");
  const isWhatsAppAlreadySent = Boolean(whatsAppSent || hasSentWhatsAppInModal);
  const primaryCustomer =
    invoice.customers.find((c) => c.phone && c.phone.trim().length > 0) || invoice.customers[0];

  const handleWhatsAppButtonClick = async () => {
    if (!onSendWhatsApp || sendingWhatsApp || isWhatsAppAlreadySent) return;
    if (isPrintLocked) {
      setShowWhatsAppConfirm(true);
      return;
    }
    const ok = await onSendWhatsApp();
    if (ok !== false) {
      setHasSentWhatsAppInModal(true);
    }
  };

  const handleConfirmSendWhatsApp = async () => {
    if (!onSendWhatsApp || sendingWhatsApp || isWhatsAppAlreadySent) return;
    const ok = await onSendWhatsApp();
    if (ok !== false) {
      setHasSentWhatsAppInModal(true);
    }
    setWhatsAppGateStatus("sent");
    setResolvedInModal("sent");
    onWhatsAppGateResolved?.("sent");
    setShowWhatsAppConfirm(false);
  };

  const handleSkipToPrint = () => {
    if (sendingWhatsApp) return;
    setWhatsAppGateStatus("skipped");
    setResolvedInModal("skipped");
    onWhatsAppGateResolved?.("skipped");
    setShowWhatsAppConfirm(false);
  };

  const handlePrint = () => {
    const printContent = receiptRef.current?.innerHTML;
    if (!printContent) return;

    // Create a temporary print container
    const printDiv = document.createElement("div");
    printDiv.id = "print-container-dynamic";
    printDiv.innerHTML = `
      <div style="direction: rtl; text-align: right; width: 74mm; margin: 0 auto; font-family: 'Cairo', sans-serif !important; color: #000000 !important; background: #ffffff !important;">
        ${printContent}
      </div>
    `;

    // Add custom stylesheet specifically for dynamic thermal printing
    const style = document.createElement("style");
    style.id = "print-stylesheet-dynamic";
    style.innerHTML = `
      @media print {
        @page {
          size: 80mm auto;
          margin: 0;
        }
        body {
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
        }
        body > *:not(#print-container-dynamic) {
          display: none !important;
        }
        #print-container-dynamic {
          display: block !important;
          width: 76mm !important;
          margin: 0 auto !important;
          padding: 2mm 1mm !important;
          background: #ffffff !important;
          color: #000000 !important;
          direction: rtl !important;
          text-align: right !important;
        }
        #print-container-dynamic * {
          color: #000000 !important;
          border-color: #000000 !important;
          font-family: 'Cairo', sans-serif !important;
          background-color: transparent !important;
          box-shadow: none !important;
          text-shadow: none !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        #print-container-dynamic table,
        #print-container-dynamic th,
        #print-container-dynamic td {
          border-color: #000000 !important;
          color: #000000 !important;
        }
        #print-container-dynamic .border-dashed {
          border-style: dashed !important;
          border-color: #000000 !important;
        }
        #print-container-dynamic .border-dotted {
          border-style: dotted !important;
          border-color: #000000 !important;
        }
      }
    `;

    document.head.appendChild(style);
    document.body.appendChild(printDiv);

    // Call native window print directly on the top frame / current window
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

  const containsSpecialServices = (cust: any) => {
    return cust.services.some((s: any) => {
      const match = invoice.customers.find(c => c === cust);
      // We look up full service details to check if its name starts with #
      // But in customer input, we have serviceId.
      return false; // we will calculate it inside render safely
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 no-print">
      <div className="relative w-full max-w-md bg-white rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-900 text-white">
          <h3 className="font-cairo font-bold text-lg">طباعة الفاتورة الحرارية (8سم)</h3>
          <button onClick={onClose} className="p-1 hover:bg-slate-800 rounded-lg transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Receipt Container */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-100 flex justify-center">
          <div 
            ref={receiptRef} 
            className="w-[80mm] bg-white p-4 shadow-md rounded-xs text-black font-cairo text-[12px] leading-relaxed direction-rtl text-right"
            style={{ direction: 'rtl', textAlign: 'right' }}
          >
            {/* Header Text */}
            <div className="text-center mb-2">
              <div className="font-bold text-base leading-tight whitespace-pre-line mb-1 text-black">
                {settings.headerText || "مكتب مزايا للجوازات"}
              </div>
              {(settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية") && (
                <div className="text-[11px] text-black font-bold">
                  {settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية"}
                </div>
              )}
            </div>

            <div className="border-t-2 border-dashed border-black my-2"></div>

            {/* Invoice Meta */}
            <div className="text-[11.5px] space-y-1 text-black font-semibold">
              <div className="flex justify-between">
                <span>رقم الفاتورة:</span>
                <span className="font-bold font-mono text-black text-xs">#{invoice.invoiceId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="shrink-0">تاريخ الفاتورة:</span>
                <span className="font-bold text-black text-left">{formatArabicInvoiceDateTime(invoice.date)}</span>
              </div>
              <div className="flex justify-between">
                <span>الموظف المسؤول:</span>
                <span className="font-bold text-black">{invoice.employeeName}</span>
              </div>
              <div className="flex justify-between">
                <span>حالة الفاتورة:</span>
                <span className="font-bold text-black">
                  {invoice.status === "NEW" ? "جديدة" :
                   invoice.status === "READY" ? `جاهزة للتسليم (درج: ${invoice.archiveDrawer || 'N/A'})` : "تم التسليم"}
                </span>
              </div>

              {/* Overall Latest Delivery Date */}
              {(() => {
                const allDeliveryDates: string[] = [];
                const customHolidays = settings.customHolidays || [];
                const includeSaturday = settings.includeSaturdayAsWeekend !== false;
                let hasMultipleServices = false;

                invoice.customers.forEach((c) => {
                  if (c.services.length > 1) {
                    hasMultipleServices = true;
                  }
                  const seqServices = recalculateCustomerServicesDeliveryDates(
                    c.services,
                    invoice.date || new Date(),
                    services,
                    customHolidays,
                    includeSaturday
                  );
                  seqServices.forEach((s) => {
                    const finalD = s.deliveryDate || "";
                    if (finalD && !allDeliveryDates.includes(finalD)) {
                      allDeliveryDates.push(finalD);
                    }
                  });
                });
                const maxDeliveryDate = allDeliveryDates.length > 0 ? allDeliveryDates.sort().reverse()[0] : "";
                if (!maxDeliveryDate) return null;
                const dayName = getArabicDayName(maxDeliveryDate);
                return (
                  <div className="bg-white border-2 border-black p-2 rounded-xs mt-1.5 text-center text-black">
                    <div className="text-[11px] font-bold text-black">موعد استلام المعاملة النهائي الفعلي (أيام عمل رسمية):</div>
                    <div className="text-sm font-black font-mono mt-0.5 text-black tracking-wider">
                      {dayName ? `${dayName} ` : ""}{maxDeliveryDate}
                    </div>
                    {hasMultipleServices && (
                      <div className="text-[9px] font-bold text-black mt-1 border-t border-dashed border-black pt-1">
                        * يبدأ احتساب مدة الخدمة التالية بعد انتهاء الخدمة السابقة بالتتابع
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="border-t-2 border-dashed border-black my-2"></div>

            {/* Customers & Services */}
            <div className="space-y-4">
              {invoice.customers.map((customer, cIdx) => {
                const isMultiCustomer = invoice.customers.length > 1;
                // Determine if this customer has passport services (# or ##)
                // We'll examine the actual names of the services inside invoice customers
                const hasPassportService = customer.services.some(s => {
                  return s.serviceId.startsWith('#') || s.serviceId.includes('#'); // we'll pass names or lookups
                });

                return (
                  <React.Fragment key={cIdx}>
                    {isMultiCustomer && cIdx > 0 && (
                      <div className="border-t-[3px] border-black my-2.5" />
                    )}
                    <div
                      className={`bg-white p-2.5 rounded-xs ${
                        isMultiCustomer ? "border-[3px] border-black" : "border-2 border-black"
                      }`}
                    >
                      {/* Customer Info */}
                      <div className="font-bold text-[13px] text-black">
                        {cIdx + 1}. {customer.arabicName}
                      </div>
                    {(() => {
                      const rawEn = (customer.englishName || "").trim();
                      const resolvedText =
                        rawEn ||
                        (customer.englishNameOption === "previous"
                          ? "نفس ترجمة الجواز السابق"
                          : customer.englishNameOption === "different_from_previous"
                            ? "الترجمة مختلفة عن الجواز السابق"
                            : customer.englishNameOption === "client_authorization"
                              ? "من واقع تفويض العميل"
                              : "");
                      if (!resolvedText) return null;
                      const isArabicText = /[\u0600-\u06FF]/.test(resolvedText);
                      return (
                        <div
                          className={`text-[11px] text-black font-bold mt-0.5 ${
                            isArabicText ? "font-cairo" : "font-mono"
                          }`}
                        >
                          {isArabicText ? `الترجمة: ${resolvedText}` : `EN: ${resolvedText}`}
                        </div>
                      );
                    })()}
                    {customer.nationalId && (
                      <div className="text-[11px] text-black font-bold mt-0.5 flex justify-between font-mono">
                        <span>الرقم القومي: {customer.nationalId}</span>
                        <span>مواليد: {customer.birthDate}</span>
                      </div>
                    )}
                    {customer.profession && (
                      <div className="text-[11px] text-black font-bold mt-0.5">
                        المهنة: <span className="font-bold">{customer.profession}</span>
                      </div>
                    )}
                    {customer.applicantCapacity && (
                      <div className="text-[11px] text-black font-bold mt-0.5">
                        صفة مقدم الطلب: <span className="font-bold">{customer.applicantCapacity}</span>
                      </div>
                    )}
                    {customer.phone?.trim() && (
                      <div className="text-[11px] text-black font-bold font-mono">
                        الهاتف: {customer.phone}
                      </div>
                    )}

                    <div className="border-t-2 border-dashed border-black my-2"></div>

                    {/* Services selected */}
                    {(() => {
                      const customHolidays = settings.customHolidays || [];
                      const includeSaturday = settings.includeSaturdayAsWeekend !== false;
                      const seqCustomerServices = recalculateCustomerServicesDeliveryDates(
                        customer.services,
                        invoice.date || new Date(),
                        services,
                        customHolidays,
                        includeSaturday
                      );

                      return (
                        <div className="space-y-3 mt-2">
                          {seqCustomerServices.map((item, sIdx) => {
                            const matchedSrv = services.find(s => s.id === item.serviceId || s.name === item.serviceId);
                            const govPrice = matchedSrv ? matchedSrv.govPrice : 0;
                            const officeFee = matchedSrv ? matchedSrv.officeFee : 0;
                            const fineAmount = item.fineAmount || 0;
                            const unitPrice = govPrice + fineAmount + officeFee; // سعر الخدمة الواحدة شامل الغرامة إن وجدت
                            const serviceTotal = item.price || (unitPrice * item.quantity); // إجمالي الخدمة = سعر المفرد × العدد
                            const srvDeliveryDate = item.deliveryDate && item.deliveryDate.trim() ? item.deliveryDate.trim() : "";
                            const srvDayName = srvDeliveryDate ? getArabicDayName(srvDeliveryDate) : "";

                            return (
                              <div key={sIdx} className="space-y-1.5">
                                {/* Service header with name on right and quantity badge on left */}
                                <div className="flex justify-between items-center text-[12px] font-bold text-black px-0.5">
                                  <span className="font-mono text-black font-black text-sm bg-black text-white px-1.5 py-0.2 rounded-xs">
                                    العدد: {item.quantity}
                                  </span>
                                  <span className="text-right text-black font-bold text-[12.5px]">{matchedSrv?.name || item.serviceId}</span>
                                </div>

                                {/* Detailed financial breakdown table */}
                                <div className="border-2 border-black rounded-xs overflow-hidden bg-white">
                                  <table className="w-full text-center text-[10.5px] border-collapse text-black">
                                    <thead>
                                      <tr className="bg-white text-black font-bold border-b-2 border-black">
                                        <th className="py-1 border-l-2 border-black w-[28%] text-center text-black font-bold">إجمالي الخدمة</th>
                                        <th className="py-1 border-l-2 border-black w-[18%] text-center text-black font-bold">العدد</th>
                                        <th className="py-1 border-l-2 border-black w-[27%] text-center text-black font-bold">أجر الخدمة (مفرد)</th>
                                        <th className="py-1 w-[27%] text-center text-black font-bold">السعر الحكومي (مفرد)</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      <tr className="text-black font-bold bg-white">
                                        <td className="py-1.5 border-l-2 border-black font-mono font-black text-center text-black text-[11.5px]">
                                          {serviceTotal.toFixed(2)} <span className="text-[8.5px] text-black font-cairo">ج.م</span>
                                        </td>
                                        <td className="py-1.5 border-l-2 border-black font-mono font-black text-center text-black text-xs">
                                          {item.quantity}
                                        </td>
                                        <td className="py-1.5 border-l-2 border-black font-mono font-bold text-center text-black">
                                          {officeFee.toFixed(2)} <span className="text-[8.5px] text-black font-cairo">ج.م</span>
                                        </td>
                                        <td className="py-1.5 font-mono font-bold text-center text-black">
                                          {govPrice.toFixed(2)} <span className="text-[8.5px] text-black font-cairo">ج.م</span>
                                        </td>
                                      </tr>
                                    </tbody>
                                  </table>

                                  {/* Government fine row if applicable */}
                                  {Array.isArray(item.fines) && item.fines.length > 1 ? (
                                    <div className="border-t-2 border-black px-2 py-1 bg-white text-[9.5px] text-black space-y-0.5 font-bold">
                                      <div className="flex justify-between items-center text-[10px]">
                                        <span>⚠️ تشمل غرامات حكومية ({item.fines.length} غرامات):</span>
                                        <span className="font-mono font-black">+{fineAmount.toFixed(2)} ج.م</span>
                                      </div>
                                      {item.fines.map((f, fIdx) => (
                                        <div key={fIdx} className="flex justify-between items-center pr-2.5 text-[9px] text-black font-normal">
                                          <span>• {f.name}:</span>
                                          <span className="font-mono font-bold">+{f.amount.toFixed(2)} ج.م</span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : fineAmount > 0 ? (
                                    <div className="border-t-2 border-black px-2 py-1 bg-white text-[10px] text-black flex justify-between items-center font-bold">
                                      <span>⚠️ تشمل غرامة حكومية ({item.fineName || "غرامة"}):</span>
                                      <span className="font-mono font-black">+{fineAmount.toFixed(2)} ج.م (للوحدة)</span>
                                    </div>
                                  ) : null}

                                  {/* Subtotal calculation note for clarity when quantity > 1 or fine exists */}
                                  {(item.quantity > 1 || fineAmount > 0) && (
                                    <div className="border-t border-black px-2 py-0.5 bg-white text-[9.5px] text-black text-center font-mono font-bold">
                                      [سعر المفرد {unitPrice.toFixed(2)} ج.م × {item.quantity} = {serviceTotal.toFixed(2)} ج.م]
                                    </div>
                                  )}
                                  
                                  {/* Delivery instructions shown individually for each service */}
                                  {matchedSrv?.instructions && (
                                    <div className="border-t-2 border-black px-2 py-1 text-right text-black bg-white">
                                      <span className="font-bold text-[10px] block">📋 تعليمات تسليم الخدمة:</span>
                                      <span className="text-[9.5px] leading-tight block mt-0.5 text-black font-normal">
                                        {matchedSrv.instructions}
                                      </span>
                                    </div>
                                  )}

                                  {/* Expected delivery date bar - prominent */}
                                  <div className="border-t-2 border-black px-2 py-1.5 text-center text-[11px] text-black font-bold bg-white flex items-center justify-between">
                                    <span>
                                      {customer.services.length > 1 && sIdx > 0 ? "موعد الاستلام (يبدأ بعد السابقة):" : "موعد تسليم الخدمة:"}
                                    </span>
                                    <span className="font-mono font-black text-xs text-black border border-black px-1.5 py-0.5 rounded-xs">
                                      {srvDeliveryDate ? `${srvDayName ? srvDayName + " " : ""}${srvDeliveryDate}` : (matchedSrv?.duration ? matchedSrv.duration : "حسب جهة الإصدار")}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                  </React.Fragment>
                );
              })}
            </div>

            <div className="border-t-2 border-dashed border-black my-2"></div>

            {/* Total Summary */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-[13px] font-bold text-black pt-1">
                <span>المبلغ الإجمالي الكلي للفاتورة:</span>
                <span className="font-mono text-black text-lg font-black">{invoice.totalAmount.toFixed(2)} ج.م</span>
              </div>

              {deferredSummary.hasUnpaidDeferred && (
                <div className="border-2 border-black p-2 rounded-xs bg-white space-y-1 text-[11.5px] font-bold text-black mt-1">
                  <div className="flex justify-between items-center">
                    <span>المبلغ المدفوع حتى الآن:</span>
                    <span className="font-mono font-black">
                      {Math.max(0, invoice.totalAmount - deferredSummary.remainingDeferred).toFixed(2)} ج.م
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-t border-dashed border-black pt-1 text-[12.5px] font-black">
                    <span>المتبقي (آجل على العميل):</span>
                    <span className="font-mono font-black">{deferredSummary.remainingDeferred.toFixed(2)} ج.م</span>
                  </div>
                  {invoice.deferredNotes && (
                    <div className="text-[10px] font-bold border-t border-dashed border-black pt-1">
                      ملاحظة: {invoice.deferredNotes}
                    </div>
                  )}
                </div>
              )}

              {deferredSummary.isDeferredSettled && (
                <div className="border-2 border-black p-1.5 rounded-xs bg-white text-center text-[11px] font-black text-black mt-1">
                  ✓ تم سداد المبلغ الآجل بالكامل ({deferredSummary.originalDeferred.toFixed(2)} ج.م)
                </div>
              )}
            </div>

            <div className="border-t-2 border-dashed border-black my-2"></div>

            {/* Footer Text */}
            <div className="text-center text-[10.5px] text-black font-bold whitespace-pre-line leading-tight">
              {settings.footerText || "شكراً لكم على ثقتكم الغالية بـ مكتب مزايا للجوازات."}
            </div>

            {/* Print Date */}
            <div className="text-center text-[9.5px] text-black mt-2 font-bold">
              طباعة: {formatArabicInvoiceDateTime(new Date())}
            </div>
          </div>
        </div>

        {/* Mandatory WhatsApp Step & Dispatch Feedback Strip */}
        <div className="px-5 pt-3 bg-slate-50 border-t border-slate-200 space-y-2" dir="rtl">
          {whatsappNotice && (
            <div
              className={`rounded-lg px-3 py-2 border text-xs font-bold font-cairo flex items-start gap-2 ${
                whatsappNotice.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-rose-50 border-rose-200 text-rose-900"
              }`}
            >
              {whatsappNotice.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{whatsappNotice.text}</span>
            </div>
          )}

          {isPrintLocked && (
            <div className="rounded-lg px-3 py-2 bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold font-cairo flex items-start gap-2">
              <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                خطوة إلزامية قبل الطباعة: اضغط أولاً على زر <strong className="text-emerald-800">«رسالة واتساب (API)»</strong> لتأكيد الإرسال أو التخطي، وبعدها سيُتاح زر الطباعة.
              </span>
            </div>
          )}

          {!isPrintLocked && resolvedInModal === "skipped" && (
            <div className="rounded-lg px-3 py-1.5 bg-amber-50/70 border border-amber-200 text-amber-900 text-[11px] font-bold font-cairo flex items-center gap-1.5">
              <SkipForward className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>تم تخطي إرسال الواتساب — زر الطباعة متاح الآن.</span>
            </div>
          )}

          {!isPrintLocked && resolvedInModal === "sent" && !whatsappNotice && (
            <div className="rounded-lg px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold font-cairo flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>تم تنفيذ خطوة الواتساب — زر الطباعة متاح الآن.</span>
            </div>
          )}

          {deferredFeedback && (
            <div className="rounded-lg px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-900 text-[11px] font-bold font-cairo flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span>{deferredFeedback}</span>
            </div>
          )}

          {onInvoiceUpdated && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-rose-950 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>
                    {deferredSummary.hasUnpaidDeferred
                      ? `مبلغ آجل مسجل: ${deferredSummary.remainingDeferred.toFixed(2)} ج.م`
                      : "هل تبقى مبلغ آجل على العميل بعد إصدار الفاتورة؟"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowQuickDeferred((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold cursor-pointer transition-colors"
                >
                  {showQuickDeferred ? "إخفاء" : deferredSummary.hasUnpaidDeferred ? "تعديل الآجل" : "تسجيل مبلغ آجل"}
                </button>
              </div>
              {showQuickDeferred && (
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-rose-200/80">
                  <input
                    type="number"
                    min={0}
                    max={invoice.totalAmount}
                    step="any"
                    value={quickDeferredAmount}
                    onChange={(e) => setQuickDeferredAmount(e.target.value)}
                    placeholder="المبلغ المتبقي (ج.م)"
                    className="w-32 bg-white border border-rose-300 rounded-lg px-2.5 py-1.5 text-xs font-mono font-black text-rose-950 focus:outline-hidden focus:border-rose-500"
                  />
                  <input
                    type="text"
                    value={quickDeferredNotes}
                    onChange={(e) => setQuickDeferredNotes(e.target.value)}
                    placeholder="ملاحظة (اختياري)"
                    className="flex-1 min-w-[140px] bg-white border border-rose-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:outline-hidden focus:border-rose-500"
                  />
                  <button
                    type="button"
                    disabled={savingDeferred}
                    onClick={() => void handleSaveQuickDeferred()}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{savingDeferred ? "جاري الحفظ..." : "حفظ الآجل"}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <button 
            type="button"
            onClick={onClose} 
            className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium font-cairo transition-colors cursor-pointer"
          >
            إغلاق
          </button>
          
          <div className="flex items-center gap-2">
            {onSendWhatsApp && (
              <button 
                type="button"
                disabled={sendingWhatsApp || isWhatsAppAlreadySent}
                onClick={handleWhatsAppButtonClick} 
                className={`px-4 py-2 rounded-lg text-sm font-bold font-cairo flex items-center gap-1.5 transition-all shadow-xs ${
                  isWhatsAppAlreadySent
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-not-allowed opacity-90"
                    : `bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                        isPrintLocked ? "ring-2 ring-emerald-400 ring-offset-1" : ""
                      }`
                }`}
                title={
                  isWhatsAppAlreadySent
                    ? "تم إرسال رسالة الواتساب الترحيبية بالفعل لهذه الفاتورة (الزر معطّل منعاً للتكرار بالخطأ)"
                    : "إرسال رسالة ترحيبية وتفاصيل الفاتورة عبر واتساب (Mojeeb API)"
                }
              >
                {sendingWhatsApp ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    جاري الإرسال...
                  </>
                ) : isWhatsAppAlreadySent ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    تم إرسال الترحيب ✓
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    رسالة واتساب (API)
                  </>
                )}
              </button>
            )}
            <button 
              type="button"
              disabled={isPrintLocked || sendingWhatsApp}
              onClick={handlePrint}
              title={isPrintLocked ? "يجب الضغط على زر رسالة واتساب أولاً لتفعيل الطباعة" : "طباعة الفاتورة الحرارية"}
              className={`px-5 py-2 rounded-lg text-sm font-bold font-cairo flex items-center gap-2 transition-colors shadow-xs ${
                isPrintLocked
                  ? "bg-slate-300 text-slate-500 cursor-not-allowed"
                  : "bg-slate-900 text-white hover:bg-slate-800 cursor-pointer disabled:opacity-60"
              }`}
            >
              {isPrintLocked ? (
                <>
                  <Lock className="w-4 h-4" />
                  اطبع الآن
                </>
              ) : (
                <>
                  <Printer className="w-4 h-4" />
                  اطبع الآن
                </>
              )}
            </button>
          </div>
        </div>

        {/* In-App Confirmation Dialog: Send WhatsApp vs Skip to Print */}
        {showWhatsAppConfirm && (
          <div
            dir="rtl"
            className="absolute inset-0 z-30 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden font-cairo">
              <div className="bg-emerald-600 text-white px-5 py-4 flex items-center gap-3">
                <div className="p-2 bg-white/15 rounded-xl shrink-0">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-extrabold text-sm">تأكيد إرسال رسالة واتساب</h4>
                  <p className="text-[11px] text-emerald-100 mt-0.5">فاتورة رقم #{invoice.invoiceId}</p>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-xs sm:text-sm font-bold text-slate-800 leading-relaxed">
                  هل تريد إرسال رسالة الفاتورة عبر واتساب للعميل الآن، أم التخطي إلى الطباعة؟
                </p>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">العميل:</span>
                    <span className="font-bold text-slate-900 truncate">{primaryCustomer?.arabicName || "غير محدد"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">رقم الهاتف:</span>
                    <span className={`font-mono font-bold ${primaryCustomer?.phone?.trim() ? "text-emerald-700" : "text-rose-600"}`}>
                      {primaryCustomer?.phone?.trim() || "غير مسجل"}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    disabled={sendingWhatsApp}
                    onClick={handleConfirmSendWhatsApp}
                    className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                  >
                    {sendingWhatsApp ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        جاري إرسال رسالة واتساب...
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        نعم، إرسال رسالة واتساب
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={sendingWhatsApp}
                    onClick={handleSkipToPrint}
                    className="w-full py-2.5 px-4 bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-60 disabled:cursor-not-allowed text-amber-950 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-4 h-4" />
                    تخطي إلى الطباعة
                  </button>

                  <button
                    type="button"
                    disabled={sendingWhatsApp}
                    onClick={() => setShowWhatsAppConfirm(false)}
                    className="w-full py-1.5 text-slate-500 hover:text-slate-800 text-xs font-bold transition-colors cursor-pointer"
                  >
                    رجوع
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
