export enum InvoiceStatus {
  NEW = "NEW", // Blue
  READY = "READY", // Green
  DELIVERED = "DELIVERED" // Red
}

export interface Service {
  id: string;
  name: string; // اسم الخدمة (e.g., starting with # or ##)
  govPrice: number; // السعر الحكومى
  officeFee: number; // رسوم المكتب
  duration: string; // مدة تنفيذ الخدمة (text)
  instructions: string; // تعليمات التسليم
  deliveryDaysOffset: number; // For automatic delivery date calculation (optional)
  notes: string; // ملاحظات للعميل
  order?: number; // ترتيب ظهور الخدمة (1, 2, 3...)
}

export interface GovernmentFine {
  id: string;
  name: string; // اسم بند الغرامة الحكومية (مثل: غرامة فقد جواز سفر، غرامة تالف، غرامة تأخير...)
  amount: number; // مبلغ الغرامة الافتراضي بالجنيه
  notes?: string; // ملاحظات أو شروط تطبيق الغرامة
}

export type PassportEducationProof =
  | ""
  | "student"
  | "recent_enrollment"
  | "id_card"
  | "previous_passport"
  | "attached_certificate"
  | "commercial_register"
  | "dual_nationality"
  | "five_trips"
  | "valid_residency"
  | "employee_or_retired"
  | "son_gov_employee"
  | "husband_gov_employee"
  | "husband_retired"
  | "husband_qualified"
  | "no_qualification"
  | "not_required_minor";

export type PassportTravelValidity =
  | ""
  | "all_countries"
  | "all_countries_guarantee"
  | "saudi_jordan_only";

export type PassportAbroadBirthProof =
  | ""
  | "birth_certificate"
  | "previous_passport"
  | "not_abroad";

export type PassportMilitaryStatus =
  | ""
  | "in_conscription_age"
  | "not_required"
  | "youth_travel_permit"
  | "not_applicable";

export type PassportMilitaryProof =
  | ""
  | "interior_cert"
  | "defense_cert"
  | "student_enrollment"
  | "egyptian_passport";

export interface PassportCustomerReview {
  gender?: "" | "male" | "female";
  approxAge?: number | null;
  birthYear?: number | null;
  bornAbroad?: boolean;
  educationProof?: PassportEducationProof;
  travelValidity?: PassportTravelValidity;
  abroadBirthProof?: PassportAbroadBirthProof;
  militaryStatus?: PassportMilitaryStatus;
  militaryProof?: PassportMilitaryProof;
}

export interface MilitaryYouthTravelRule {
  birthYear: number; // سنة الميلاد (مثل 2008، 2009 ... 2014)
  travelUntilDate: string; // التاريخ في عبارة "يسمح له بالسفر حتى ..." (مثل "1/9/2027")
}

export interface PassportReviewRulesConfig {
  childMaxAge: number; // من عمر يوم إلى 5 سنوات => المهنة تلقائياً "طفل"
  studentMinAge: number; // بداية سن "طالب" تلقائياً (افتراضي 6)
  studentMaxAge: number; // نهاية سن "طالب" تلقائياً (افتراضي 15) — بعده تترك خانة المهنة فارغة
  educationMinAge: number; // بداية سن طلب مستند الضمان المالي (افتراضي 16 — أكبر من 15 سنة)
  seniorGuaranteeMinAge: number; // بداية سن تخيير العميل بين السعودية والأردن أو ضمان مالي (افتراضي 50)
  guaranteeAmountEgp: number; // قيمة الضمان المالي بالجنيه (افتراضي 450)
  abroadGovCode: string; // كود المحافظة لمواليد الخارج بالرقم القومي (افتراضي "88")
  militaryMinAge: number; // بداية سن التجنيد للذكور (افتراضي 19)
  militaryMaxAge: number; // نهاية سن طلب التجنيد للذكور (افتراضي 84)
  militaryYouthBirthYearFrom: number; // بداية مواليد عبارة السفر المؤقتة (افتراضي 2008)
  militaryYouthBirthYearTo: number; // نهاية مواليد عبارة السفر المؤقتة (افتراضي 2014)
  militaryYouthTravelUntilDate: string; // تاريخ افتراضي احتياطي للسفر
  militaryYouthRules?: MilitaryYouthTravelRule[]; // جدول سنوي دقيق لكل سنة ميلاد وتاريخ "يسمح له بالسفر حتى ..."
}

