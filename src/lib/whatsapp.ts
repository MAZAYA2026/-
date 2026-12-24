import { Invoice, InvoiceStatus, Service, AppSettings, MojeebTemplateConfig, MojeebTemplateScenario } from "../types";
import { getArabicDayName, recalculateCustomerServicesDeliveryDates, formatArabicInvoiceDateTime } from "./businessDays";
import { sendWhatsAppViaMojeeb, sendWhatsAppTemplateViaMojeeb, MojeebSendResponse, MojeebTemplateButtonInput } from "./api";

export const WHATSAPP_DIVIDER = "────────────────────────────";
export const WHATSAPP_SUB_DIVIDER = "┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈";

/**
 * Builds the customers and services block matching the exact format of the thermal receipt.
 * Includes all customers in the family, per-unit government price, office fee, quantity, service total,
 * government fine if applicable, unit multiplier note, delivery instructions, and service delivery date.
 */
export function buildCustomersAndServicesWhatsAppBlock(
  inv: Invoice,
  services: Service[],
  settings: AppSettings
): string {
  if (!inv || !inv.customers || inv.customers.length === 0) return "";

  const customHolidays = settings.customHolidays || [];
  const includeSaturday = settings.includeSaturdayAsWeekend !== false;
  const invoiceBaseDate = inv.date || new Date().toISOString().split("T")[0];

  const resolvedCustomers = inv.customers.map((cust) => {
    const seqServices = recalculateCustomerServicesDeliveryDates(
      cust.services,
      invoiceBaseDate,
      services,
      customHolidays,
      includeSaturday
    );
    return {
      ...cust,
      services: seqServices
    };
  });

  const customerBlocks: string[] = [];

  resolvedCustomers.forEach((cust, cIdx) => {
    const custLines: string[] = [];
    const custNumbering = resolvedCustomers.length > 1 
      ? `العميل (${cIdx + 1} من ${resolvedCustomers.length}): ` 
      : "1. ";
    custLines.push(`👤 *${custNumbering}${cust.arabicName}*`);

    const resolvedEnChoice =
      cust.englishName && cust.englishName.trim() && cust.englishName.trim() !== "N/A"
        ? cust.englishName.trim()
        : cust.englishNameOption === "previous"
          ? "نفس ترجمة الجواز السابق"
          : cust.englishNameOption === "different_from_previous"
            ? "الترجمة مختلفة عن الجواز السابق"
            : cust.englishNameOption === "client_authorization"
              ? "من واقع تفويض العميل"
              : "";
    if (resolvedEnChoice) {
      const isArabicChoice = /[\u0600-\u06FF]/.test(resolvedEnChoice);
      custLines.push(
        isArabicChoice
          ? `🔤 الترجمة: ${resolvedEnChoice}`
          : `🔤 EN: ${resolvedEnChoice.toUpperCase()}`
      );
    }
    if (cust.nationalId) {
      const bDate = cust.birthDate ? ` | مواليد: ${cust.birthDate}` : "";
      custLines.push(`🆔 الرقم القومي: ${cust.nationalId}${bDate}`);
    }
    if (cust.profession && cust.profession.trim() && cust.profession !== "N/A") {
      custLines.push(`💼 المهنة: ${cust.profession.trim()}`);
    }
    if (cust.applicantCapacity && cust.applicantCapacity.trim()) {
      custLines.push(`🤝 صفة مقدم الطلب: ${cust.applicantCapacity.trim()}`);
    }
    if (cust.phone) {
      custLines.push(`📱 الهاتف: ${cust.phone.trim()}`);
    }

    custLines.push(``); // Spacing before services

    // Services breakdown for this customer matching ThermalReceipt
    const serviceLines: string[] = [];
    cust.services.forEach((s, sIdx) => {
      const matched = services.find((srv) => srv.name === s.serviceId || srv.id === s.serviceId);
      const srvName = matched?.name || s.serviceId;
      const qty = Math.max(1, s.quantity || 1);
      const serviceTotal = s.price || 0;
      const fineAmount = s.fineAmount || 0;
      const unitPrice = serviceTotal > 0 ? (serviceTotal / qty) : ((matched?.govPrice || 0) + fineAmount + (matched?.officeFee || 0));
      const govPrice = matched ? matched.govPrice : 0;
      const officeFee = Math.max(0, unitPrice - govPrice - fineAmount);
      const srvDeliveryDate = s.deliveryDate && s.deliveryDate.trim() ? s.deliveryDate.trim() : "";
      const srvDayName = srvDeliveryDate ? getArabicDayName(srvDeliveryDate) : "";

      const sBlock: string[] = [
        `▫️ *${srvName}* [العدد: ${qty}]`,
        `  • السعر الحكومي (مفرد): ${govPrice.toFixed(2)} ج.م`,
        `  • أجر الخدمة (مفرد): ${officeFee.toFixed(2)} ج.م`,
        `  • العدد: ${qty}`,
        `  • إجمالي الخدمة: *${serviceTotal.toFixed(2)} ج.م*`
      ];

      // Government fine row if applicable
      if (Array.isArray(s.fines) && s.fines.length > 1) {
        sBlock.push(`  ⚠️ *تشمل غرامات حكومية (+${fineAmount.toFixed(2)} ج.م للوحدة):*`);
        s.fines.forEach(f => {
          sBlock.push(`    • ${f.name}: +${f.amount.toFixed(2)} ج.م`);
        });
      } else if (fineAmount > 0) {
        sBlock.push(`  ⚠️ *تشمل غرامة حكومية (${s.fineName || "غرامة"}):* +${fineAmount.toFixed(2)} ج.م (للوحدة)`);
      }

      // Single unit multiplication note when quantity > 1 or fine exists
      if (qty > 1 || fineAmount > 0) {
        sBlock.push(`  🔢 [سعر المفرد ${unitPrice.toFixed(2)} ج.م × ${qty} = ${serviceTotal.toFixed(2)} ج.م]`);
      }

      // Delivery instructions shown individually for this service
      const instructions = matched?.instructions?.trim() || s.notes?.trim();
      if (instructions) {
        sBlock.push(`  📋 *تعليمات تسليم الخدمة:*\n  ${instructions}`);
      }

      // Expected delivery date for this service
      const delivText = srvDeliveryDate 
        ? `${srvDayName ? srvDayName + " " : ""}${srvDeliveryDate}` 
        : (matched?.duration || "حسب جهة الإصدار");
      const delivLabel = (cust.services.length > 1 && sIdx > 0) 
        ? "موعد الاستلام (يبدأ بعد السابقة):" 
        : "موعد تسليم الخدمة:";
      sBlock.push(`  📅 *${delivLabel}* ${delivText}`);

      serviceLines.push(sBlock.join("\n"));
    });

    custLines.push(serviceLines.join(`\n\n${WHATSAPP_SUB_DIVIDER}\n\n`));
    customerBlocks.push(custLines.join("\n"));
  });

  return customerBlocks.join(`\n\n${WHATSAPP_DIVIDER}\n\n`);
}

/**
 * Builds a WhatsApp message containing the exact structure and content
 * of the printed thermal receipt (ThermalReceipt), including all family members.
 */
export function buildReceiptFormattedWhatsAppMessage(
  inv: Invoice,
  services: Service[],
  settings: AppSettings
): string {
  if (!inv || !inv.customers || inv.customers.length === 0) return "";

  const customHolidays = settings.customHolidays || [];
  const includeSaturday = settings.includeSaturdayAsWeekend !== false;
  const invoiceBaseDate = inv.date || new Date().toISOString().split("T")[0];

  // Calculate sequential delivery dates across all customers and services
  const allDeliveryDates: string[] = [];
  let hasMultipleServicesForAnyCust = false;

  inv.customers.forEach((cust) => {
    if (cust.services.length > 1) {
      hasMultipleServicesForAnyCust = true;
    }
    const seqServices = recalculateCustomerServicesDeliveryDates(
      cust.services,
      invoiceBaseDate,
      services,
      customHolidays,
      includeSaturday
    );
    seqServices.forEach((s) => {
      const d = s.deliveryDate && s.deliveryDate.trim() ? s.deliveryDate.trim() : "";
      if (d && !allDeliveryDates.includes(d)) {
        allDeliveryDates.push(d);
      }
    });
  });

  const maxDeliveryDate = allDeliveryDates.length > 0 ? [...allDeliveryDates].sort().reverse()[0] : "";
  const maxDeliveryDayName = maxDeliveryDate ? getArabicDayName(maxDeliveryDate) : "";

  const headerTitle = (settings.headerText || "مكتب مزايا للجوازات").trim();
  const headerSub = (settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية").trim();

  const invDateDisplay = formatArabicInvoiceDateTime(inv.date);

  const statusText = inv.status === "NEW" 
    ? "جديدة" 
    : inv.status === "READY" 
      ? `جاهزة للتسليم (درج: ${inv.archiveDrawer || 'N/A'})` 
      : "تم التسليم";

  const sections: string[] = [];

  // 1. Header Text (matches ThermalReceipt)
  const headerLines: string[] = [`🧾 *${headerTitle}*`];
  if (headerSub) {
    headerLines.push(`_${headerSub}_`);
  }
  sections.push(headerLines.join("\n"));

  // 2. Invoice Meta (matches ThermalReceipt)
  const metaLines: string[] = [
    `📄 *رقم الفاتورة:* #${inv.invoiceId}`,
    `📅 *تاريخ الفاتورة:* ${invDateDisplay}`,
    `👤 *الموظف المسؤول:* ${inv.employeeName || "شريف"}`,
    `📌 *حالة الفاتورة:* ${statusText}`
  ];

  if (maxDeliveryDate) {
    metaLines.push(`🕒 *موعد استلام المعاملة النهائي الفعلي (أيام عمل رسمية):*\n📅 *${maxDeliveryDayName ? maxDeliveryDayName + " " : ""}${maxDeliveryDate}*`);
    if (hasMultipleServicesForAnyCust) {
      metaLines.push(`*(يبدأ احتساب مدة الخدمة التالية بعد انتهاء الخدمة السابقة بالتتابع)*`);
    }
  }
  sections.push(metaLines.join("\n"));

  // 3. Customers & Services (matches ThermalReceipt, handles 1 or multiple family customers)
  const customersAndServicesBlock = buildCustomersAndServicesWhatsAppBlock(inv, services, settings);
  if (customersAndServicesBlock) {
    if (inv.customers.length > 1) {
      sections.push(`👥 *بيانات أفراد الأسرة / العملاء بالفاتورة (عدد: ${inv.customers.length}):*\n\n${customersAndServicesBlock}`);
    } else {
      sections.push(customersAndServicesBlock);
    }
  }

  // 4. Total Amount (matches ThermalReceipt)
  sections.push(`💰 *المبلغ الإجمالي الكلي للفاتورة:*\n*${inv.totalAmount.toFixed(2)} ج.م*`);

  // 5. Footer Text (matches ThermalReceipt)
  const footerLines: string[] = [];
  if (settings.footerText && settings.footerText.trim()) {
    footerLines.push(settings.footerText.trim());
  } else {
    footerLines.push("شكراً لكم على ثقتكم الغالية بـ مكتب مزايا للجوازات.");
  }
  if (settings.contactPhone && settings.contactPhone.trim()) {
    footerLines.push(`📞 للاستفسار والمتابعة: ${settings.contactPhone.trim()}`);
  }
  sections.push(footerLines.join("\n"));

  return sections.join(`\n\n${WHATSAPP_DIVIDER}\n\n`);
}

export const DEFAULT_WELCOME_PASSPORT_MESSAGE = `🛂 *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

📄 *رقم الفاتورة:* #{رقم_الفاتورة}
📅 *تاريخ الفاتورة:* {تاريخ_اليوم}
👤 *الموظف المسؤول:* {الموظف}
📌 *حالة الفاتورة:* {حالة_الفاتورة}
🕒 *موعد استلام الجواز المتوقع (أيام عمل رسمية):*
📅 {موعد_التسليم}

────────────────────────────

{تفاصيل_الفاتورة}

────────────────────────────

⚠️ *تنبيهات هامة لخدمات جوازات السفر:*
• يرجى مراجعة الاسم بالإنجليزي والبيانات المطبوعة أعلاه وإبلاغنا فوراً في حال وجود أي تعديل.
• يرجى الاحتفاظ بأصل الفاتورة الحرارية وإحضار أصل بطاقة الرقم القومي سارية عند الاستلام.

💰 *المبلغ الإجمالي الكلي للفاتورة:*
*{السعر} ج.م*

────────────────────────────

{الخاتمة}`;

export const DEFAULT_READY_PASSPORT_MESSAGE = `🛂 *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

عزيزنا {اسم_العميل}،
نفيدكم علماً بأن جواز السفر الخاص بكم بالفاتورة رقم #{رقم_الفاتورة} جاهز للاستلام الآن بالمكتب 📑✨

📋 *الخدمات:* {الخدمات}
🗄️ *مكان الحفظ:* درج رقم ({رقم_الارشيف})

⚠️ *تنبيهات هامة جداً لاستلام جواز السفر:*
• إحضار أصل بطاقة الرقم القومي سارية للمطابقة.
• إحضار جواز السفر السابق (إن وجد) للتخريم والإلغاء.
• إحضار أصل الفاتورة الحرارية للمطابقة.
• استلام الجواز لصاحب الشأن شخصياً أو لمن له الصفة القانونية المباشرة (الأب للأبناء القصر / الزوج بموجب وثيقة الزواج).

────────────────────────────

📍 {اسم_المكتب}
📞 للاستفسار والمتابعة: {هاتف_التواصل}`;

export const DEFAULT_READY_GENERAL_MESSAGE = `📑 *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

عزيزنا {اسم_العميل}،
نفيدكم علماً بأن أوراقكم ومعاملاتكم الخاصة بالفاتورة رقم #{رقم_الفاتورة} جاهزة للتسليم الآن بالمكتب ✨

📋 *الخدمات:* {الخدمات}
🗄️ *مكان الحفظ:* درج رقم ({رقم_الارشيف})

برجاء التوجه للمكتب للاستلام مع إحضار أصل الفاتورة الحرارية والبطاقة الشخصية سارية.

────────────────────────────

📍 {اسم_المكتب}
📞 للاستفسار والمتابعة: {هاتف_التواصل}`;

export const DEFAULT_PARTIAL_READY_MESSAGE = `⏳ *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

عزيزنا {اسم_العميل}،
نفيدكم علماً بأنه *تم تنفيذ وإنجاز جزء من خدماتكم* الخاصة بالفاتورة رقم #{رقم_الفاتورة} بنجاح ✨

✅ *الخدمة المنجزة:*
• {الخدمة_المنجزة}
{تاريخ_الانجاز}
{ملاحظة_التنفيذ}

⏳ *باقي الخدمات قيد المتابعة والتنفيذ تباعاً:*
{الخدمات_المتبقية}

سنقوم بإشعاركم فور الانتهاء من باقي الخدمات لتسليم المعاملة كاملة بمشيئة الله.

────────────────────────────

📍 {اسم_المكتب}
📞 للاستفسار والمتابعة: {هاتف_التواصل}`;

export const DEFAULT_REMINDER_MESSAGE = `⏰ *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

عزيزنا {اسم_العميل}،
نذكّركم بموعد استلام معاملتكم الخاصة بالفاتورة رقم #{رقم_الفاتورة} ✨

📋 *الخدمات المستحقة:* {الخدمات_المستحقة}
📅 *موعد التسليم:* {تاريخ_الموعد} ({حالة_الموعد})
📌 *تعليمات الاستلام:* {تعليمات_التسليم}

برجاء إحضار أصل الفاتورة الحرارية وبطاقة الرقم القومي سارية عند الاستلام.

────────────────────────────

📍 {اسم_المكتب}
📞 للاستفسار والمتابعة: {هاتف_التواصل}`;

export const DEFAULT_URGENT_PASSPORT_REMINDER_MESSAGE = `🚨🛂 *تذكير عاجل — خدمة جوازات السفر*
*{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

عزيزنا {اسم_العميل}،
نذكّركم بشكل عاجل بقرب/حلول موعد تسليم خدمة جواز السفر الخاصة بكم بالفاتورة رقم #{رقم_الفاتورة} ✨

🛂 *خدمة الجوازات:* {الخدمات_المستحقة}
📅 *موعد التسليم:* {يوم_الموعد} {تاريخ_الموعد} ({حالة_الموعد})
📌 *تعليمات هامة جداً للاستلام:* {تعليمات_التسليم}

⚠️ *يرجى الاستعداد وإحضار:*
• أصل بطاقة الرقم القومي سارية.
• أصل الفاتورة الحرارية للمطابقة.
• جواز السفر السابق (إن وجد) للتخريم والإلغاء.

────────────────────────────

📍 {اسم_المكتب}
📞 للاستفسار والمتابعة الفورية: {هاتف_التواصل}`;

/**
 * Number of days before a passport (#) delivery date when reminders become due
 * so the customer has enough time to prepare.
 */
export const PASSPORT_REMINDER_ADVANCE_DAYS = 2;

/**
 * Formats a local calendar date (with optional day offset) as YYYY-MM-DD
 * to avoid UTC timezone off-by-one shifts.
 */
export function getLocalDateString(offsetDays = 0): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Resolves a service's display name from the catalog (falling back to serviceId).
 */
export function resolveServiceDisplayName(serviceId: string, services: Service[]): string {
  const matched = services.find((srv) => srv.id === serviceId || srv.name === serviceId);
  return (matched?.name || serviceId || "").trim();
}

/**
 * Counts unsent reminder records strictly for non-delivered passport services
 * (starting with #) whose delivery date is within the advance notice window
 * (default: 2 days before delivery, plus tomorrow, today, and overdue).
 */
export function countDueUnsentPassportReminders(
  invoices: Invoice[],
  services: Service[],
  advanceDays: number = PASSPORT_REMINDER_ADVANCE_DAYS
): number {
  const cutoffDateStr = getLocalDateString(advanceDays);
  let count = 0;

  invoices.forEach((inv) => {
    if (inv.status === InvoiceStatus.DELIVERED || inv.notificationSent) return;
    inv.customers.forEach((cust) => {
      const hasDuePassport = cust.services.some((s) => {
        if (!s.deliveryDate) return false;
        const serviceName = resolveServiceDisplayName(s.serviceId, services);
        return isPassportServiceName(serviceName) && s.deliveryDate <= cutoffDateStr;
      });
      if (hasDuePassport) count += 1;
    });
  });

  return count;
}

/**
 * Computes a clean Arabic status label for a delivery reminder date relative to today.
 */
export function computeReminderStatusLabel(deliveryDate?: string): string {
  const raw = (deliveryDate || "").trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "موعد التسليم المحدد";
  const todayStr = getLocalDateString(0);
  const todayDate = new Date(`${todayStr}T00:00:00`);
  const targetDate = new Date(`${raw}T00:00:00`);
  const diffDays = Math.round((targetDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return "يستحق الاستلام اليوم";
  if (diffDays === 1) return "يستحق الاستلام غداً";
  if (diffDays === 2) return "متبقي يومان على الموعد";
  if (diffDays > 2) return `متبقي ${diffDays} أيام على الموعد`;
  if (diffDays === -1) return "متأخر بيوم واحد عن الموعد";
  if (diffDays === -2) return "متأخر بيومين عن الموعد";
  return `متأخر بـ ${Math.abs(diffDays)} أيام عن الموعد`;
}

/**
 * Generates a formatted WhatsApp delivery date reminder message.
 */
export function generateWhatsAppReminderMessage(params: {
  invoice: Invoice;
  customerName: string;
  servicesDue: string[];
  deliveryDate: string;
  services: Service[];
  settings: AppSettings;
}): string {
  const { invoice, customerName, servicesDue, deliveryDate, services, settings } = params;
  const template = settings.reminderMessage?.trim() || DEFAULT_REMINDER_MESSAGE;
  const vars = buildInvoiceTemplateVariables(invoice, services, settings, {
    customerName,
    servicesSummary: servicesDue.map((s) => s.replace(/^#+\s*/, "").trim() || s).join(" + "),
    dueServicesSummary: servicesDue.map((s) => s.replace(/^#+\s*/, "").trim() || s).join(" + "),
    deliveryDate,
  });

  let msg = applyTemplateVariables(template, {
    ...vars,
    "{فاصل}": WHATSAPP_DIVIDER,
  });
  msg = msg.replace(/\n{3,}/g, "\n\n").trim();
  return msg;
}

/**
 * Generates a dedicated urgent WhatsApp reminder message tailored for passport services (#).
 */
export function generateUrgentPassportReminderMessage(params: {
  invoice: Invoice;
  customerName: string;
  servicesDue: string[];
  deliveryDate: string;
  services: Service[];
  settings: AppSettings;
}): string {
  const { invoice, customerName, servicesDue, deliveryDate, services, settings } = params;
  const passportOnly = servicesDue.filter((s) => isPassportServiceName(s));
  const targetServices = passportOnly.length > 0 ? passportOnly : servicesDue;
  const cleanedSummary = targetServices.map((s) => s.replace(/^#+\s*/, "").trim() || s).join(" + ");

  const template =
    settings.urgentPassportReminderMessage?.trim() || DEFAULT_URGENT_PASSPORT_REMINDER_MESSAGE;
  const vars = buildInvoiceTemplateVariables(invoice, services, settings, {
    customerName,
    servicesSummary: cleanedSummary,
    dueServicesSummary: cleanedSummary,
    deliveryDate,
  });

  let msg = applyTemplateVariables(template, {
    ...vars,
    "{فاصل}": WHATSAPP_DIVIDER,
  });
  msg = msg.replace(/\n{3,}/g, "\n\n").trim();
  return msg;
}

export const DEFAULT_FIRST_CONTACT_MESSAGE = `👋 مرحباً أ/ {اسم_العميل}،
معكم *{اسم_المكتب}*
_{الترويسة_الفرعية}_

نود التواصل معكم بخصوص: {موضوع_المراسلة}.
يُرجى الرد على هذه الرسالة لفتح المحادثة والمتابعة معكم فوراً ✨

📞 للاستفسار والمتابعة: {هاتف_التواصل}`;

/**
 * Generates a first-time conversation starter WhatsApp message (no invoice required).
 */
export function generateFirstContactWhatsAppMessage(params: {
  customerName?: string;
  topic?: string;
  employeeName?: string;
  settings: AppSettings;
}): string {
  const { settings } = params;
  const template = settings.firstContactMessage?.trim() || DEFAULT_FIRST_CONTACT_MESSAGE;
  const header = (settings.headerText || "مكتب مزايا للجوازات").trim();
  const subHeader = (settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية").trim();
  const contact = (settings.contactPhone || "").trim();
  const customerName = params.customerName?.trim() || "عميلنا العزيز";
  const topic = params.topic?.trim() || "متابعة طلبكم وخدماتنا بالمكتب";
  const employeeName = params.employeeName?.trim() || "فريق خدمة العملاء";
  const todayFormatted = formatArabicInvoiceDateTime(new Date());

  let msg = template
    .replace(/{اسم_المكتب}/g, header)
    .replace(/{الترويسة_الفرعية}/g, subHeader)
    .replace(/{اسم_العميل}/g, customerName)
    .replace(/{الاسم}/g, customerName)
    .replace(/{موضوع_المراسلة}/g, topic)
    .replace(/{الموظف}/g, employeeName)
    .replace(/{تاريخ_اليوم}/g, todayFormatted)
    .replace(/{هاتف_التواصل}/g, contact || "-")
    .replace(/{رقم_التواصل}/g, contact || "-")
    .replace(/{فاصل}/g, WHATSAPP_DIVIDER);

  msg = msg.replace(/\n{3,}/g, "\n\n").trim();
  return msg;
}

/**
 * Builds template variable mappings for first-time conversation starter messages (no invoice required).
 */
export function buildFirstContactTemplateVariables(params: {
  customerName?: string;
  topic?: string;
  employeeName?: string;
  settings: AppSettings;
  fullMessage?: string;
}): Record<string, string> {
  const { settings } = params;
  const header = (settings.headerText || "مكتب مزايا للجوازات").trim();
  const subHeader = (settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية").trim();
  const contact = (settings.contactPhone || "").trim();
  const customerName = params.customerName?.trim() || "عميلنا العزيز";
  const topic = params.topic?.trim() || "متابعة طلبكم وخدماتنا بالمكتب";
  const employeeName = params.employeeName?.trim() || "فريق خدمة العملاء";
  const todayFormatted = formatArabicInvoiceDateTime(new Date());

  return {
    "{اسم_العميل}": customerName,
    "{الاسم}": customerName,
    "{اسم_المكتب}": header,
    "{الترويسة_الفرعية}": subHeader,
    "{موضوع_المراسلة}": topic,
    "{الموظف}": employeeName,
    "{تاريخ_اليوم}": todayFormatted,
    "{هاتف_التواصل}": contact || "-",
    "{رقم_التواصل}": contact || "-",
    "{الرسالة_الكاملة}": params.fullMessage || "-",
  };
}

/**
 * Generates a WhatsApp notification for partial service execution.
 */
export function generateWhatsAppPartialReadyMessage(
  inv: Invoice,
  custIdx: number,
  sIdx: number,
  services: Service[],
  settings: AppSettings
): { message: string; targetPhone: string } {
  const template = settings.partialReadyMessage?.trim() || DEFAULT_PARTIAL_READY_MESSAGE;
  const cust = inv.customers[custIdx] || inv.customers[0];
  const targetService = cust.services[sIdx];
  const matchedService = services.find(srv => srv.id === targetService?.serviceId || srv.name === targetService?.serviceId);
  const serviceName = matchedService?.name || targetService?.serviceId || "الخدمة المطلوبة";

  const customerName = cust.arabicName || "العميل الكريم";
  const contact = (settings.contactPhone || "").trim();
  const header = (settings.headerText || "مكتب مزايا للجوازات").trim();
  const subHeader = (settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية").trim();

  const completionDateText = targetService?.completedAt ? `📅 موعد الانتهاء: ${targetService.completedAt}` : "";
  const executionNoteText = targetService?.executionNote?.trim() ? `📝 ملاحظة الإنجاز: ${targetService.executionNote.trim()}` : "";

  // Collect completed & remaining services across all customers in the invoice
  const remainingServicesList: string[] = [];
  const completedServicesList: string[] = [];
  let totalServicesCount = 0;
  let completedServicesCount = 0;

  inv.customers.forEach((c, cI) => {
    c.services.forEach((s, sI) => {
      totalServicesCount += 1;
      const m = services.find(srv => srv.id === s.serviceId || srv.name === s.serviceId);
      const name = m?.name || s.serviceId;
      const prefix = inv.customers.length > 1 ? `[${c.arabicName}] ` : "";
      const isThisCompleted = (cI === custIdx && sI === sIdx) || Boolean(s.completed);
      if (isThisCompleted) {
        completedServicesCount += 1;
        completedServicesList.push(`• ${prefix}${name}`);
      } else {
        remainingServicesList.push(`• ${prefix}${name}`);
      }
    });
  });

  const remainingText = remainingServicesList.length > 0
    ? remainingServicesList.join("\n")
    : "• تم إنجاز كافة خدمات الفاتورة";
  const completedText = completedServicesList.length > 0
    ? completedServicesList.join("\n")
    : `• ${serviceName}`;
  const progressText = totalServicesCount > 0
    ? `${completedServicesCount} من ${totalServicesCount}`
    : "1 من 1";

  let msg = template
    .replace(/{اسم_المكتب}/g, header)
    .replace(/{الترويسة_الفرعية}/g, subHeader)
    .replace(/{اسم_العميل}/g, customerName)
    .replace(/{رقم_الفاتورة}/g, inv.invoiceId.toString())
    .replace(/{الخدمة_المنجزة}/g, serviceName)
    .replace(/{تاريخ_الانجاز}/g, completionDateText)
    .replace(/{ملاحظة_التنفيذ}/g, executionNoteText)
    .replace(/{الخدمات_المتبقية}/g, remainingText)
    .replace(/{الخدمات_المنجزة}/g, completedText)
    .replace(/{نسبة_الانجاز}/g, progressText)
    .replace(/{هاتف_التواصل}/g, contact)
    .replace(/{رقم_التواصل}/g, contact)
    .replace(/{فاصل}/g, WHATSAPP_DIVIDER);

  msg = msg.replace(/\n{3,}/g, "\n\n");
  const targetPhone = cust.phone?.trim() || inv.customers[0]?.phone?.trim() || "";
  return { message: msg, targetPhone };
}

/**
 * Checks if a service name represents a passport service (starts with # or ##).
 */
export function isPassportServiceName(serviceName: string): boolean {
  if (!serviceName) return false;
  return serviceName.trim().startsWith("#");
}

/**
 * Checks if any service in the invoice is a passport service (starts with # or ##).
 */
export function invoiceHasPassportService(inv: Invoice, services: Service[]): boolean {
  if (!inv || !inv.customers) return false;
  return inv.customers.some((c) =>
    c.services.some((s) => {
      const matched = services.find((srv) => srv.id === s.serviceId || srv.name === s.serviceId);
      const name = matched?.name || s.serviceId || "";
      return isPassportServiceName(name);
    })
  );
}

/**
 * Generates the appropriate WhatsApp Ready Notification (جاهز للتسليم):
 * Automatically detects whether the invoice includes passport services (starting with #)
 * and uses the dedicated passport ready template with its specific requirements,
 * or uses the general services template for all other government services.
 */
export function generateWhatsAppReadyMessage(
  inv: Invoice,
  services: Service[],
  settings: AppSettings
): { message: string; isPassport: boolean } {
  const isPassport = invoiceHasPassportService(inv, services);
  
  // Pick the configured template or fallback to dedicated default
  const template = isPassport 
    ? (settings.readyPassportMessage?.trim() || DEFAULT_READY_PASSPORT_MESSAGE)
    : (settings.readyMessage?.trim() || DEFAULT_READY_GENERAL_MESSAGE);

  const customerNames = inv.customers.length > 1
    ? inv.customers.map(c => c.arabicName).join(" و ")
    : (inv.customers[0]?.arabicName || "");

  const servicesText = inv.customers.map(c => {
    const sList = c.services.map(s => {
      const matched = services.find(srv => srv.name === s.serviceId || srv.id === s.serviceId);
      return matched?.name || s.serviceId;
    }).join(", ");
    return inv.customers.length > 1 ? `${c.arabicName}: (${sList})` : sList;
  }).join(" | ");

  const uniqueDeliveryInstructions = Array.from(
    new Set(
      inv.customers
        .flatMap((c) => c.services)
        .map((s) => {
          const matched = services.find((srv) => srv.name === s.serviceId || srv.id === s.serviceId);
          return matched?.instructions?.trim() || "";
        })
        .filter(Boolean)
    )
  ).join(" | ");

  const contact = (settings.contactPhone || "").trim();
  const header = (settings.headerText || "مكتب مزايا للجوازات").trim();
  const subHeader = (settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية").trim();

  let msg = template
    .replace(/{اسم_المكتب}/g, header)
    .replace(/{الترويسة_الفرعية}/g, subHeader)
    .replace(/{اسم_العميل}/g, customerNames)
    .replace(/{رقم_الفاتورة}/g, inv.invoiceId.toString())
    .replace(/{رقم_الارشيف}/g, inv.archiveDrawer || "درج الحفظ المخصص")
    .replace(/{الخدمات}/g, servicesText)
    .replace(/{تعليمات_التسليم}/g, uniqueDeliveryInstructions || "برجاء إحضار أصل البطاقة الشخصية سارية وأصل الفاتورة")
    .replace(/{هاتف_التواصل}/g, contact)
    .replace(/{رقم_التواصل}/g, contact)
    .replace(/{فاصل}/g, WHATSAPP_DIVIDER);

  msg = msg.replace(/\n{3,}/g, "\n\n");
  return { message: msg, isPassport };
}

/**
 * Generates the first WhatsApp welcome message sent to the customer.
 * Directly formats the message to match the contents and layout of the printed thermal invoice,
 * ensuring all customers in the family and their individual services are completely included.
 * Allows full customization from the system settings page while preserving live data substitution.
 */
export function generateWhatsAppWelcomeMessage(
  inv: Invoice, 
  services: Service[], 
  settings: AppSettings
): string {
  if (!inv || !inv.customers || inv.customers.length === 0) return "";

  // The pristine receipt message contains all printed invoice elements for all customers
  const receiptMessage = buildReceiptFormattedWhatsAppMessage(inv, services, settings);

  // Detect whether the invoice contains passport services starting with # or ##
  const isPassport = invoiceHasPassportService(inv, services);
  const passportWelcomeTemplate = settings.welcomePassportMessage?.trim();
  const generalWelcomeTemplate = settings.welcomeMessage?.trim();
  const userTemplate = isPassport
    ? (passportWelcomeTemplate || generalWelcomeTemplate)
    : generalWelcomeTemplate;

  // If user has not entered a template or specifically wants the pristine full receipt
  if (!userTemplate || userTemplate === "{محتوى_الفاتورة}") {
    return receiptMessage;
  }

  // The customer & services detailed block matching ThermalReceipt (all family members)
  const detailsBlock = buildCustomersAndServicesWhatsAppBlock(inv, services, settings);

  // When there are multiple customers in the family, represent all of them
  const arabicNames = inv.customers.map((c, i) => `${i + 1}. ${c.arabicName}`).join(" | ");
  const simpleArabicNames = inv.customers.length > 1
    ? inv.customers.map(c => c.arabicName).join(" و ")
    : (inv.customers[0]?.arabicName || "");

  const englishNames = inv.customers
    .map((c) => {
      if (c.englishName && c.englishName.trim() && c.englishName.trim() !== "N/A") {
        const val = c.englishName.trim();
        return /[\u0600-\u06FF]/.test(val) ? val : val.toUpperCase();
      }
      if (c.englishNameOption === "previous") return "نفس ترجمة الجواز السابق";
      if (c.englishNameOption === "different_from_previous") return "الترجمة مختلفة عن الجواز السابق";
      if (c.englishNameOption === "client_authorization") return "من واقع تفويض العميل";
      return "";
    })
    .filter(Boolean)
    .map((val, i) => `${i + 1}. ${val}`)
    .join(" | ");
  const nationalIds = inv.customers
    .filter(c => c.nationalId && c.nationalId.trim())
    .map((c, i) => `${i + 1}. ${c.nationalId}`)
    .join(" | ");
  const professions = inv.customers
    .filter(c => c.profession && c.profession.trim())
    .map((c, i) => `${i + 1}. ${c.profession}`)
    .join(" | ");
  const applicantCapacities = inv.customers
    .filter(c => c.applicantCapacity && c.applicantCapacity.trim())
    .map((c, i) => `${i + 1}. ${c.applicantCapacity}`)
    .join(" | ");
  const simpleCapacities = inv.customers.length > 1
    ? inv.customers.filter(c => c.applicantCapacity && c.applicantCapacity.trim()).map(c => c.applicantCapacity).join(" و ")
    : (inv.customers[0]?.applicantCapacity || "");

  const invBaseDate = inv.date || new Date().toISOString().split("T")[0];
  const invDateDisplay = formatArabicInvoiceDateTime(inv.date);

  const customHolidays = settings.customHolidays || [];
  const includeSaturday = settings.includeSaturdayAsWeekend !== false;
  const allDeliveryDates: string[] = [];
  inv.customers.forEach((c) => {
    const seq = recalculateCustomerServicesDeliveryDates(
      c.services,
      invBaseDate,
      services,
      customHolidays,
      includeSaturday
    );
    seq.forEach((s) => {
      if (s.deliveryDate && !allDeliveryDates.includes(s.deliveryDate)) {
        allDeliveryDates.push(s.deliveryDate);
      }
    });
  });
  const maxDeliveryDate = allDeliveryDates.length > 0 ? [...allDeliveryDates].sort().reverse()[0] : "";
  const maxDeliveryDayName = maxDeliveryDate ? getArabicDayName(maxDeliveryDate) : "";
  const deliveryDisplay = maxDeliveryDate 
    ? `${maxDeliveryDayName ? maxDeliveryDayName + " " : ""}${maxDeliveryDate} (أيام عمل رسمية)` 
    : "حسب المواعيد الرسمية";

  // Individual instructions for services
  const instructionsList: string[] = [];
  inv.customers.forEach(c => {
    c.services.forEach(s => {
      const matched = services.find(srv => srv.name === s.serviceId || srv.id === s.serviceId);
      const inst = matched?.instructions?.trim() || s.notes?.trim();
      if (inst && !instructionsList.includes(inst)) {
        instructionsList.push(inst);
      }
    });
  });
  const serviceInstructionsBody = instructionsList.length > 0 
    ? instructionsList.join("\n") 
    : "يرجى إحضار أصل بطاقة الرقم القومي سارية للمطابقة عند الاستلام.";

  const statusText = inv.status === "NEW" 
    ? "جديدة" 
    : inv.status === "READY" 
      ? `جاهزة للتسليم (درج: ${inv.archiveDrawer || 'N/A'})` 
      : "تم التسليم";

  const footerTextDisplay = settings.footerText && settings.footerText.trim()
    ? settings.footerText.trim()
    : "شكراً لكم على ثقتكم الغالية بـ مكتب مزايا للجوازات.";

  const contact = (settings.contactPhone || "").trim();

  let formatted = userTemplate
    .replace(/{محتوى_الفاتورة}/g, receiptMessage)
    .replace(/{تفاصيل_الفاتورة}/g, detailsBlock)
    .replace(/{اسم_المكتب}/g, settings.headerText || "مكتب مزايا للجوازات")
    .replace(/{الترويسة_الفرعية}/g, settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية")
    .replace(/{الموظف}/g, inv.employeeName || "الموظف المسؤول")
    .replace(/{حالة_الفاتورة}/g, statusText)
    .replace(/{فاصل}/g, WHATSAPP_DIVIDER)
    .replace(/{اسم_العميل}/g, simpleArabicNames)
    .replace(/{الاسم}/g, simpleArabicNames)
    .replace(/{اسماء_العملاء}/g, arabicNames)
    .replace(/{الاسم_الانجليزي}/g, englishNames ? `🔤 *بالإنجليزي:* ${englishNames}` : "")
    .replace(/{الرقم_القومي}/g, nationalIds)
    .replace(/{رقم_القومي}/g, nationalIds)
    .replace(/{المهنة}/g, professions)
    .replace(/{صفة_مقدم_الطلب}/g, simpleCapacities)
    .replace(/{صفة_المقدم}/g, simpleCapacities)
    .replace(/{صفات_مقدمي_الطلبات}/g, applicantCapacities)
    .replace(/{الخدمات}/g, detailsBlock)
    .replace(/{الخدمة_المختارة}/g, detailsBlock)
    .replace(/{تعليمات_الاستلام}/g, serviceInstructionsBody)
    .replace(/{تعليمات_الخدمة}/g, serviceInstructionsBody)
    .replace(/{السعر}/g, inv.totalAmount.toFixed(2))
    .replace(/{المبلغ_الاجمالي}/g, `${inv.totalAmount.toFixed(2)} ج.م`)
    .replace(/{الاجمالي}/g, `${inv.totalAmount.toFixed(2)} ج.م`)
    .replace(/{التكلفة}/g, `• إجمالي الفاتورة: ${inv.totalAmount.toFixed(2)} ج.م`)
    .replace(/{تاريخ_اليوم}/g, invDateDisplay)
    .replace(/{تاريخ_الفاتورة}/g, invDateDisplay)
    .replace(/{موعد_التسليم}/g, deliveryDisplay)
    .replace(/{الميعاد_النهائي}/g, deliveryDisplay)
    .replace(/{الخاتمة}/g, footerTextDisplay)
    .replace(/{رقم_الفاتورة}/g, inv.invoiceId.toString())
    .replace(/{هاتف_التواصل}/g, contact)
    .replace(/{رقم_التواصل}/g, contact);

  // If the user's custom template omitted the full details block and receipt block,
  // append it so that customer and pricing breakdown is never completely omitted
  if (
    !userTemplate.includes("{تفاصيل_الفاتورة}") && 
    !userTemplate.includes("{محتوى_الفاتورة}") && 
    !userTemplate.includes("{الخدمات}") && 
    !formatted.includes(detailsBlock)
  ) {
    formatted = `${formatted}\n\n${WHATSAPP_DIVIDER}\n\n${detailsBlock}`;
  }

  formatted = formatted.replace(/\n{3,}/g, "\n\n");
  return formatted;
}

/**
 * Converts Arabic/Persian digits to Western digits and normalizes phone numbers to E.164 (+2010...).
 */
export function normalizePhoneToE164(rawPhone: string): string {
  const western = String(rawPhone || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .trim();

  if (!western) return "";

  const hadPlus = western.startsWith("+");
  let digits = western.replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) {
    digits = digits.slice(2);
    return `+${digits}`;
  }

  if (hadPlus) {
    return `+${digits}`;
  }

  // Egyptian local mobile format: 01xxxxxxxxx (11 digits) -> +201xxxxxxxxx
  if (digits.startsWith("0") && digits.length === 11) {
    return `+2${digits}`;
  }

  // Egyptian mobile without leading 0: 1xxxxxxxxx (10 digits) -> +201xxxxxxxxx
  if (digits.length === 10 && digits.startsWith("1")) {
    return `+20${digits}`;
  }

  // Already has Egypt country code 20 without +
  if (digits.startsWith("20") && digits.length === 12) {
    return `+${digits}`;
  }

  return `+${digits}`;
}

/**
 * Normalizes phone number to standard international WhatsApp link format.
 */
export function getWhatsAppUrl(phone: string, text: string): string {
  const e164 = normalizePhoneToE164(phone);
  const cleanPhone = e164.replace(/^\+/, "");
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
}

export const RECOMMENDED_FIRST_CONTACT_META_TEMPLATE_TEXT = `مرحباً أ/ {{1}}، معكم {{2}}.
نود التواصل معكم بخصوص {{3}}.
يُرجى الرد على هذه الرسالة لفتح المحادثة والمتابعة معكم فوراً.`;

export const RECOMMENDED_FIRST_CONTACT_META_TEMPLATE_PARAMS: { key: string; value: string }[] = [
  { key: "1", value: "{اسم_العميل}" },
  { key: "2", value: "{اسم_المكتب}" },
  { key: "3", value: "{موضوع_المراسلة}" },
];

export const RECOMMENDED_UNIFIED_META_TEMPLATE_TEXT = `مرحباً أ/ {{1}}، تم تسجيل فاتورتك رقم #{{2}} لدى {{3}}.
📋 تفاصيل المعاملة: {{4}}
📅 موعد الاستلام المتوقع: {{5}}
💰 الإجمالي: {{6}}
لمراجعة البيانات أو لأي استفسار، يُرجى الرد على هذه الرسالة.`;

export const RECOMMENDED_UNIFIED_META_TEMPLATE_PARAMS: { key: string; value: string }[] = [
  { key: "1", value: "{اسم_العميل}" },
  { key: "2", value: "{رقم_الفاتورة}" },
  { key: "3", value: "{اسم_المكتب}" },
  { key: "4", value: "{تفاصيل_المعاملة_المختصرة}" },
  { key: "5", value: "{موعد_التسليم}" },
  { key: "6", value: "{السعر}" },
];

export const RECOMMENDED_WELCOME_PASSPORT_META_TEMPLATE_TEXT = `مرحباً أ/ {{1}}، تم تسجيل معاملة جواز السفر الخاصة بكم بالفاتورة رقم #{{2}} لدى {{3}}.
🛂 تفاصيل طلب الجواز: {{4}}
📅 موعد الاستلام المتوقع: {{5}}
💰 الإجمالي: {{6}}
يرجى مراجعة الاسم الإنجليزي والبيانات وإبلاغنا فوراً في حال وجود أي تعديل.`;

export const RECOMMENDED_WELCOME_PASSPORT_META_TEMPLATE_PARAMS: { key: string; value: string }[] = [
  { key: "1", value: "{اسم_العميل}" },
  { key: "2", value: "{رقم_الفاتورة}" },
  { key: "3", value: "{اسم_المكتب}" },
  { key: "4", value: "{تفاصيل_المعاملة_المختصرة}" },
  { key: "5", value: "{موعد_التسليم}" },
  { key: "6", value: "{السعر}" },
];

export const RECOMMENDED_READY_PASSPORT_META_TEMPLATE_TEXT = `مرحباً أ/ {{1}}، نفيدكم بأن جواز السفر الخاص بكم بالفاتورة رقم #{{2}} جاهز للتسليم الآن لدى {{3}}.
🛂 الخدمات: {{4}}
🗄️ مكان الحفظ: درج رقم ({{5}})
📋 تعليمات استلام الجواز: {{6}}
⚠️ يرجى إحضار أصل بطاقة الرقم القومي سارية، جواز السفر السابق للتخريم (إن وجد)، وأصل الفاتورة، وحضور صاحب الشأن أو صاحب الصفة القانونية.`;

export const RECOMMENDED_READY_PASSPORT_META_TEMPLATE_PARAMS: { key: string; value: string }[] = [
  { key: "1", value: "{اسم_العميل}" },
  { key: "2", value: "{رقم_الفاتورة}" },
  { key: "3", value: "{اسم_المكتب}" },
  { key: "4", value: "{الخدمات}" },
  { key: "5", value: "{رقم_الارشيف}" },
  { key: "6", value: "{تعليمات_التسليم}" },
];

export const RECOMMENDED_PARTIAL_READY_META_TEMPLATE_TEXT = `مرحباً أ/ {{1}}، نفيدكم بأنه تم إنجاز خدمة ({{2}}) من فاتورتكم رقم #{{3}} لدى {{4}} بتاريخ {{5}}.
⏳ الخدمات المتبقية قيد التنفيذ: {{6}}.
📝 ملاحظة: {{7}}.
سنقوم بإشعاركم فور الانتهاء من باقي المعاملات.`;

export const RECOMMENDED_PARTIAL_READY_META_TEMPLATE_PARAMS: { key: string; value: string }[] = [
  { key: "1", value: "{اسم_العميل}" },
  { key: "2", value: "{الخدمة_المنجزة}" },
  { key: "3", value: "{رقم_الفاتورة}" },
  { key: "4", value: "{اسم_المكتب}" },
  { key: "5", value: "{تاريخ_الانجاز}" },
  { key: "6", value: "{الخدمات_المتبقية}" },
  { key: "7", value: "{ملاحظة_التنفيذ}" },
];

export const RECOMMENDED_REMINDER_META_TEMPLATE_TEXT = `مرحباً أ/ {{1}}، نذكّركم بموعد استلام معاملتكم ({{2}}) الخاصة بالفاتورة رقم #{{3}} لدى {{4}}.
📅 موعد التسليم: {{5}} ({{6}}).
📋 تعليمات الاستلام: {{7}}.
للاستفسار يُرجى الرد على هذه الرسالة.`;

export const RECOMMENDED_REMINDER_META_TEMPLATE_PARAMS: { key: string; value: string }[] = [
  { key: "1", value: "{اسم_العميل}" },
  { key: "2", value: "{الخدمات_المستحقة}" },
  { key: "3", value: "{رقم_الفاتورة}" },
  { key: "4", value: "{اسم_المكتب}" },
  { key: "5", value: "{تاريخ_الموعد}" },
  { key: "6", value: "{حالة_الموعد}" },
  { key: "7", value: "{تعليمات_التسليم}" },
];

export const MOJEEB_TEMPLATE_PLACEHOLDERS: { token: string; label: string }[] = [
  { token: "{موضوع_المراسلة}", label: "💬 موضوع بدء المحادثة (أول مرة)" },
  { token: "{تفاصيل_المعاملة_المختصرة}", label: "⭐ تفاصيل المعاملة الموحدة (الخدمات + الجوازات + تعليمات التسليم)" },
  { token: "{اسم_العميل}", label: "اسم العميل" },
  { token: "{رقم_الفاتورة}", label: "رقم الفاتورة" },
  { token: "{الخدمة_المنجزة}", label: "✅ الخدمة المنجزة (إشعار جزئي)" },
  { token: "{تاريخ_الانجاز}", label: "📅 تاريخ إنجاز الخدمة (إشعار جزئي)" },
  { token: "{الخدمات_المتبقية}", label: "⏳ الخدمات المتبقية قيد التنفيذ (إشعار جزئي)" },
  { token: "{الخدمات_المنجزة}", label: "📋 جميع الخدمات المنجزة حتى الآن" },
  { token: "{نسبة_الانجاز}", label: "📊 عدد الخدمات المنجزة (مثال: 1 من 3)" },
  { token: "{ملاحظة_التنفيذ}", label: "📝 ملاحظة التنفيذ (إشعار جزئي)" },
  { token: "{تاريخ_الموعد}", label: "⏰ تاريخ موعد التسليم (تذكير موعد)" },
  { token: "{يوم_الموعد}", label: "🗓️ يوم الموعد بالعربي (تذكير موعد)" },
  { token: "{حالة_الموعد}", label: "🔔 حالة الموعد: اليوم/غداً/متبقي/متأخر (تذكير موعد)" },
  { token: "{الخدمات_المستحقة}", label: "📌 الخدمات المستحقة في هذا الموعد (تذكير موعد)" },
  { token: "{الخدمات}", label: "كل الخدمات بالفاتورة" },
  { token: "{تعليمات_التسليم}", label: "تعليمات تسليم الخدمة" },
  { token: "{موعد_التسليم}", label: "موعد التسليم" },
  { token: "{السعر}", label: "الإجمالي" },
  { token: "{الاسم_الانجليزي}", label: "الاسم الإنجليزي" },
  { token: "{المهنة}", label: "المهنة" },
  { token: "{صفة_مقدم_الطلب}", label: "صفة مقدم الطلب" },
  { token: "{الرقم_القومي}", label: "الرقم القومي" },
  { token: "{رقم_الارشيف}", label: "درج الأرشيف" },
  { token: "{اسم_المكتب}", label: "اسم المكتب" },
  { token: "{هاتف_التواصل}", label: "هاتف المكتب" },
  { token: "{تاريخ_اليوم}", label: "تاريخ ووقت الفاتورة (يوم/تاريخ/وقت)" },
  { token: "{الموظف}", label: "الموظف" },
];

/**
 * Meta WhatsApp Template parameter values cannot contain newlines, tabs, or >4 consecutive spaces,
 * and Meta rejects empty parameter strings. This normalizes values safely into a clean single-line string.
 */
export function sanitizeMetaTemplateParamValue(value: string, maxLength: number = 700): string {
  let clean = String(value ?? "")
    .replace(/\r?\n+/g, " - ")
    .replace(/\t+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();

  if (maxLength > 10 && clean.length > maxLength) {
    clean = `${clean.slice(0, maxLength - 3).trim()}...`;
  }
  return clean;
}

export function applyTemplateVariables(rawTemplate: string, variables: Record<string, string>): string {
  let out = String(rawTemplate ?? "");
  for (const [token, val] of Object.entries(variables)) {
    out = out.split(token).join(val ?? "");
  }
  return out;
}

/**
 * Solution 1 (Smart Unified Parameter):
 * Builds a single-line, Meta-compliant summary containing ALL customers, ALL services
 * (with quantities, fines, and individual delivery dates when multiple), plus passport-specific
 * metadata (English name, profession, applicant capacity, national ID) whenever present.
 */
export function buildCompactTransactionDetailsForTemplate(
  inv: Invoice,
  services: Service[],
  settings: AppSettings,
  extra?: {
    customerName?: string;
    servicesSummary?: string;
    executionNote?: string;
  }
): string {
  const customHolidays = settings.customHolidays || [];
  const includeSaturday = settings.includeSaturdayAsWeekend !== false;
  const invoiceBaseDate = inv.date || new Date().toISOString().split("T")[0];
  const customers = Array.isArray(inv.customers) ? inv.customers : [];

  if (customers.length === 0) {
    return sanitizeMetaTemplateParamValue(extra?.servicesSummary || "معاملة مسجلة", 780) || "-";
  }

  const isMultiCustomer = customers.length > 1;
  const customerSegments: string[] = [];
  const uniqueInstructions: { serviceName: string; text: string }[] = [];
  const seenInstructionTexts = new Set<string>();

  customers.forEach((cust, cIdx) => {
    const seqServices = recalculateCustomerServicesDeliveryDates(
      cust.services || [],
      invoiceBaseDate,
      services,
      customHolidays,
      includeSaturday
    );

    const hasMultipleServicesForCustomer = seqServices.length > 1;
    const serviceParts = seqServices.map((s) => {
      const matched = services.find((srv) => srv.id === s.serviceId || srv.name === s.serviceId);
      const rawName = matched?.name || s.serviceId || "";
      const cleanName = rawName.replace(/^#+\s*/, "").trim() || rawName;

      const instrText = matched?.instructions ? matched.instructions.trim() : "";
      if (instrText && !seenInstructionTexts.has(instrText)) {
        seenInstructionTexts.add(instrText);
        uniqueInstructions.push({ serviceName: cleanName, text: instrText });
      }

      const tags: string[] = [];
      if (s.quantity > 1) tags.push(`×${s.quantity}`);
      if (s.fineAmount && s.fineAmount > 0) tags.push(`غرامة ${s.fineAmount} ج.م`);
      if (hasMultipleServicesForCustomer && s.deliveryDate) tags.push(`تسليم ${s.deliveryDate}`);

      return tags.length > 0 ? `${cleanName} (${tags.join("، ")})` : cleanName;
    });

    const detailsParts: string[] = [];
    const servicesLine = serviceParts.length > 0
      ? serviceParts.join(" + ")
      : (extra?.servicesSummary || "");

    if (servicesLine) {
      detailsParts.push(servicesLine);
    }

    const compactEnChoice =
      cust.englishName && cust.englishName.trim() && cust.englishName.trim() !== "N/A"
        ? cust.englishName.trim()
        : cust.englishNameOption === "previous"
          ? "نفس ترجمة الجواز السابق"
          : cust.englishNameOption === "different_from_previous"
            ? "الترجمة مختلفة عن الجواز السابق"
            : cust.englishNameOption === "client_authorization"
              ? "من واقع تفويض العميل"
              : "";
    if (compactEnChoice) {
      detailsParts.push(
        /[\u0600-\u06FF]/.test(compactEnChoice)
          ? `الترجمة: ${compactEnChoice}`
          : `EN: ${compactEnChoice}`
      );
    }
    if (cust.profession && cust.profession.trim()) {
      detailsParts.push(`المهنة: ${cust.profession.trim()}`);
    }
    if (cust.applicantCapacity && cust.applicantCapacity.trim()) {
      detailsParts.push(`الصفة: ${cust.applicantCapacity.trim()}`);
    }
    if (cust.nationalId && cust.nationalId.trim()) {
      detailsParts.push(`قومي: ${cust.nationalId.trim()}`);
    }

    const joinedDetails = detailsParts.join(" - ");
    if (isMultiCustomer) {
      customerSegments.push(`(${cIdx + 1}) ${cust.arabicName}: ${joinedDetails}`);
    } else {
      customerSegments.push(joinedDetails);
    }
  });

  if (uniqueInstructions.length === 1) {
    customerSegments.push(`تعليمات التسليم: ${uniqueInstructions[0].text}`);
  } else if (uniqueInstructions.length > 1) {
    const combinedInstr = uniqueInstructions
      .map((item) => `(${item.serviceName}): ${item.text}`)
      .join(" | ");
    customerSegments.push(`تعليمات التسليم: ${combinedInstr}`);
  }

  if (extra?.executionNote && extra.executionNote.trim()) {
    customerSegments.push(`ملاحظة: ${extra.executionNote.trim()}`);
  }

  return sanitizeMetaTemplateParamValue(customerSegments.join(" | "), 780) || "-";
}

export function buildInvoiceTemplateVariables(
  inv: Invoice,
  services: Service[],
  settings: AppSettings,
  extra?: {
    customerName?: string;
    servicesSummary?: string;
    deliveryDate?: string;
    executionNote?: string;
    fullMessage?: string;
    completedServiceName?: string;
    completedAt?: string;
    remainingServices?: string;
    completedCustomerIdx?: number;
    completedServiceIdx?: number;
    dueServicesSummary?: string;
    reminderStatusLabel?: string;
  }
): Record<string, string> {
  const header = (settings.headerText || "مكتب مزايا للجوازات").trim();
  const subHeader = (settings.subHeaderText !== undefined ? settings.subHeaderText : "جوازات طنطا والمعاملات الحكومية").trim();
  const contact = (settings.contactPhone || "").trim();
  const customHolidays = settings.customHolidays || [];
  const includeSaturday = settings.includeSaturdayAsWeekend !== false;
  const invoiceBaseDate = inv.date || new Date().toISOString().split("T")[0];

  const allDeliveryDates: string[] = [];
  const allServicesSummary: string[] = [];
  const completedServicesSummary: string[] = [];
  const remainingServicesSummary: string[] = [];
  let totalServicesCount = 0;
  let lastCompletedName = "";
  let lastCompletedDate = "";

  const englishNames: string[] = [];
  const professions: string[] = [];
  const capacities: string[] = [];
  const nationalIds: string[] = [];
  const uniqueDeliveryInstructions: string[] = [];
  const seenInstr = new Set<string>();
  const isMultiCustomer = (inv.customers || []).length > 1;

  (inv.customers || []).forEach((cust, cIdx) => {
    const resolvedTemplateEn =
      cust.englishName?.trim() && cust.englishName.trim() !== "N/A"
        ? cust.englishName.trim()
        : cust.englishNameOption === "previous"
          ? "نفس ترجمة الجواز السابق"
          : cust.englishNameOption === "different_from_previous"
            ? "الترجمة مختلفة عن الجواز السابق"
            : cust.englishNameOption === "client_authorization"
              ? "من واقع تفويض العميل"
              : "";
    if (resolvedTemplateEn) englishNames.push(resolvedTemplateEn);
    if (cust.profession?.trim()) professions.push(cust.profession.trim());
    if (cust.applicantCapacity?.trim()) capacities.push(cust.applicantCapacity.trim());
    if (cust.nationalId?.trim()) nationalIds.push(cust.nationalId.trim());

    const seqServices = recalculateCustomerServicesDeliveryDates(
      cust.services || [],
      invoiceBaseDate,
      services,
      customHolidays,
      includeSaturday
    );
    seqServices.forEach((s, sIdx) => {
      totalServicesCount += 1;
      const matched = services.find((srv) => srv.id === s.serviceId || srv.name === s.serviceId);
      const rawName = matched?.name || s.serviceId;
      const srvName = rawName.replace(/^#+\s*/, "").trim() || rawName;
      const labelWithQty = s.quantity > 1 ? `${srvName} (×${s.quantity})` : srvName;
      allServicesSummary.push(labelWithQty);

      const custPrefix = isMultiCustomer ? `${cust.arabicName}: ` : "";
      const isTargetedService =
        extra?.completedCustomerIdx !== undefined &&
        extra?.completedServiceIdx !== undefined &&
        cIdx === extra.completedCustomerIdx &&
        sIdx === extra.completedServiceIdx;

      if (isTargetedService || s.completed) {
        completedServicesSummary.push(`${custPrefix}${labelWithQty}`);
        lastCompletedName = srvName;
        if (s.completedAt) lastCompletedDate = s.completedAt;
      } else {
        remainingServicesSummary.push(`${custPrefix}${labelWithQty}`);
      }

      if (s.deliveryDate && !allDeliveryDates.includes(s.deliveryDate)) {
        allDeliveryDates.push(s.deliveryDate);
      }
      const instr = matched?.instructions?.trim();
      if (instr && !seenInstr.has(instr)) {
        seenInstr.add(instr);
        uniqueDeliveryInstructions.push(instr);
      }
    });
  });

  const maxDeliveryDate = extra?.deliveryDate || (allDeliveryDates.length > 0 ? allDeliveryDates.sort().reverse()[0] : "");
  const maxDayName = maxDeliveryDate ? getArabicDayName(maxDeliveryDate) : "";
  const formattedDelivery = maxDeliveryDate
    ? `${maxDayName ? maxDayName + " " : ""}${maxDeliveryDate}`
    : "حسب جهة الإصدار";
  const reminderStatusText = extra?.reminderStatusLabel?.trim() || computeReminderStatusLabel(maxDeliveryDate);
  const dueServicesText = extra?.dueServicesSummary?.trim() || extra?.servicesSummary?.trim() || allServicesSummary.join(" + ") || "-";

  const rawCompletedDate = (extra?.completedAt || lastCompletedDate || "").trim();
  const completedDayName = rawCompletedDate && /^\d{4}-\d{2}-\d{2}$/.test(rawCompletedDate)
    ? getArabicDayName(rawCompletedDate)
    : "";
  const formattedCompletedDate = rawCompletedDate
    ? `${completedDayName ? completedDayName + " " : ""}${rawCompletedDate}`
    : formatArabicInvoiceDateTime(new Date());

  const resolvedCompletedService = (extra?.completedServiceName || lastCompletedName || extra?.servicesSummary || "")
    .replace(/^#+\s*/, "")
    .trim() || "-";

  const resolvedRemainingServices =
    extra?.remainingServices?.trim() ||
    (remainingServicesSummary.length > 0
      ? remainingServicesSummary.join(" + ")
      : "تم إنجاز كافة الخدمات");

  const resolvedCompletedServicesAll =
    completedServicesSummary.length > 0
      ? completedServicesSummary.join(" + ")
      : resolvedCompletedService;

  const progressSummary =
    totalServicesCount > 0
      ? `${completedServicesSummary.length} من ${totalServicesCount}`
      : "-";

  const customerNames = extra?.customerName || (
    inv.customers.length > 1
      ? inv.customers.map((c) => c.arabicName).join(" و ")
      : (inv.customers[0]?.arabicName || "عميلنا العزيز")
  );

  const invoiceDateFormatted = formatArabicInvoiceDateTime(inv.date);

  const statusText =
    inv.status === "NEW"
      ? "جديدة"
      : inv.status === "READY"
        ? `جاهزة للتسليم (درج: ${inv.archiveDrawer || "N/A"})`
        : "تم التسليم";

  const compactTransactionDetails = buildCompactTransactionDetailsForTemplate(inv, services, settings, extra);

  return {
    "{تفاصيل_المعاملة_المختصرة}": compactTransactionDetails,
    "{اسم_المكتب}": header,
    "{الترويسة_الفرعية}": subHeader,
    "{اسم_العميل}": customerNames,
    "{رقم_الفاتورة}": String(inv.invoiceId ?? ""),
    "{تاريخ_اليوم}": invoiceDateFormatted,
    "{تاريخ_الفاتورة}": invoiceDateFormatted,
    "{الموظف}": inv.employeeName || "-",
    "{حالة_الفاتورة}": statusText,
    "{الخدمة_المنجزة}": resolvedCompletedService,
    "{تاريخ_الانجاز}": formattedCompletedDate,
    "{الخدمات_المتبقية}": resolvedRemainingServices,
    "{الخدمات_المنجزة}": resolvedCompletedServicesAll,
    "{نسبة_الانجاز}": progressSummary,
    "{تاريخ_الموعد}": formattedDelivery,
    "{يوم_الموعد}": maxDayName || "-",
    "{حالة_الموعد}": reminderStatusText,
    "{الخدمات_المستحقة}": dueServicesText,
    "{الخدمات}": extra?.servicesSummary || allServicesSummary.join(" + ") || "-",
    "{تعليمات_التسليم}": uniqueDeliveryInstructions.join(" | ") || "برجاء إحضار أصل الفاتورة والبطاقة الشخصية سارية",
    "{موعد_التسليم}": formattedDelivery,
    "{السعر}": `${Number(inv.totalAmount || 0).toFixed(2)} ج.م`,
    "{رقم_الارشيف}": inv.archiveDrawer || "درج الحفظ المخصص",
    "{هاتف_التواصل}": contact || "-",
    "{رقم_التواصل}": contact || "-",
    "{الاسم_الانجليزي}": englishNames.join(" | ") || "-",
    "{المهنة}": professions.join(" | ") || "-",
    "{صفة_مقدم_الطلب}": capacities.join(" | ") || "-",
    "{الرقم_القومي}": nationalIds.join(" | ") || "-",
    "{ملاحظة_التنفيذ}": extra?.executionNote?.trim() || "جاري استكمال باقي المعاملات",
    "{الرسالة_الكاملة}": extra?.fullMessage || "-",
  };
}

export function resolveMojeebTemplatePayload(
  config: MojeebTemplateConfig,
  variables: Record<string, string>
): {
  name: string;
  language: string;
  parameters?: Record<string, string>;
  header_parameters?: Record<string, string>;
  header_media_url?: string;
  buttons?: MojeebTemplateButtonInput[];
} {
  const parameters: Record<string, string> = {};
  if (Array.isArray(config.parameters)) {
    for (const p of config.parameters) {
      const k = String(p.key || "").trim();
      if (!k) continue;
      const sanitized = sanitizeMetaTemplateParamValue(applyTemplateVariables(p.value || "", variables), 780);
      parameters[k] = sanitized || "-";
    }
  }

  let header_parameters: Record<string, string> | undefined;
  const hKey = String(config.headerParameterKey || "").trim();
  if (hKey) {
    const sanitizedHeader = sanitizeMetaTemplateParamValue(applyTemplateVariables(config.headerParameterValue || "", variables), 60);
    header_parameters = {
      [hKey]: sanitizedHeader || "-",
    };
  }

  const resolvedHeaderMediaUrl = config.headerMediaUrl
    ? applyTemplateVariables(config.headerMediaUrl, variables).trim()
    : "";

  const buttons: MojeebTemplateButtonInput[] = [];
  if (Array.isArray(config.buttons)) {
    for (const btn of config.buttons) {
      const resolvedVal = sanitizeMetaTemplateParamValue(applyTemplateVariables(btn.value || "", variables), 200);
      if (!resolvedVal) continue;
      const entry: MojeebTemplateButtonInput = { index: Number(btn.index) || 0 };
      if (btn.type === "url_suffix") entry.url_suffix = resolvedVal;
      else if (btn.type === "otp_code") entry.otp_code = resolvedVal;
      else if (btn.type === "quick_reply_payload") entry.quick_reply_payload = resolvedVal;
      else if (btn.type === "coupon_code") entry.coupon_code = resolvedVal;
      buttons.push(entry);
    }
  }

  return {
    name: config.name.trim(),
    language: config.language.trim(),
    ...(Object.keys(parameters).length > 0 ? { parameters } : {}),
    ...(header_parameters ? { header_parameters } : {}),
    ...(resolvedHeaderMediaUrl ? { header_media_url: resolvedHeaderMediaUrl } : {}),
    ...(buttons.length > 0 ? { buttons } : {}),
  };
}

export interface SmartWhatsAppDispatchResult extends MojeebSendResponse {
  dispatchMode: "template" | "text";
  templateName?: string;
}

/**
 * Automatically sends via Mojeeb Approved Template API (POST /v1/whatsapp/templates)
 * when an approved template is enabled for the scenario (ideal for first-time contacts & outside Meta's 24h window).
 * Otherwise falls back to Mojeeb Free-Form Message API (POST /v1/whatsapp/messages).
 */
export async function dispatchWhatsAppViaMojeebSmart(params: {
  scenario: MojeebTemplateScenario;
  settings: AppSettings;
  to?: string;
  recipientUsername?: string;
  freeTextBody: string;
  variables: Record<string, string>;
  idempotencyKey?: string;
}): Promise<SmartWhatsAppDispatchResult> {
  const { scenario, settings, to, recipientUsername, freeTextBody, variables, idempotencyKey } = params;
  const directTplConfig = settings.mojeebTemplates?.[scenario];
  const isDirectEnabled = Boolean(
    directTplConfig && directTplConfig.enabled && directTplConfig.name?.trim() && directTplConfig.language?.trim()
  );
  // If passport-specific approved template is not configured/enabled yet, gracefully fall back to the general equivalent
  const fallbackTplConfig =
    !isDirectEnabled && scenario === "welcomePassport"
      ? settings.mojeebTemplates?.welcome
      : !isDirectEnabled && scenario === "readyPassport"
        ? settings.mojeebTemplates?.ready
        : undefined;
  const tplConfig = isDirectEnabled ? directTplConfig : fallbackTplConfig;

  if (tplConfig && tplConfig.enabled && tplConfig.name?.trim() && tplConfig.language?.trim()) {
    const resolvedTemplate = resolveMojeebTemplatePayload(tplConfig, {
      ...variables,
      "{الرسالة_الكاملة}": freeTextBody,
    });
    const res = await sendWhatsAppTemplateViaMojeeb({
      to,
      recipientUsername,
      template: resolvedTemplate,
      idempotencyKey,
    });
    return {
      ...res,
      dispatchMode: "template",
      templateName: resolvedTemplate.name,
    };
  }

  const res = await sendWhatsAppViaMojeeb({
    to,
    recipientUsername,
    body: freeTextBody,
    idempotencyKey,
  });
  return {
    ...res,
    dispatchMode: "text",
  };
}