export interface CustomerInput {
  arabicName: string; // الاسم العربي (Mandatory)
  englishName: string; // الاسم الإنجليزي (أو اختيار الترجمة المسجل على الفاتورة)
  englishNameOption?: "" | "dictionary" | "previous" | "gemini" | "different_from_previous" | "client_authorization"; // خيار الترجمة الإلزامي لخدمات الجوازات (# / ##)
  translationCompleted?: boolean; // هل تم إدخال وحفظ الترجمة الإنجليزية المطلوبة في قسم ترجمة أسماء الجوازات
  nationalId: string; // الرقم القومى (Visible/mandatory if service starts with # or ##)
  birthDate: string; // تاريخ الميلاد (Automatically calculated from National ID)
  phone: string; // رقم الهاتف (Mandatory, validates as Egyptian (11 digits starting with 01) or general)
  profession: string; // المهنة (Mandatory if service starts with # or ##, max 32 chars)
  applicantCapacity?: string; // صفة مقدم الطلب (مثل: بنفسه، الأب، الأم، الزوج...)
  passportReview?: PassportCustomerReview; // مراجعة مستندات الجواز (التعليم، صلاحية السفر، مواليد الخارج 88، التجنيد)
  services: {
    serviceId: string;
    quantity: number;
    price: number; // Total price = (govPrice + (fineAmount || 0) + officeFee) * qty
    deliveryDate: string; // Calculated delivery date
    notes?: string; // ملاحظات أو تعليمات خاصة بالخدمة
    fineName?: string; // اسم الغرامة الحكومية إن وجدت (لخدمات #)
    fineAmount?: number; // مبلغ الغرامة الحكومية للوحدة إن وجد
    fines?: { name: string; amount: number }[]; // قائمة الغرامات الحكومية المتعددة إن وجدت
    completed?: boolean; // هل تم الانتهاء من تنفيذ هذه الخدمة
    completedAt?: string; // تاريخ وتوقيت الانتهاء من تنفيذ هذه الخدمة
    executionNote?: string; // ملاحظات تنفيذ الخدمة (مثل: تأخير بسبب كذا أو مع مندوب كذا)
  }[];
}

export const DEFAULT_APPLICANT_CAPACITIES: string[] = [
  "بنفسه",
  "الأب",
  "الأم",
  "الزوج",
  "الزوجة",
  "الابن",
  "الابنة",
  "الأخ",
  "الأخت",
  "وكيل بموجب توكيل"
];

export interface DeferredPaymentRecord {
  id: string;
  amount: number;
  paidAt: string; // تاريخ ووقت سداد الآجل
  collectedBy: string; // اسم الموظف الذي قام بتحصيل المبلغ الآجل
  notes?: string; // ملاحظات (مثل: نقدي، إنستا باي، فودافون كاش...)
}

export interface Invoice {
  invoiceId: number; // Sequential starting from 100
  date: string; // Creation date (YYYY-MM-DD)
  status: InvoiceStatus;
  archiveDrawer?: string; // رقم درج حفظ الأرشيف (when status is READY or DELIVERED)
  employeeName: string; // The employee who created/modified this
  customers: CustomerInput[];
  totalGov: number;
  totalOffice: number;
  totalAmount: number; // Total invoice amount
  notificationSent?: boolean; // Reminder notification state
  deferredAmount?: number; // إجمالي المبلغ الآجل المسجل على العميل
  deferredPaidAmount?: number; // إجمالي ما تم سداده من المبلغ الآجل
  deferredRemaining?: number; // المبلغ الآجل المتبقي حالياً غير المسدد
  deferredNotes?: string; // ملاحظات الآجل
  deferredRecordedBy?: string; // الموظف الذي سجل المبلغ الآجل
  deferredRecordedAt?: string; // تاريخ تسجيل المبلغ الآجل
  deferredPayments?: DeferredPaymentRecord[]; // سجل دفعات سداد الآجل مع اسم الموظف المحصّل
}

export interface DictionaryItem {
  arabic: string;
  english: string;
  alternatives?: string[]; // مقترحات إضافية محفوظة لنفس الاسم العربي عند كتابته بطريقة إنجليزية مختلفة
}

export interface CollectionClosing {
  id: string;
  closeDate: string;
  closedBy: string;
  revenue: number;
  profit: number;
  cashAmount: number;
  deferredAmount: number;
  notes: string;
}

export interface Employee {
  username: string;
  name: string;
  role: "admin" | "employee";
  password?: string;
  permissions: {
    canCreateInvoices: boolean;
    canEditInvoices: boolean;
    canViewCollection: boolean;
    canManageServices: boolean;
    canViewAmanReport: boolean;
  };
}

export interface HolidayItem {
  date: string; // YYYY-MM-DD
  name: string; // اسم العطلة الرسمية
  originalDate?: string; // التاريخ الأصلي قبل الترحيل بقرار رئيس الوزراء
  shifted?: boolean; // تم ترحيلها بقرار حكومي
}

export type MojeebTemplateScenario = "firstContact" | "welcome" | "welcomePassport" | "ready" | "readyPassport" | "delivered" | "partialReady" | "reminder" | "customerPhoto";

export interface MojeebTemplateParamMapping {
  key: string;
  value: string;
}

export interface MojeebTemplateButtonConfig {
  index: number;
  type: "url_suffix" | "quick_reply_payload" | "coupon_code" | "otp_code";
  value: string;
}

export type MojeebPhotoSendMode = "template" | "free_media";

export interface MojeebTemplateConfig {
  enabled: boolean;
  name: string;
  language: string;
  parameters?: MojeebTemplateParamMapping[];
  headerParameterKey?: string;
  headerParameterValue?: string;
  headerMediaUrl?: string;
  buttons?: MojeebTemplateButtonConfig[];
  photoSendMode?: MojeebPhotoSendMode; // وضع إرسال الصورة الشخصية: قالب معتمد أو رسالة وسائط حرة داخل نافذة 24 ساعة
  freeMediaCaption?: string; // النص المرافق للصورة في وضع الرسالة الحرة (اختياري)
}

export interface MojeebTemplatesSettings {
  firstContact?: MojeebTemplateConfig;
  welcome?: MojeebTemplateConfig;
  welcomePassport?: MojeebTemplateConfig;
  ready?: MojeebTemplateConfig;
  readyPassport?: MojeebTemplateConfig;
  delivered?: MojeebTemplateConfig;
  partialReady?: MojeebTemplateConfig;
  reminder?: MojeebTemplateConfig;
  customerPhoto?: MojeebTemplateConfig;
}

export interface AppSettings {
  headerText: string; // نص مقدمة الفاتورة
  subHeaderText?: string; // السطر الفرعي أسفل ترويسة الفاتورة المطبوعة (مثل: جوازات طنطا والمعاملات الحكومية)
  footerText: string; // خاتمة الفاتورة
  contactPhone?: string; // رقم هاتف التواصل والشكاوى
  firstContactMessage?: string; // قالب رسالة مراسلة العميل لأول مرة (بدء محادثة جديدة)
  instaPayMessage?: string; // نص رسالة الدفع عبر إنستا باي (InstaPay) المحفوظة لإرسالها للعملاء
  welcomeMessage: string; // رسالة ترحيب واستلام الطلب الأولى (لباقي الخدمات)
  welcomePassportMessage?: string; // رسالة ترحيب واستلام الطلب المخصصة لخدمات الجوازات (التي تبدأ بـ # أو ##)
  readyMessage: string; // رسالة جاهز للتسليم (للمعاملات العامة)
  readyPassportMessage?: string; // رسالة جاهز للتسليم الخاصة بمعاملات جوازات السفر (التي تبدأ بـ # أو ##)
  partialReadyMessage?: string; // قالب رسالة الإنجاز الجزئي للخدمات واستكمال باقي المعاملات تباعاً
  reminderMessage?: string; // قالب رسالة تذكير بموعد تسليم المعاملة
  urgentPassportReminderMessage?: string; // قالب رسالة التذكير العاجل المخصص لخدمات الجوازات (#) عبر واتساب
  deliveryMessage: string; // رسالة تم التسليم
  whatsappTemplate?: string; // (ملغي - البديل عنه رسالة الترحيب واستلام الطلب منعاً لتكرار البيانات)
  googleSheetWebhookUrl?: string; // Web App Webhook URL (https://script.google.com/macros/s/.../exec)
  autoSyncWebhook?: boolean; // Automatic background sync on invoice create/edit
  googleSheetId?: string; // Spreadsheet ID for database integration
  googleSheetUrl?: string; // URL for direct access
  googleSheetsConnected?: boolean; // Integration toggle
  potentialCustomersSheetUrl?: string; // رابط ملف جوجل شيت المخصص لجلب العملاء المحتملين
  potentialCustomersSheetName?: string; // اسم ورقة العمل داخل شيت العملاء المحتملين (اختياري)
  customHolidays?: HolidayItem[]; // العطلات الرسمية المخصصة والمضافة
  includeSaturdayAsWeekend?: boolean; // اعتبار يوم السبت عطلة أسبوعية للمصالح الحكومية (افتراضياً: نعم)
  applicantCapacities?: string[]; // خيارات صفة مقدم الطلب لمعاملات الجوازات (# و ##)
  amanNormalPrice?: number; // قيمة الجواز العادي في كشف أمان
  amanUrgentPrice?: number; // قيمة الجواز العاجل في كشف أمان
  passportFormsStock?: {
    normalTotalReceived?: number; // إجمالي استمارات العادي المستلمة (أو الرصيد التراكمي المضاف)
    urgentTotalReceived?: number; // إجمالي استمارات العاجل المستلمة
    logs?: {
      id: string;
      date: string;
      normalAdded: number;
      urgentAdded: number;
      notes?: string;
    }[];
  };
  mojeebAgentId?: string; // معرّف الوكيل (UUID) على موقع مجيب
  mojeebFromPhone?: string; // رقم واتساب الأعمال المُرسِل بصيغة E.164 (مثل +2010...)
  mojeebTemplates?: MojeebTemplatesSettings; // قوالب واتساب المعتمدة على مجيب للإرسال لأول مرة وخارج نافذة الـ 24 ساعة
  passportReviewRules?: PassportReviewRulesConfig; // إعدادات الأعمار وقواعد مراجعة مستندات الجوازات (التعليم، الضمان، مواليد 88، التجنيد)
}

export interface AmanPostponedItem {
  id: string;
  arabicName: string;
  birthDate: string;
  notes: string;
  passportSerial?: string;
  isReviewed?: boolean; // علامة صح لمراجعة العميل بكشف حركة المواطنين
  originalDate: string; // تاريخ الكشف الأصلي (YYYY-MM-DD)
  postponedAt: string; // وقت وتاريخ الترحيل
  invoiceId?: number;
  serviceType?: string;
  fineName?: string;
  fineAmount?: number;
  fines?: { name: string; amount: number }[];
  status?: "مؤجل" | "تم_الإدراج";
}

export interface PotentialCustomer {
  id: string;
  arabicName: string;
  englishName?: string;
  nationalId: string;
  birthDate: string;
  profession: string;
  documentType: "بطاقة_رقم_قومي" | "شهادة_ميلاد" | "يدوي";
  createdAt: string;
  status: "جديد" | "تم_التحويل_لفاتورة";
  invoiceId?: number;
  phone?: string;
  applicantCapacity?: string;
  notes?: string;
  cardFrontImage?: string; // base64 preview
  cardBackImage?: string; // base64 preview
  familyGroupId?: string; // Shared batch ID for family members entered together in one session
  familyGroupLabel?: string; // Display label for the family group (e.g. "أسرة أحمد محمد")
}

