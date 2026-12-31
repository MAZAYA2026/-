import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import dotenv from "dotenv";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";

// Load environment variables
dotenv.config();

const app = express();
const PORT = Number(process.env.DEFAULT_APP_PORT || process.env.PORT) || 3000;

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Initialize Gemini client if API key is available
const geminiApiKey = process.env.GEMINI_API_KEY || "";
let ai: GoogleGenAI | null = null;

if (geminiApiKey && geminiApiKey !== "MY_GEMINI_API_KEY") {
  try {
    ai = new GoogleGenAI({
      apiKey: geminiApiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    console.log("Gemini AI client successfully initialized server-side.");
  } catch (err) {
    console.error("Failed to initialize Gemini Client:", err);
  }
} else {
  console.log("No valid GEMINI_API_KEY found, translation will run in hybrid dictionary mode.");
}

// Data Directory and DB File Setup
const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

// Default/Initial Data
const initialData = {
  services: [
    {
      id: "srv-102",
      name: "## استخراج جواز سفر عادي",
      govPrice: 1200,
      officeFee: 200,
      duration: "8 أيام عمل من تاريخ تقديم المستندات",
      instructions: "يسلم الجواز الجديد لصاحب الشأن او مقدم الطلب من جوازات طنطا طبقا لتعليمات الامن العام وذلك من الساعه 8ص الى 2ظهرا بالجوازات",
      deliveryDaysOffset: 9,
      notes: "يتم تسليم المستندات بمقر المكتب والفرع المخصص."
    },
    {
      id: "srv-101",
      name: "# استخراج جواز سفر مستعجل",
      govPrice: 1500,
      officeFee: 500,
      duration: "3 أيام عمل من تاريخ تقديم الطلب واستيفاء الأوراق",
      instructions: "يرجى إحضار أصل وصورة بطاقة الرقم القومي سارية، و3 صور شخصية خلفية بيضاء حديثة 4*6، وأصل جواز السفر القديم إن وجد.",
      deliveryDaysOffset: 3,
      notes: "يرجى الحضور للاستلام شخصياً أو توكيل رسمي بمقر مكتب مزايا لخدمات الجوازات بطنطا."
    },
    {
      id: "srv-103",
      name: "ترجمة مستندات رسمية سريعة",
      govPrice: 200,
      officeFee: 150,
      duration: "يوم عمل واحد",
      instructions: "تسليم صورة واضحة من المستند المطلوب ترجمته عبر الواتساب أو تسليمه باليد في المكتب.",
      deliveryDaysOffset: 1,
      notes: "الترجمة معتمدة لدى جميع السفارات والجهات الحكومية المصرية."
    },
    {
      id: "srv-104",
      name: "# تجديد جواز سفر منتهي الصلاحية",
      govPrice: 1300,
      officeFee: 450,
      duration: "4 أيام عمل من استلام الأوراق",
      instructions: "إحضار جواز السفر القديم المنتهي، بطاقة رقم قومي سارية، شهادة تجنيد للذكور، وصور شخصية حديثة.",
      deliveryDaysOffset: 4,
      notes: "سيتم الحفظ والأرشفة الفورية للأوراق في أدراج المكتب بمجرد التجهيز."
    }
  ],
  dictionary: [
    { arabic: "محمد", english: "MOHAMED" },
    { arabic: "احمد", english: "AHMED" },
    { arabic: "أحمد", english: "AHMED" },
    { arabic: "شريف", english: "SHERIF" },
    { arabic: "علي", english: "ALI" },
    { arabic: "على", english: "ALI" },
    { arabic: "رندا", english: "RANDA" },
    { arabic: "منار", english: "MANAR" },
    { arabic: "امنية", english: "OMNIA" },
    { arabic: "أمنية", english: "OMNIA" },
    { arabic: "عبد", english: "ABD" },
    { arabic: "الله", english: "ALLAH" },
    { arabic: "عبدالله", english: "ABDALLAH" },
    { arabic: "حسين", english: "HUSSEIN" },
    { arabic: "حسن", english: "HASSAN" },
    { arabic: "محمود", english: "MAHMOUD" },
    { arabic: "ابراهيم", english: "IBRAHIM" },
    { arabic: "إبراهيم", english: "IBRAHIM" },
    { arabic: "سيد", english: "SAYED" },
    { arabic: "مصطفى", english: "MOSTAFA" },
    { arabic: "سعيد", english: "SAEED" },
    { arabic: "سليمان", english: "SOLIMAN" },
    { arabic: "يوسف", english: "YOUSEF" },
    { arabic: "خالد", english: "KHALED" },
    { arabic: "طارق", english: "TAREK" },
    { arabic: "كمال", english: "KAMAL" },
    { arabic: "جمال", english: "GAMAL" },
    { arabic: "سماح", english: "SAMAH" },
    { arabic: "منى", english: "MONA" },
    { arabic: "فاطمة", english: "FATMA" },
    { arabic: "زينب", english: "ZEINAB" },
    { arabic: "هدى", english: "HODA" }
  ],
  invoices: [] as any[],
  collectionClosings: [] as any[],
  employees: [
    {
      username: "SHERIF",
      name: "شريف (المدير)",
      role: "admin",
      permissions: {
        canCreateInvoices: true,
        canEditInvoices: true,
        canViewCollection: true,
        canManageServices: true,
        canViewAmanReport: true
      }
    },
    {
      username: "randa",
      name: "رندا",
      role: "employee",
      permissions: {
        canCreateInvoices: true,
        canEditInvoices: true,
        canViewCollection: false,
        canManageServices: false,
        canViewAmanReport: true
      }
    },
    {
      username: "manar",
      name: "منار",
      role: "employee",
      permissions: {
        canCreateInvoices: true,
        canEditInvoices: true,
        canViewCollection: false,
        canManageServices: false,
        canViewAmanReport: true
      }
    },
    {
      username: "omnia",
      name: "أمنية",
      role: "employee",
      permissions: {
        canCreateInvoices: true,
        canEditInvoices: true,
        canViewCollection: false,
        canManageServices: false,
        canViewAmanReport: true
      }
    },
    {
      username: "sherif",
      name: "شريف",
      role: "employee",
      permissions: {
        canCreateInvoices: true,
        canEditInvoices: true,
        canViewCollection: true,
        canManageServices: true,
        canViewAmanReport: true
      }
    }
  ],
  governmentFines: [
    { id: "fine-1", name: "عدم وجود مؤهل", amount: 450, notes: "عدم وجود مؤهل" },
    { id: "fine-2", name: "تجديد مبكر", amount: 550, notes: "تجديد مبكر" },
    { id: "fine-3", name: "بدل تالف", amount: 550, notes: "بدل تالف" },
    { id: "fine-1791356531482", name: "تغيير ترجمة", amount: 500, notes: "تغيير ترجمة" }
  ],
  amanPostponedRows: [] as any[],
  settings: {
    headerText: "مكتب مزايا للخدمات الحكومية والجوازات E.G",
    subHeaderText: "جوازات طنطا والمعاملات الحكومية",
    contactPhone: "01020304050",
    footerText: "شكراً لتعاملكم مع مكتب مزايا للجوازات.\nالرجاء الاحتفاظ بالفاتورة لتقديمها عند الاستلام.\nالاستلام شخصياً .",
    welcomeMessage: `🧾 *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

📄 *رقم الفاتورة:* #{رقم_الفاتورة}
📅 *تاريخ الفاتورة:* {تاريخ_اليوم}
👤 *الموظف المسؤول:* {الموظف}
📌 *حالة الفاتورة:* {حالة_الفاتورة}
🕒 *موعد استلام المعاملة النهائي الفعلي (أيام عمل رسمية):*
📅 {موعد_التسليم}

────────────────────────────

{تفاصيل_الفاتورة}

────────────────────────────

💰 *المبلغ الإجمالي الكلي للفاتورة:*
*{السعر} ج.م*

────────────────────────────

{الخاتمة}`,
    welcomePassportMessage: "",
    urgentPassportReminderMessage: "",
    readyMessage: `📑 *{اسم_المكتب}*
_{الترويسة_الفرعية}_

────────────────────────────

عزيزنا {اسم_العميل}،
نفيدكم علماً بأن أوراقكم ومعاملاتكم الخاصة بالفاتورة رقم #{رقم_الفاتورة} جاهزة للتسليم الآن بالمكتب ✨

📋 *الخدمات:* {الخدمات}
🗄️ *مكان الحفظ:* درج رقم ({رقم_الارشيف})

برجاء التوجه للمكتب للاستلام مع إحضار أصل الفاتورة الحرارية والبطاقة الشخصية سارية.

────────────────────────────

📍 {اسم_المكتب}
📞 للاستفسار والمتابعة: {هاتف_التواصل}`,
    readyPassportMessage: `🛂 *{اسم_المكتب}*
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
📞 للاستفسار والمتابعة: {هاتف_التواصل}`,
    partialReadyMessage: `⏳ *{اسم_المكتب}*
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
📞 للاستفسار والمتابعة: {هاتف_التواصل}`,
    deliveryMessage: "تم تسليم جواز السفر والأوراق الخاصة بك بنجاح يا {اسم_العميل}.\nرقم الفاتورة: {رقم_الفاتورة}\nنسعد بتقييمكم لخدمات مكتب مزايا للجوازات ونراكم قريباً في معاملات أخرى.",
    googleSheetWebhookUrl: "https://script.google.com/macros/s/AKfycbysUKVyPKjYc9IzaRUC2GvXylSxC_U92poDYTgzkMqnhjxoH0I0GNc7pWvQi_qhVZSj/exec",
    autoSyncWebhook: false,
    googleSheetId: "",
    googleSheetUrl: "",
    googleSheetsConnected: true
  }
};

// Initialize database
function readDB() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(initialData, null, 2), "utf8");
    return initialData;
  }
  try {
    const data = fs.readFileSync(DB_FILE, "utf8");
    const parsed = JSON.parse(data);
    if (!parsed.governmentFines || !Array.isArray(parsed.governmentFines) || parsed.governmentFines.length === 0) {
      parsed.governmentFines = initialData.governmentFines;
    }
    if (!parsed.amanPostponedRows || !Array.isArray(parsed.amanPostponedRows)) {
      parsed.amanPostponedRows = [];
    }
    if (!parsed.amanReport || !Array.isArray(parsed.amanReport)) {
      parsed.amanReport = [];
    }
    if (!parsed.potentialCustomers || !Array.isArray(parsed.potentialCustomers)) {
      parsed.potentialCustomers = [];
    }
    return parsed;
  } catch (err) {
    console.error("Error reading database file, returning defaults:", err);
    return initialData;
  }
}

function writeDB(data: any) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch (err) {
    console.error("Error writing database file:", err);
  }
}

// Ensure database is populated
readDB();

// NOTE: Custom English name edits on passport invoices are strictly temporary for that specific customer/invoice
// and must NEVER modify, overwrite, or auto-sync db.dictionary or Google Sheets.
// Dictionary modifications occur ONLY through explicit dictionary management routes (/api/db/dictionary).

// API Endpoints

// 1. Dictionary-based Word/Segment lookup (strictly relies on Google Sheet / DB dictionary, no AI hallucinations)
app.post("/api/gemini/translate", (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "Text is required" });
  }

  const cleanText = text.trim();
  const db = readDB();
  const dictionary = db.dictionary || [];

  const normalizeArabic = (str: string) => {
    return (str || "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0670]/g, "") // strip diacritics
      .trim();
  };

  const words = cleanText.split(/\s+/).filter(Boolean);
  const translatedWords: string[] = [];
  const missingWords: string[] = [];
  const tokens: Array<{ word: string; english: string; found: boolean }> = [];

  for (const word of words) {
    const normWord = normalizeArabic(word);
    const dictMatch = dictionary.find(
      (item: any) => normalizeArabic(item.arabic) === normWord || item.arabic.trim() === word
    );

    if (dictMatch && dictMatch.english && dictMatch.english.trim()) {
      const en = dictMatch.english.trim().toUpperCase();
      tokens.push({ word, english: en, found: true });
      translatedWords.push(en);
    } else {
      tokens.push({ word, english: "", found: false });
      if (!missingWords.includes(word)) {
        missingWords.push(word);
      }
    }
  }

  const allFound = tokens.length > 0 && tokens.every((t) => t.found);
  const finalEnglish = translatedWords.join(" ");

  res.json({
    arabic: cleanText,
    english: finalEnglish,
    tokens,
    missingWords,
    allFound,
    fromDictionary: true,
    dictionary: db.dictionary,
  });
});

// 2. Fetch all DB data
app.get("/api/db", (req, res) => {
  res.json(readDB());
});

// 3. Save entire DB
app.post("/api/db/save", (req, res) => {
  const updatedData = req.body;
  if (!updatedData || typeof updatedData !== "object") {
    return res.status(400).json({ error: "Invalid database payload" });
  }
  writeDB(updatedData);
  triggerBackgroundWebhookSync(updatedData, "حفظ قاعدة البيانات بالكامل");
  res.json({ status: "success", message: "Database saved successfully" });
});

async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs: number = 15000): Promise<Response> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fetch(url, { ...options, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("انتهت مهلة الاتصال بجوجل شيت (Timeout)"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Shared helper: Sync employees & login credentials to Google Sheets Apps Script cleanly with strict error checking
async function syncEmployeesListToWebhook(targetUrl: string, db: any): Promise<{
  sheetSynced: boolean;
  needsScriptUpdate?: boolean;
  sheetError?: string;
  count: number;
  message: string;
}> {
  const employees = db.employees || [];
  if (!targetUrl || !targetUrl.startsWith("http")) {
    return {
      sheetSynced: false,
      count: employees.length,
      sheetError: "لم يتم ضبط رابط سكربت جوجل شيت (Webhook URL) في الإعدادات.",
      message: "تم الحفظ في الخادم المحلي فقط (رابط جوجل شيت غير مضبوط)."
    };
  }

  try {
    const response = await fetchWithTimeout(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_employees",
        employees: employees,
        db: { employees: employees }
      }),
      redirect: "follow",
    }, 15000);

    const text = await response.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      if (text.includes("Script function not found")) {
        return {
          sheetSynced: false,
          needsScriptUpdate: true,
          count: employees.length,
          sheetError: "دالة الحفظ غير منشورة في Apps Script (Script function not found: doPost). يرجى نشر إصدار جديد (Deploy > New version).",
          message: "تم الحفظ محلياً فقط — يرجى تحديث نشر كود Apps Script في جوجل شيت."
        };
      }
      if (text.includes("Authorization is required") || text.includes("accounts.google.com")) {
        return {
          sheetSynced: false,
          count: employees.length,
          sheetError: "السكربت يتطلب صلاحية وصول (Who has access = Anyone).",
          message: "تم الحفظ محلياً فقط — تعذر الوصول لجوجل شيت بسبب صلاحيات السكربت."
        };
      }
      if (text.includes("<!DOCTYPE") || text.includes("<html")) {
        return {
          sheetSynced: false,
          count: employees.length,
          sheetError: "الرابط أرجع صفحة خطأ من جوجل بدلاً من استجابة السكربت. تأكد من رابط Web App URL.",
          message: "تم الحفظ محلياً فقط — استجابة غير صالحة من جوجل شيت."
        };
      }
    }

    const isUnknownAction =
      text.includes("غير معروف") ||
      text.includes("Unknown action") ||
      (data && data.error && (String(data.error).includes("غير معروف") || String(data.error).includes("Unknown")));

    if (isUnknownAction) {
      console.log("push_employees not recognized by older Apps Script, falling back to full push...");
      try {
        await pushToGoogleWebhook(targetUrl, db);
        // Verify whether the deployed script actually wrote Employees_الموظفين_والصلاحيات
        try {
          const pulledCheck = await pullFromGoogleWebhook(targetUrl);
          if (Array.isArray(pulledCheck?.employees) && pulledCheck.employees.length > 0) {
            return {
              sheetSynced: true,
              count: employees.length,
              message: `تم تسجيل وتأكيد حفظ ${employees.length} حساب موظف وصلاحياتهم في ورقة (Employees_الموظفين_والصلاحيات) بملف جوجل درايف بنجاح! 👥✅`
            };
          }
        } catch {}
        return {
          sheetSynced: false,
          needsScriptUpdate: true,
          count: employees.length,
          sheetError: "كود Apps Script المنشور حالياً في جوجل شيت من إصدار قديم لا يدعم ورقة الموظفين (Employees_الموظفين_والصلاحيات). يرجى نسخ كود السكربت المحدث من قسم إعدادات جوجل شيت ثم عمل (Deploy > New version).",
          message: "تم الحفظ في الخادم المحلي، لكن كود Apps Script في جوجل شيت قديم ويحتاج تحديثاً لحفظ ورقة الموظفين."
        };
      } catch (fbErr: any) {
        return {
          sheetSynced: false,
          count: employees.length,
          sheetError: fbErr.message || "فشل تحديث بيانات الموظفين في جوجل شيت.",
          message: "تم الحفظ محلياً فقط — تعذر الإرسال إلى جوجل شيت."
        };
      }
    }

    if (data && data.error) {
      return {
        sheetSynced: false,
        count: employees.length,
        sheetError: String(data.error),
        message: "تم الحفظ محلياً فقط — خطأ من سكربت جوجل شيت: " + String(data.error)
      };
    }

    return {
      sheetSynced: true,
      count: employees.length,
      message: data?.message || `تم حفظ وتحديث ${employees.length} حساب موظف وصلاحيات الدخول في ورقة (Employees_الموظفين_والصلاحيات) بملف جوجل درايف بنجاح! 👥✅`
    };
  } catch (sheetErr: any) {
    console.warn("Could not sync employees to Google Sheets:", sheetErr.message);
    return {
      sheetSynced: false,
      count: employees.length,
      sheetError: sheetErr.message || "تعذر الاتصال برابط جوجل شيت.",
      message: "تم الحفظ محلياً، وتعذر الاتصال بجوجل شيت حالياً: " + (sheetErr.message || "")
    };
  }
}

// Dedicated Update Employees Endpoint with immediate Google Sheet Sync
app.post("/api/db/employees", async (req, res) => {
  const { employees } = req.body;
  if (!Array.isArray(employees)) {
    return res.status(400).json({ error: "بيانات الموظفين غير صالحة" });
  }

  const normalizedEmployees = employees
    .filter((emp: any) => emp && typeof emp.username === "string" && emp.username.trim().length > 0)
    .map((emp: any) => ({
      username: emp.username.trim(),
      name: (emp.name || emp.username).toString().trim(),
      role: emp.role === "admin" ? "admin" : "employee",
      ...(emp.password && String(emp.password).trim() ? { password: String(emp.password).trim() } : {}),
      permissions: {
        canCreateInvoices: emp.permissions?.canCreateInvoices !== false,
        canEditInvoices: emp.permissions?.canEditInvoices !== false,
        canViewCollection: emp.role === "admin" ? true : Boolean(emp.permissions?.canViewCollection),
        canManageServices: emp.role === "admin" ? true : Boolean(emp.permissions?.canManageServices),
        canViewAmanReport: emp.permissions?.canViewAmanReport !== false,
      },
    }));

  const db = readDB();
  db.employees = normalizedEmployees;
  writeDB(db);

  const targetUrl = db.settings?.googleSheetWebhookUrl;
  const syncResult = await syncEmployeesListToWebhook(targetUrl, db);

  res.json({
    status: "success",
    message: syncResult.sheetSynced
      ? `تم تحديث وحفظ بيانات وصلاحيات الموظفين محلياً وفي جوجل شيت بنجاح! 👥☁️✅`
      : `تم الحفظ في الخادم المحلي! ⚠️ (${syncResult.sheetError || syncResult.message})`,
    employees: db.employees,
    sheetSynced: syncResult.sheetSynced,
    needsScriptUpdate: Boolean(syncResult.needsScriptUpdate),
    sheetError: syncResult.sheetError,
  });
});

// Helper to directly push invoices sheet to Google Sheets
// Universal clean birth date formatter
function formatCleanBirthDate(val: any): string {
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
}

function computeInvoiceDeferredMeta(inv: any) {
  const amt = Math.max(0, Number(inv?.deferredAmount) || 0);
  const pays = Array.isArray(inv?.deferredPayments)
    ? inv.deferredPayments.filter((p: any) => p && Number(p.amount) > 0)
    : [];
  const paidFromHistory = pays.reduce((sum: number, p: any) => sum + Math.max(0, Number(p.amount) || 0), 0);
  const paid = Math.max(paidFromHistory, Math.max(0, Number(inv?.deferredPaidAmount) || 0));
  const remaining = amt > 0 ? Math.max(0, Math.round((amt - paid) * 100) / 100) : 0;
  const notes = String(inv?.deferredNotes || "").trim();
  const recordedBy = String(inv?.deferredRecordedBy || "").trim();
  const recordedAt = String(inv?.deferredRecordedAt || "").trim();
  const hasDeferred = amt > 0 || paid > 0 || pays.length > 0 || Boolean(notes);
  return {
    hasDeferred,
    deferredAmount: amt,
    deferredPaidAmount: paid,
    deferredRemaining: remaining,
    deferredStatus: amt > 0 ? (remaining > 0.009 ? "متبقي آجل" : "تم السداد بالكامل") : "",
    deferredNotes: notes,
    deferredRecordedBy: recordedBy,
    deferredRecordedAt: recordedAt,
    deferredPayments: pays,
  };
}

function extractDeferredRecordsFromInvoices(invoices: any[]): any[] {
  if (!Array.isArray(invoices)) return [];
  const records: any[] = [];
  for (const inv of invoices) {
    if (!inv) continue;
    const meta = computeInvoiceDeferredMeta(inv);
    if (!meta.hasDeferred) continue;
    const customerNames = Array.isArray(inv.customers)
      ? inv.customers.map((c: any) => c?.arabicName).filter(Boolean).join(" | ")
      : "";
    const phones = Array.isArray(inv.customers)
      ? inv.customers.map((c: any) => c?.phone).filter(Boolean).join(" | ")
      : "";
    records.push({
      invoiceId: inv.invoiceId,
      date: inv.date || "",
      customerNames,
      phones,
      totalAmount: Number(inv.totalAmount) || 0,
      deferredAmount: meta.deferredAmount,
      deferredPaidAmount: meta.deferredPaidAmount,
      deferredRemaining: meta.deferredRemaining,
      deferredStatus: meta.deferredStatus,
      deferredNotes: meta.deferredNotes,
      deferredRecordedBy: meta.deferredRecordedBy,
      deferredRecordedAt: meta.deferredRecordedAt,
      deferredPayments: meta.deferredPayments,
    });
  }
  records.sort((a, b) => {
    const aUnpaid = (Number(a.deferredRemaining) || 0) > 0.009 ? 1 : 0;
    const bUnpaid = (Number(b.deferredRemaining) || 0) > 0.009 ? 1 : 0;
    if (aUnpaid !== bUnpaid) return bUnpaid - aUnpaid;
    return (Number(b.invoiceId) || 0) - (Number(a.invoiceId) || 0);
  });
  return records;
}

// Attach wire-safe __deferredMeta backup on cloned customers[0] so even older un-redeployed Apps Scripts preserve 100% of deferred balances & payment history in column 12
function attachDeferredWireBackup(invoices: any[]): any[] {
  if (!Array.isArray(invoices)) return [];
  return invoices.map((inv) => {
    if (!inv) return inv;
    const meta = computeInvoiceDeferredMeta(inv);
    const cleanedCustomers = Array.isArray(inv.customers)
      ? inv.customers.map((c: any, idx: number) => {
          if (!c || typeof c !== "object") return c;
          const copy: any = { ...c };
          delete copy.__deferredMeta;
          if (idx === 0 && meta.hasDeferred) {
            copy.__deferredMeta = {
              deferredAmount: meta.deferredAmount,
              deferredPaidAmount: meta.deferredPaidAmount,
              deferredRemaining: meta.deferredRemaining,
              deferredNotes: meta.deferredNotes,
              deferredRecordedBy: meta.deferredRecordedBy,
              deferredRecordedAt: meta.deferredRecordedAt,
              deferredPayments: meta.deferredPayments,
            };
          }
          return copy;
        })
      : [];

    return {
      ...inv,
      customers: cleanedCustomers,
      ...(meta.hasDeferred
        ? {
            deferredAmount: meta.deferredAmount,
            deferredPaidAmount: meta.deferredPaidAmount,
            deferredRemaining: meta.deferredRemaining,
            deferredNotes: meta.deferredNotes,
            deferredRecordedBy: meta.deferredRecordedBy,
            deferredRecordedAt: meta.deferredRecordedAt,
            deferredPayments: meta.deferredPayments,
          }
        : {}),
    };
  });
}

// Hydrate deferred fields from native sheet columns, Deferred_الآجل sheet records, or __deferredMeta wire backup and strip internal wire field
function hydrateAndCleanPulledInvoices(invoices: any[], deferredRecords?: any[]): any[] {
  const defById = new Map<string, any>();
  if (Array.isArray(deferredRecords)) {
    for (const rec of deferredRecords) {
      if (rec && rec.invoiceId !== undefined && rec.invoiceId !== null && rec.invoiceId !== "") {
        defById.set(String(rec.invoiceId), rec);
      }
    }
  }
  if (!Array.isArray(invoices)) return [];
  return invoices.map((inv) => {
    if (!inv) return inv;
    let wireMeta: any = null;
    const cleanedCustomers = Array.isArray(inv.customers)
      ? inv.customers.map((c: any) => {
          if (!c || typeof c !== "object") return c;
          if (c.__deferredMeta && !wireMeta) {
            wireMeta = c.__deferredMeta;
          }
          const copy: any = { ...c };
          delete copy.__deferredMeta;
          return copy;
        })
      : [];

    const nativeMeta = computeInvoiceDeferredMeta(inv);
    const sheetDefRec = defById.get(String(inv.invoiceId));
    const sheetRecMeta = sheetDefRec ? computeInvoiceDeferredMeta(sheetDefRec) : null;
    const wireParsedMeta = wireMeta ? computeInvoiceDeferredMeta(wireMeta) : null;

    // Pick the richest deferred source (prefer whichever has more payment records, then native/sheet/wire)
    const candidates = [nativeMeta, sheetRecMeta, wireParsedMeta].filter(
      (m): m is ReturnType<typeof computeInvoiceDeferredMeta> => Boolean(m && m.hasDeferred)
    );
    candidates.sort((a, b) => {
      if (b.deferredPayments.length !== a.deferredPayments.length) {
        return b.deferredPayments.length - a.deferredPayments.length;
      }
      if (b.deferredPaidAmount !== a.deferredPaidAmount) {
        return b.deferredPaidAmount - a.deferredPaidAmount;
      }
      return b.deferredAmount - a.deferredAmount;
    });
    const best = candidates[0];

    const cleaned: any = {
      ...inv,
      customers: cleanedCustomers,
    };
    if (best) {
      cleaned.deferredAmount = best.deferredAmount;
      cleaned.deferredPaidAmount = best.deferredPaidAmount;
      cleaned.deferredRemaining = best.deferredRemaining;
      cleaned.deferredNotes = best.deferredNotes;
      if (best.deferredRecordedBy) cleaned.deferredRecordedBy = best.deferredRecordedBy;
      if (best.deferredRecordedAt) cleaned.deferredRecordedAt = best.deferredRecordedAt;
      cleaned.deferredPayments = best.deferredPayments;
    }
    return cleaned;
  });
}

// Never wipe existing local deferred balances when merging an invoice pulled from an older sheet without deferred fields
function mergeDeferredPreservingLocal(localInv: any, sheetInv: any) {
  const localMeta = computeInvoiceDeferredMeta(localInv);
  const sheetMeta = computeInvoiceDeferredMeta(sheetInv);
  if (!localMeta.hasDeferred && !sheetMeta.hasDeferred) return {};
  if (sheetMeta.hasDeferred && !localMeta.hasDeferred) {
    return {
      deferredAmount: sheetMeta.deferredAmount,
      deferredPaidAmount: sheetMeta.deferredPaidAmount,
      deferredRemaining: sheetMeta.deferredRemaining,
      deferredNotes: sheetMeta.deferredNotes,
      ...(sheetMeta.deferredRecordedBy ? { deferredRecordedBy: sheetMeta.deferredRecordedBy } : {}),
      ...(sheetMeta.deferredRecordedAt ? { deferredRecordedAt: sheetMeta.deferredRecordedAt } : {}),
      deferredPayments: sheetMeta.deferredPayments,
    };
  }
  if (localMeta.hasDeferred && !sheetMeta.hasDeferred) {
    return {
      deferredAmount: localMeta.deferredAmount,
      deferredPaidAmount: localMeta.deferredPaidAmount,
      deferredRemaining: localMeta.deferredRemaining,
      deferredNotes: localMeta.deferredNotes,
      ...(localMeta.deferredRecordedBy ? { deferredRecordedBy: localMeta.deferredRecordedBy } : {}),
      ...(localMeta.deferredRecordedAt ? { deferredRecordedAt: localMeta.deferredRecordedAt } : {}),
      deferredPayments: localMeta.deferredPayments,
    };
  }
  // Both have deferred data: merge payment records by id/timestamp so no payment is ever lost
  const payMap = new Map<string, any>();
  for (const p of [...localMeta.deferredPayments, ...sheetMeta.deferredPayments]) {
    if (!p) continue;
    const key = p.id || `${p.paidAt || ""}-${p.amount || 0}-${p.collectedBy || ""}`;
    if (!payMap.has(key)) payMap.set(key, p);
  }
  const mergedPayments = Array.from(payMap.values());
  const baseAmt = sheetMeta.deferredAmount || localMeta.deferredAmount;
  const paidFromMerged = mergedPayments.reduce((s, p) => s + Math.max(0, Number(p.amount) || 0), 0);
  const mergedPaid = Math.min(
    baseAmt,
    Math.max(paidFromMerged, localMeta.deferredPaidAmount, sheetMeta.deferredPaidAmount)
  );
  const mergedRem = Math.max(0, Math.round((baseAmt - mergedPaid) * 100) / 100);
  return {
    deferredAmount: baseAmt,
    deferredPaidAmount: mergedPaid,
    deferredRemaining: mergedRem,
    deferredNotes: sheetMeta.deferredNotes || localMeta.deferredNotes,
    ...(sheetMeta.deferredRecordedBy || localMeta.deferredRecordedBy
      ? { deferredRecordedBy: sheetMeta.deferredRecordedBy || localMeta.deferredRecordedBy }
      : {}),
    ...(sheetMeta.deferredRecordedAt || localMeta.deferredRecordedAt
      ? { deferredRecordedAt: sheetMeta.deferredRecordedAt || localMeta.deferredRecordedAt }
      : {}),
    deferredPayments: mergedPayments,
  };
}

// Helper to directly push invoices & deferred sheet to Google Sheets
async function pushInvoicesDirectlyToSheet(db: any): Promise<boolean> {
  const targetUrl = db.settings?.googleSheetWebhookUrl;
  if (!targetUrl || !targetUrl.startsWith("http")) return false;

  const wireInvoices = attachDeferredWireBackup(db.invoices || []);
  const deferredRecords = extractDeferredRecordsFromInvoices(db.invoices || []);

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_invoices",
        invoices: wireInvoices,
        deferredRecords,
      }),
      redirect: "follow",
    });

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {}

    // Fallback for older deployed Apps Script that has action === "push" but not "push_invoices"
    if (result && (result.error === "إجراء غير معروف" || (typeof result.error === "string" && result.error.includes("غير معروف")))) {
      console.log("push_invoices action not supported by remote Apps Script, falling back to push action...");
      await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push",
          db: {
            ...db,
            invoices: wireInvoices,
            deferredRecords,
          },
          invoices: wireInvoices,
          deferredRecords,
        }),
        redirect: "follow",
      });
    }
    return true;
  } catch (err: any) {
    console.warn("Direct Google Sheet invoices push notice:", err.message);
    return false;
  }
}

// Dedicated helper to push Deferred_الآجل (plus invoices backup) to Google Sheets
async function pushDeferredDirectlyToSheet(db: any, overrideWebhookUrl?: string): Promise<{
  sheetSynced: boolean;
  dedicatedSheetSynced: boolean;
  needsScriptUpdate?: boolean;
  count: number;
  unpaidCount: number;
  totalRemaining: number;
  message: string;
  sheetError?: string;
}> {
  const targetUrl = overrideWebhookUrl || db.settings?.googleSheetWebhookUrl;
  const deferredRecords = extractDeferredRecordsFromInvoices(db.invoices || []);
  const unpaidCount = deferredRecords.filter((r) => (Number(r.deferredRemaining) || 0) > 0.009).length;
  const totalRemaining = Number(
    deferredRecords.reduce((s, r) => s + (Number(r.deferredRemaining) || 0), 0).toFixed(2)
  );

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return {
      sheetSynced: false,
      dedicatedSheetSynced: false,
      count: deferredRecords.length,
      unpaidCount,
      totalRemaining,
      sheetError: "لم يتم ضبط رابط سكربت جوجل شيت بعد في الإعدادات.",
      message: "الرجاء إدخال رابط سكربت Google Sheets Webhook أولاً في الإعدادات.",
    };
  }

  const wireInvoices = attachDeferredWireBackup(db.invoices || []);

  try {
    const res = await fetchWithTimeout(
      targetUrl,
      {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push_deferred",
          deferredRecords,
          invoices: wireInvoices,
          db: {
            invoices: wireInvoices,
            deferredRecords,
          },
        }),
        redirect: "follow",
      },
      25000
    );

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {
      if (text.includes("Script function not found")) {
        return {
          sheetSynced: false,
          dedicatedSheetSynced: false,
          needsScriptUpdate: true,
          count: deferredRecords.length,
          unpaidCount,
          totalRemaining,
          sheetError: "دالة الحفظ غير منشورة في Apps Script. يرجى عمل Deploy > New version.",
          message: "تعذر الحفظ على جوجل شيت: يلزم تحديث نشر كود Apps Script.",
        };
      }
      if (text.includes("Authorization is required") || text.includes("accounts.google.com")) {
        return {
          sheetSynced: false,
          dedicatedSheetSynced: false,
          count: deferredRecords.length,
          unpaidCount,
          totalRemaining,
          sheetError: "السكربت يتطلب صلاحية الوصول (Anyone).",
          message: "تعذر الوصول لجوجل شيت بسبب صلاحيات نشر السكربت.",
        };
      }
    }

    const isUnknownAction =
      text.includes("غير معروف") ||
      text.includes("Unknown action") ||
      (result && result.error && (String(result.error).includes("غير معروف") || String(result.error).includes("Unknown")));

    if (isUnknownAction) {
      // Fallback: push via push_invoices/push so __deferredMeta backup is STILL safely stored in Invoices_الفواتير on Google Sheets!
      const fallbackOk = await pushInvoicesDirectlyToSheet({
        ...db,
        settings: { ...(db.settings || {}), googleSheetWebhookUrl: targetUrl },
      });
      return {
        sheetSynced: fallbackOk,
        dedicatedSheetSynced: false,
        needsScriptUpdate: true,
        count: deferredRecords.length,
        unpaidCount,
        totalRemaining,
        message: fallbackOk
          ? `تم حفظ ${deferredRecords.length} بند آجل بأمان داخل ورقة الفواتير بجوجل شيت! (لتظهر ورقة Deferred_الآجل المنفصلة، انسخ كود السكربت المحدث من الإعدادات واعمل Deploy > New version)`
          : "تعذر إرسال بنود الآجل إلى جوجل شيت.",
      };
    }

    if (result && result.error) {
      return {
        sheetSynced: false,
        dedicatedSheetSynced: false,
        count: deferredRecords.length,
        unpaidCount,
        totalRemaining,
        sheetError: String(result.error),
        message: "خطأ من سكربت جوجل شيت: " + String(result.error),
      };
    }

    return {
      sheetSynced: true,
      dedicatedSheetSynced: true,
      count: deferredRecords.length,
      unpaidCount,
      totalRemaining,
      message:
        result?.message ||
        `تم حفظ ${deferredRecords.length} بند آجل (${unpaidCount} غير مسدد — متبقي ${totalRemaining} ج.م) في ورقة (Deferred_الآجل) وورقة الفواتير بجوجل شيت بنجاح! 💰☁️✅`,
    };
  } catch (err: any) {
    console.warn("Direct Google Sheet deferred push notice:", err.message);
    return {
      sheetSynced: false,
      dedicatedSheetSynced: false,
      count: deferredRecords.length,
      unpaidCount,
      totalRemaining,
      sheetError: err.message || "تعذر الاتصال برابط جوجل شيت.",
      message: "تعذر حفظ بنود الآجل على جوجل شيت حالياً: " + (err.message || ""),
    };
  }
}

// Helper to directly push Aman Report sheet to Google Sheets
async function pushAmanDirectlyToSheet(db: any): Promise<boolean> {
  const targetUrl = db.settings?.googleSheetWebhookUrl;
  if (!targetUrl || !targetUrl.startsWith("http")) return false;

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_aman",
        amanRows: db.amanReport || [],
      }),
      redirect: "follow",
    });

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {}

    if (text.includes("غير معروف") || text.includes("Unknown action") || (result && result.error && String(result.error).includes("غير معروف"))) {
      await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push",
          db: db,
          amanReport: db.amanReport || [],
        }),
        redirect: "follow",
      });
    }
    return true;
  } catch (err: any) {
    console.warn("Direct Google Sheet aman push notice:", err.message);
    return false;
  }
}

// Helper to directly push Postponed Aman rows to Google Sheets
async function pushPostponedDirectlyToSheet(db: any): Promise<boolean> {
  const targetUrl = db.settings?.googleSheetWebhookUrl;
  if (!targetUrl || !targetUrl.startsWith("http")) return false;

  try {
    const postponed = (db.amanPostponedRows || []).map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));

    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_postponed_aman",
        postponedRows: postponed,
        amanPostponedRows: postponed,
      }),
      redirect: "follow",
    });

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {}

    if (text.includes("غير معروف") || text.includes("Unknown action") || (result && result.error && String(result.error).includes("غير معروف"))) {
      await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push",
          db: db,
          amanPostponedRows: postponed,
          postponedRows: postponed,
        }),
        redirect: "follow",
      });
    }
    return true;
  } catch (err: any) {
    console.warn("Direct Google Sheet postponed push notice:", err.message);
    return false;
  }
}

// Atomic helper to push BOTH Aman Report and Postponed Aman to Google Sheets in one operation
async function pushAmanAndPostponedDirectlyToSheet(db: any): Promise<boolean> {
  const targetUrl = db.settings?.googleSheetWebhookUrl;
  if (!targetUrl || !targetUrl.startsWith("http")) return false;

  const cleanAman = (db.amanReport || []).map((r: any) => ({
    ...r,
    birthDate: formatCleanBirthDate(r.birthDate),
  }));
  const cleanPostponed = (db.amanPostponedRows || []).map((r: any) => ({
    ...r,
    birthDate: formatCleanBirthDate(r.birthDate),
  }));

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "sync_aman_and_postponed",
        amanRows: cleanAman,
        postponedRows: cleanPostponed,
        amanPostponedRows: cleanPostponed,
      }),
      redirect: "follow",
    });

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {}

    // Fallback if older deployed Apps Script doesn't recognize sync_aman_and_postponed yet
    if (text.includes("غير معروف") || text.includes("Unknown action") || (result && result.error && String(result.error).includes("غير معروف"))) {
      console.log("sync_aman_and_postponed not supported by remote Apps Script, performing sequential push...");
      const p1 = await pushAmanDirectlyToSheet(db);
      await new Promise(res => setTimeout(res, 500));
      const p2 = await pushPostponedDirectlyToSheet(db);
      return p1 || p2;
    }
    return true;
  } catch (err: any) {
    console.warn("Combined Aman & Postponed sheet push notice:", err.message);
    return false;
  }
}

// Helper to directly push Government Fines to Google Sheets
async function pushFinesDirectlyToSheet(db: any): Promise<boolean> {
  const targetUrl = db.settings?.googleSheetWebhookUrl;
  if (!targetUrl || !targetUrl.startsWith("http")) return false;

  try {
    const fines = db.governmentFines || initialData.governmentFines;
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_fines",
        governmentFines: fines,
        db: { governmentFines: fines },
      }),
      redirect: "follow",
    });

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {}

    if (text.includes("غير معروف") || text.includes("Unknown action") || (result && result.error && String(result.error).includes("غير معروف"))) {
      await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push",
          db: db,
          governmentFines: fines,
        }),
        redirect: "follow",
      });
    }
    return true;
  } catch (err: any) {
    console.warn("Direct Google Sheet fines push notice:", err.message);
    return false;
  }
}

// Egyptian 14-digit National ID Parser & Age Calculator
function parseEgyptianNationalId(nid: string) {
  if (!nid) return null;
  const clean = nid.replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d).toString()).replace(/\D/g, "");
  if (clean.length !== 14) return null;
  const century = parseInt(clean[0]);
  const year = parseInt(clean.substring(1, 3));
  const month = parseInt(clean.substring(3, 5));
  const day = parseInt(clean.substring(5, 7));
  const fullYear = (century === 2 ? 1900 : century === 3 ? 2000 : 1900) + year;
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const birthDate = `${fullYear}-${mm}-${dd}`;
  const gender = parseInt(clean[12]) % 2 === 1 ? "ذكر" : "أنثى";

  const today = new Date();
  let age = today.getFullYear() - fullYear;
  const m = today.getMonth() - (month - 1);
  if (m < 0 || (m === 0 && today.getDate() < day)) {
    age--;
  }

  return { birthDate, gender, age, cleanNid: clean };
}

// Helper to directly push Potential Customers to Google Sheets
async function pushPotentialCustomersDirectlyToSheet(db: any): Promise<boolean> {
  const targetUrl = db.settings?.googleSheetWebhookUrl;
  if (!targetUrl || !targetUrl.startsWith("http")) return false;

  try {
    const list = db.potentialCustomers || [];
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_potential_customers",
        potentialCustomers: list,
        db: { potentialCustomers: list }
      }),
      redirect: "follow",
    });

    const text = await res.text();
    let result: any = null;
    try {
      result = JSON.parse(text);
    } catch {}

    if (text.includes("غير معروف") || text.includes("Unknown action") || (result && result.error && String(result.error).includes("غير معروف"))) {
      await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "push",
          db: db,
          potentialCustomers: list
        }),
        redirect: "follow",
      });
    }
    return true;
  } catch (err: any) {
    console.warn("Direct Google Sheet potential customers push notice:", err.message);
    return false;
  }
}

// User explicit requirement:
// "عند عمل الفواتير التى تبدأ ب# قم بتسجيل البيانات المطلوب لورقة امان فى ورقة الشيت الخاصة بذلك
// بحيث اى تعديل فى ورقة امان سواء حذف او ترحيل او استدعاء بيتم من الورقة المخصصة لشيت امان وليس من الفاتورة نفسها فى كل مرة"
function syncInvoiceToAmanReport(invoice: any, db: any) {
  if (!invoice || !Array.isArray(invoice.customers)) return false;
  if (!Array.isArray(db.amanReport)) {
    db.amanReport = [];
  }
  let modified = false;
  invoice.customers.forEach((cust: any, cIdx: number) => {
    if (!cust.services || !Array.isArray(cust.services)) return;
    const amanSrv = cust.services.find((s: any) => {
      const sName = String(s.serviceId || "").trim();
      return sName.startsWith("#") && !sName.startsWith("##");
    });
    if (amanSrv) {
      const srvName = String(amanSrv.serviceId || "");
      const isUrgent = srvName.includes("مستعجل") || srvName.includes("عاجل") || srvName.includes("سريع") || srvName.includes("فورى");
      const fineName = (amanSrv.fineName || "").trim();
      const fineAmt = Number(amanSrv.fineAmount) || 0;
      const hasFine = !!(fineName || fineAmt > 0);

      // User requirement: In notes column, do NOT put profession, and if no fines do NOT write 'لا توجد غرامة'
      let finePart = "";
      if (hasFine) {
        const cleanName = fineName || "غرامة حكومية";
        finePart = cleanName.startsWith("غرامة") ? cleanName : `غرامة ${cleanName}`;
      }
      const noteText = finePart ? `${isUrgent ? "سريع" : "عادي"} - ${finePart}` : (isUrgent ? "سريع" : "عادي");

      // Extract and format birthDate cleanly (YYYY/MM/DD)
      let bDate = formatCleanBirthDate(cust.birthDate);
      if (!bDate && cust.nationalId && cust.nationalId.length >= 7) {
        bDate = formatCleanBirthDate(cust.nationalId);
      }

      const existingIdx = db.amanReport.findIndex((r: any) => 
        (r.invoiceId === invoice.invoiceId && r.customerIndex === cIdx) ||
        (r.invoiceId === invoice.invoiceId && r.arabicName?.trim() === cust.arabicName?.trim())
      );

      const amanItem = {
        id: `inv-${invoice.invoiceId}-c-${cIdx}`,
        arabicName: cust.arabicName || "",
        birthDate: bDate,
        notes: noteText,
        invoiceId: invoice.invoiceId,
        customerIndex: cIdx,
        date: invoice.date || "",
        serviceType: isUrgent ? "سريع" : "عادي",
        hasFine,
        fineName: fineName,
        fineAmount: fineAmt,
      };

      if (existingIdx !== -1) {
        db.amanReport[existingIdx] = {
          ...db.amanReport[existingIdx],
          arabicName: amanItem.arabicName,
          birthDate: amanItem.birthDate,
          notes: amanItem.notes, // Update notes properly with fresh fine name
          date: amanItem.date,
          serviceType: amanItem.serviceType,
          hasFine: amanItem.hasFine,
          fineName: amanItem.fineName,
          fineAmount: amanItem.fineAmount,
        };
      } else {
        db.amanReport.push(amanItem);
      }
      modified = true;
    }
  });
  return modified;
}

// Bootstrap Aman report from invoices if empty
(() => {
  try {
    const db = readDB();
    if ((!db.amanReport || db.amanReport.length === 0) && db.invoices && db.invoices.length > 0) {
      db.invoices.forEach((inv: any) => syncInvoiceToAmanReport(inv, db));
      writeDB(db);
    }
  } catch (err) {
    console.error("Error bootstrapping Aman report from invoices:", err);
  }
})();

// 4. Create invoice endpoint: Records directly to Google Sheet
app.post("/api/db/invoices", async (req, res) => {
  const db = readDB();
  const invoiceData = req.body;
  
  // Server-side duplicate suppression: prevent accidental rapid double-posting
  if (Array.isArray(db.invoices) && db.invoices.length > 0) {
    const recentInvoice = db.invoices[db.invoices.length - 1];
    const isSameEmployee = recentInvoice.employeeName === invoiceData.employeeName;
    const isSameTotal = Number(recentInvoice.totalAmount) === Number(invoiceData.totalAmount);
    const recentCustCount = recentInvoice.customers?.length || 0;
    const newCustCount = invoiceData.customers?.length || 0;

    if (isSameEmployee && isSameTotal && recentCustCount === newCustCount && newCustCount > 0) {
      const firstRecent = recentInvoice.customers[0];
      const firstNew = invoiceData.customers[0];
      const isSameName = (firstRecent?.arabicName || "").trim() === (firstNew?.arabicName || "").trim();
      const isSameNid = (firstRecent?.nationalId || "").trim() === (firstNew?.nationalId || "").trim();

      if (isSameName && isSameNid) {
        console.warn(`[Duplicate Suppressed] Ignored duplicate invoice submission for customer ${firstNew?.arabicName}, returning existing invoice #${recentInvoice.invoiceId}`);
        return res.json({ status: "success", invoice: recentInvoice, isDuplicateSuppressed: true, sheetSynced: true });
      }
    }
  }

  // Calculate next invoice ID
  const nextInvoiceId = db.invoices.length > 0 
    ? Math.max(...db.invoices.map((inv: any) => inv.invoiceId)) + 1 
    : 100;

  // Format date cleanly: "Mon Sep 21 2026 03:00:00" without GMT+0300 and without (Timezone name)
  const cleanDate = (invoiceData.date || new Date().toString())
    .replace(/\s*GMT[+-]\d+.*$/i, "")
    .replace(/\s*\([^)]*\)$/i, "")
    .trim();
  
  const newInvoice = {
    ...invoiceData,
    invoiceId: nextInvoiceId,
    date: cleanDate,
    notificationSent: false
  };

  db.invoices.push(newInvoice);

  // Keep per-customer English name edits isolated to this invoice only; never overwrite db.dictionary.

  // User requirement: Automatically register services starting with # into Aman Report
  const amanModified = syncInvoiceToAmanReport(newInvoice, db);

  // User explicit requirement: Automatically delete potential customers once registered in an invoice
  // "عايز بعد استخدام العملاء المحتملين فى الفواتير يتم حذفهم من العملاء المحتملين علشان كدا خلاص تم الانتهاء من الغرض منهم وتسجيلهم بنجاح فى فواتير"
  let potentialModified = false;
  if (Array.isArray(db.potentialCustomers) && Array.isArray(newInvoice.customers) && db.potentialCustomers.length > 0) {
    const originalCount = db.potentialCustomers.length;
    const invNids = new Set(
      newInvoice.customers
        .map((c: any) => (c.nationalId || "").toString().trim())
        .filter((nid: string) => nid.length >= 10)
    );
    const invNames = new Set(
      newInvoice.customers
        .map((c: any) => (c.arabicName || "").toString().trim())
        .filter((name: string) => name.length >= 3)
    );

    db.potentialCustomers = db.potentialCustomers.filter((p: any) => {
      const pNid = (p.nationalId || "").toString().trim();
      const pName = (p.arabicName || "").toString().trim();
      const matchNid = pNid && invNids.has(pNid);
      const matchName = pName && invNames.has(pName);
      return !(matchNid || matchName);
    });

    if (db.potentialCustomers.length !== originalCount) {
      potentialModified = true;
      console.log(`[Potential Customers] Deleted ${originalCount - db.potentialCustomers.length} potential customer(s) registered in Invoice #${nextInvoiceId}`);
    }
  }

  writeDB(db);

  // User explicit requirement: "الفواتير التى تنفذ يتم تسجيلها مباشرة على جوجل شيت وليس تسجيل محلى فقط"
  const pushed = await pushInvoicesDirectlyToSheet(db);

  // User explicit requirement: "عند عمل الفواتير التى تبدأ ب# قم بتسجيل البيانات المطلوب لورقة امان فى ورقة الشيت الخاصة بذلك"
  if (amanModified) {
    await pushAmanDirectlyToSheet(db);
  }

  if (potentialModified) {
    pushPotentialCustomersDirectlyToSheet(db).catch(err =>
      console.warn("Background potential customers sheet push notice:", err.message)
    );
  }

  res.json({ 
    status: "success", 
    invoice: newInvoice, 
    sheetSynced: pushed,
    potentialCustomers: db.potentialCustomers || []
  });
});

// 5. Update invoice: Updates directly on Google Sheet
app.put("/api/db/invoices/:id", async (req, res) => {
  const invoiceId = parseInt(req.params.id);
  const updatedInvoice = req.body;
  const db = readDB();
  
  const index = db.invoices.findIndex((inv: any) => inv.invoiceId === invoiceId);
  if (index === -1) {
    return res.status(404).json({ error: "Invoice not found" });
  }

  const prevInvoice = db.invoices[index];
  const isDeferredUpdate =
    updatedInvoice.deferredAmount !== undefined ||
    updatedInvoice.deferredPaidAmount !== undefined ||
    updatedInvoice.deferredRemaining !== undefined ||
    updatedInvoice.deferredPayments !== undefined ||
    updatedInvoice.deferredNotes !== undefined ||
    Number(prevInvoice?.deferredAmount || 0) > 0;

  db.invoices[index] = {
    ...prevInvoice,
    ...updatedInvoice,
    invoiceId // maintain the same ID
  };
  
  // Keep per-customer English name edits isolated to this invoice only; never overwrite db.dictionary.

  // User requirement: Automatically register services starting with # into Aman Report
  const amanUpdated = syncInvoiceToAmanReport(db.invoices[index], db);

  writeDB(db);

  if (isDeferredUpdate) {
    // Immediately persist deferred changes to Google Sheets (Invoices_الفواتير + Deferred_الآجل) so deferred balances are never lost
    const deferredSync = await pushDeferredDirectlyToSheet(db);
    if (amanUpdated) {
      pushAmanDirectlyToSheet(db).catch((err: any) =>
        console.warn("Background aman sheet push notice:", err.message)
      );
    }
    return res.json({
      status: "success",
      invoice: db.invoices[index],
      sheetSynced: deferredSync.sheetSynced,
      dedicatedSheetSynced: deferredSync.dedicatedSheetSynced,
      needsScriptUpdate: Boolean(deferredSync.needsScriptUpdate),
      sheetMessage: deferredSync.message,
    });
  }

  // Return response immediately so non-deferred interactions are instantaneous
  res.json({ status: "success", invoice: db.invoices[index] });

  // Record directly on Google Sheet in background without delaying client response
  pushInvoicesDirectlyToSheet(db).catch((err: any) =>
    console.warn("Background invoices sheet push notice:", err.message)
  );

  if (amanUpdated) {
    pushAmanDirectlyToSheet(db).catch((err: any) =>
      console.warn("Background aman sheet push notice:", err.message)
    );
  }
});

// 6. Delete invoice: Updates directly on Google Sheet
app.delete("/api/db/invoices/:id", async (req, res) => {
  const invoiceId = parseInt(req.params.id);
  const db = readDB();
  
  const filtered = db.invoices.filter((inv: any) => inv.invoiceId !== invoiceId);
  if (db.invoices.length === filtered.length) {
    return res.status(404).json({ error: "Invoice not found" });
  }

  db.invoices = filtered;
  if (Array.isArray(db.amanReport)) {
    db.amanReport = db.amanReport.filter((r: any) => r.invoiceId !== invoiceId);
  }
  writeDB(db);

  // User explicit requirement: Record directly on Google Sheet
  await pushInvoicesDirectlyToSheet(db);

  res.json({ status: "success", message: "Invoice deleted" });
});

// 7. Services CRUD endpoints
app.post("/api/db/services", (req, res) => {
  const service = req.body;
  const db = readDB();
  service.id = "srv-" + Date.now();
  db.services.push(service);
  writeDB(db);
  triggerBackgroundWebhookSync(db, `إضافة خدمة جديدة لكتالوج الخدمات: ${service.name}`);
  res.json({ status: "success", service });
});

app.put("/api/db/services/:id", (req, res) => {
  const id = req.params.id;
  const updatedService = req.body;
  const db = readDB();
  
  const index = db.services.findIndex((srv: any) => srv.id === id);
  if (index === -1) {
    return res.status(404).json({ error: "Service not found" });
  }

  db.services[index] = { ...db.services[index], ...updatedService, id };
  writeDB(db);
  triggerBackgroundWebhookSync(db, `تعديل خدمة بالكتالوج: ${db.services[index].name}`);
  res.json({ status: "success", service: db.services[index] });
});

app.delete("/api/db/services/:id", (req, res) => {
  const id = req.params.id;
  const db = readDB();
  const deletedService = db.services.find((srv: any) => srv.id === id);
  db.services = db.services.filter((srv: any) => srv.id !== id);
  writeDB(db);
  triggerBackgroundWebhookSync(db, `حذف خدمة من الكتالوج: ${deletedService?.name || id}`);
  res.json({ status: "success", message: "Service deleted" });
});

// Reorder services endpoint
app.post("/api/db/services/reorder", (req, res) => {
  const { services: reorderedServices, serviceIds } = req.body;
  const db = readDB();

  if (Array.isArray(reorderedServices) && reorderedServices.length > 0) {
    db.services = reorderedServices.map((s: any, idx: number) => ({
      ...s,
      order: idx + 1
    }));
  } else if (Array.isArray(serviceIds) && serviceIds.length > 0) {
    const serviceMap = new Map<string, any>((db.services || []).map((s: any) => [s.id, s]));
    const newServices: any[] = [];
    serviceIds.forEach((id: string, idx: number) => {
      const s = serviceMap.get(id);
      if (s) {
        s.order = idx + 1;
        newServices.push(s);
        serviceMap.delete(id);
      }
    });
    // Add any remaining services that weren't in serviceIds
    serviceMap.forEach((s: any) => {
      s.order = newServices.length + 1;
      newServices.push(s);
    });
    db.services = newServices;
  }

  writeDB(db);
  triggerBackgroundWebhookSync(db, "إعادة ترتيب كتالوج الخدمات");
  res.json({ status: "success", services: db.services });
});

// Government Fines endpoints (for passport services #)
app.get("/api/db/government-fines", (req, res) => {
  const db = readDB();
  res.json(db.governmentFines || initialData.governmentFines);
});

app.post("/api/db/government-fines", async (req, res) => {
  const fines = req.body;
  if (!Array.isArray(fines)) {
    return res.status(400).json({ error: "Invalid fines data, expected array" });
  }
  const db = readDB();
  db.governmentFines = fines;
  writeDB(db);

  // Directly push to Google Sheets GovernmentFines tab
  await pushFinesDirectlyToSheet(db);

  res.json({ status: "success", governmentFines: db.governmentFines });
});

// 8. Collection Closings endpoint
app.post("/api/db/closings", (req, res) => {
  const closing = req.body;
  const db = readDB();
  closing.id = "cls-" + Date.now();
  closing.closeDate = new Date().toISOString().split("T")[0];
  db.collectionClosings.push(closing);
  writeDB(db);
  triggerBackgroundWebhookSync(db, "تقفيل خزينة وحفظ إيرادات");
  res.json({ status: "success", closing });
});

// 9. Dictionary updates (supports saving alternate English spellings as suggestions without losing primary spelling)
app.post("/api/db/dictionary", (req, res) => {
  const { arabic, english, items, mode } = req.body || {};
  const defaultMode: "suggest" | "replace" = mode === "replace" ? "replace" : "suggest";
  const db = readDB();
  db.dictionary = Array.isArray(db.dictionary) ? db.dictionary : [];

  const normalizeArabic = (str: string) => {
    return (str || "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .trim();
  };

  const rawList: { arabic: string; english: string; mode?: "suggest" | "replace" }[] = [];
  if (Array.isArray(items)) {
    for (const it of items) {
      if (it && typeof it.arabic === "string" && typeof it.english === "string") {
        rawList.push({
          arabic: it.arabic,
          english: it.english,
          mode: it.mode === "replace" ? "replace" : it.mode === "suggest" ? "suggest" : defaultMode,
        });
      }
    }
  } else if (typeof arabic === "string" && typeof english === "string" && arabic.trim() && english.trim()) {
    rawList.push({ arabic, english, mode: mode === "suggest" ? "suggest" : "replace" });
  }

  // Break down items into atomic words (individual segments) rather than whole compound sentences
  const toAdd: { arabic: string; english: string; mode: "suggest" | "replace" }[] = [];
  for (const item of rawList) {
    const cleanArInput = item.arabic.trim().slice(0, 80);
    const cleanEnInput = item.english.trim().toUpperCase().slice(0, 80);
    if (!cleanArInput || !cleanEnInput) continue;

    const arWords = cleanArInput.split(/\s+/).filter(Boolean);
    const enWords = cleanEnInput.split(/\s+/).filter(Boolean);
    const itemMode = item.mode || defaultMode;

    if (arWords.length === 1) {
      toAdd.push({ arabic: arWords[0], english: enWords.join(""), mode: itemMode });
    } else if (arWords.length === 2 && normalizeArabic(arWords[0]) === "عبد") {
      // Keep compound "عبد ..." intact as a single dictionary entry
      toAdd.push({ arabic: cleanArInput, english: enWords.join(" "), mode: itemMode });
    } else if (arWords.length === enWords.length) {
      for (let i = 0; i < arWords.length; i++) {
        toAdd.push({ arabic: arWords[i], english: enWords[i], mode: itemMode });
      }
    } else {
      toAdd.push({ arabic: cleanArInput, english: cleanEnInput, mode: itemMode });
    }
  }

  let updated = false;
  for (const item of toAdd) {
    if (!item.arabic || !item.english) continue;
    const cleanAr = item.arabic.trim();
    const cleanEn = item.english.replace(/\s+/g, " ").trim().toUpperCase();
    const norm = normalizeArabic(cleanAr);
    if (!norm || !cleanEn) continue;

    const existingIdx = db.dictionary.findIndex((d: any) => normalizeArabic(d.arabic) === norm);
    if (existingIdx === -1) {
      db.dictionary.push({ arabic: cleanAr, english: cleanEn, alternatives: [] });
      updated = true;
    } else {
      const existing = db.dictionary[existingIdx];
      const existingPrimary = String(existing.english || "").replace(/\s+/g, " ").trim().toUpperCase();
      const existingAlts: string[] = Array.isArray(existing.alternatives)
        ? existing.alternatives
            .map((a: any) => String(a || "").replace(/\s+/g, " ").trim().toUpperCase())
            .filter((a: string) => a.length > 0 && a !== existingPrimary)
        : [];

      if (item.mode === "suggest") {
        // Keep primary spelling intact and save any different spelling as an alternative suggestion
        if (cleanEn !== existingPrimary && !existingAlts.includes(cleanEn)) {
          db.dictionary[existingIdx] = {
            ...existing,
            english: existingPrimary || cleanEn,
            alternatives: [...existingAlts, cleanEn].slice(0, 12),
          };
          updated = true;
        }
      } else {
        // Replace primary spelling while preserving the previous primary as an alternative suggestion
        const nextAlts = Array.from(
          new Set(
            [
              ...(existingPrimary && existingPrimary !== cleanEn ? [existingPrimary] : []),
              ...existingAlts.filter((a) => a !== cleanEn),
            ]
          )
        ).slice(0, 12);
        db.dictionary[existingIdx] = {
          arabic: cleanAr,
          english: cleanEn,
          alternatives: nextAlts,
        };
        updated = true;
      }
    }
  }

  if (updated) {
    writeDB(db);
    triggerBackgroundWebhookSync(db, "تحديث وحفظ قاموس الأسماء الإنجليزية والمقترحات");
  }
  res.json({ status: "success", dictionary: db.dictionary });
});

// Update an existing word in the dictionary
app.put("/api/db/dictionary", (req, res) => {
  const { originalArabic, arabic, english, alternatives } = req.body || {};
  if (typeof originalArabic !== "string" || !originalArabic.trim() || typeof english !== "string" || !english.trim()) {
    return res.status(400).json({ error: "originalArabic and english are required" });
  }
  const db = readDB();
  db.dictionary = Array.isArray(db.dictionary) ? db.dictionary : [];

  const normalizeArabic = (str: string) => {
    return (str || "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .trim();
  };

  const origNorm = normalizeArabic(originalArabic);
  const targetArabic = (typeof arabic === "string" && arabic.trim() ? arabic : originalArabic).trim().slice(0, 80);
  const targetEnglish = english.replace(/\s+/g, " ").trim().toUpperCase().slice(0, 80);

  const index = db.dictionary.findIndex((d: any) => normalizeArabic(d.arabic) === origNorm);
  if (index !== -1) {
    const prev = db.dictionary[index];
    const prevAlts: string[] = Array.isArray(alternatives)
      ? alternatives
      : Array.isArray(prev.alternatives)
        ? prev.alternatives
        : [];
    const cleanAlts = Array.from(
      new Set(
        prevAlts
          .map((a: any) => String(a || "").replace(/\s+/g, " ").trim().toUpperCase())
          .filter((a: string) => a.length > 0 && a !== targetEnglish)
      )
    ).slice(0, 12);
    db.dictionary[index] = {
      arabic: targetArabic,
      english: targetEnglish,
      alternatives: cleanAlts,
    };
  } else {
    db.dictionary.push({
      arabic: targetArabic,
      english: targetEnglish,
      alternatives: [],
    });
  }

  writeDB(db);
  triggerBackgroundWebhookSync(db, `تعديل اسم إنجليزي بالقاموس: ${targetArabic}`);
  res.json({ status: "success", dictionary: db.dictionary });
});

app.delete("/api/db/dictionary", (req, res) => {
  const { arabic } = req.body;
  if (!arabic) {
    return res.status(400).json({ error: "Arabic word is required" });
  }
  const db = readDB();
  const normalizeArabic = (str: string) => {
    return (str || "")
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .trim();
  };
  const targetNorm = normalizeArabic(arabic);
  db.dictionary = (db.dictionary || []).filter((item: any) => normalizeArabic(item.arabic) !== targetNorm);
  writeDB(db);
  triggerBackgroundWebhookSync(db, `حذف اسم من قاموس الأسماء: ${arabic}`);
  res.json({ status: "success", dictionary: db.dictionary });
});

// Helper to get Google OAuth2 Bearer token from request authorization header
function getGoogleAuthClient(req: any): { accessToken: string } | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.split(" ")[1];
  if (!token) return null;
  return { accessToken: token };
}

async function googleApiFetch(url: string, accessToken: string, options: RequestInit = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const errMsg = json?.error?.message || text || `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return json;
}

// Ensure Google Spreadsheet has the correct sheets/tabs and returns its details
async function ensureSpreadsheetExists(authClient: { accessToken: string }, spreadsheetId?: string) {
  let targetId = spreadsheetId;
  let targetUrl = "";

  if (targetId) {
    try {
      // Check if file exists in drive
      const file = await googleApiFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetId)}`,
        authClient.accessToken
      );
      if (file && file.id) {
        targetUrl = `https://docs.google.com/spreadsheets/d/${targetId}/edit`;
      }
    } catch (err) {
      console.log("Existing spreadsheet ID not found or inaccessible, will create a new one:", err);
      targetId = undefined;
    }
  }

  if (!targetId) {
    // Create new spreadsheet
    const resource = {
      properties: {
        title: "مكتب مزايا للجوازات - قاعدة البيانات الآمنة 📊",
      },
    };
    const created = await googleApiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId,spreadsheetUrl`,
      authClient.accessToken,
      {
        method: "POST",
        body: JSON.stringify(resource),
      }
    );
    targetId = created.spreadsheetId || "";
    targetUrl = created.spreadsheetUrl || "";
    console.log("Created new Google Sheet:", targetId);

    // Batch update to rename/add sheets
    try {
      await googleApiFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(targetId)}:batchUpdate`,
        authClient.accessToken,
        {
          method: "POST",
          body: JSON.stringify({
            requests: [
              {
                updateSheetProperties: {
                  properties: {
                    sheetId: 0,
                    title: "Settings"
                  },
                  fields: "title"
                }
              },
              { addSheet: { properties: { title: "Services" } } },
              { addSheet: { properties: { title: "Invoices" } } },
              { addSheet: { properties: { title: "Employees" } } },
              { addSheet: { properties: { title: "CollectionClosings" } } },
              { addSheet: { properties: { title: "Dictionary" } } }
            ]
          })
        }
      );
      console.log("Configured tabs in new Google Sheet.");
    } catch (batchErr) {
      console.error("Error creating tabs:", batchErr);
    }
  }

  return { spreadsheetId: targetId, spreadsheetUrl: targetUrl };
}

// Push local data to Google Sheets
async function pushDataToSheets(authClient: { accessToken: string }, spreadsheetId: string, db: any) {

  // 1. Settings tab
  const settingsRows = [["Key", "Value"]];
  for (const [key, val] of Object.entries(db.settings || {})) {
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      settingsRows.push([key, String(val)]);
    }
  }

  // 2. Services tab
  const servicesRows = [
    ["ID", "Name", "Government Price", "Office Fee", "Duration", "Instructions", "Delivery Days Offset", "Notes"]
  ];
  for (const srv of (db.services || [])) {
    servicesRows.push([
      srv.id || "",
      srv.name || "",
      String(srv.govPrice || 0),
      String(srv.officeFee || 0),
      srv.duration || "",
      srv.instructions || "",
      String(srv.deliveryDaysOffset || 0),
      srv.notes || ""
    ]);
  }

  // 3. Invoices tab
  const invoicesRows = [
    ["Invoice ID", "Date", "Customer Name", "Customer English Name", "Customer Phone", "Occupation", "Total Gov", "Total Office", "Total Amount", "Archive Drawer", "Status", "Created By", "Services Details"]
  ];
  for (const inv of (db.invoices || [])) {
    invoicesRows.push([
      String(inv.invoiceId || ""),
      inv.date || "",
      inv.customer?.name || "",
      inv.customer?.nameEnglish || "",
      inv.customer?.phone || "",
      inv.customer?.occupation || "",
      String(inv.totalGov || 0),
      String(inv.totalOffice || 0),
      String(inv.totalAmount || 0),
      inv.archiveLocation || "",
      inv.status || "",
      inv.employee?.name || inv.employee || "",
      JSON.stringify(inv.customer?.services || [])
    ]);
  }

  // 4. Employees tab
  const employeesRows = [
    ["Username", "Name", "Role", "Password", "Can Create Invoices", "Can Edit Invoices", "Can View Collection", "Can Manage Services", "Can View Aman Report"]
  ];
  for (const emp of (db.employees || [])) {
    employeesRows.push([
      emp.username || "",
      emp.name || "",
      emp.role || "",
      emp.password || "",
      String(emp.permissions?.canCreateInvoices || false),
      String(emp.permissions?.canEditInvoices || false),
      String(emp.permissions?.canViewCollection || false),
      String(emp.permissions?.canManageServices || false),
      String(emp.permissions?.canViewAmanReport || false)
    ]);
  }

  // 5. CollectionClosings tab
  const closingsRows = [
    ["ID", "Date", "Total Amount", "Count Invoices", "Closed By", "Notes"]
  ];
  for (const cls of (db.collectionClosings || [])) {
    closingsRows.push([
      cls.id || "",
      cls.closeDate || cls.date || "",
      String(cls.totalAmount || 0),
      String(cls.countInvoices || 0),
      cls.closedBy || "",
      cls.notes || ""
    ]);
  }

  // 6. Dictionary tab
  const dictionaryRows = [["Arabic", "English"]];
  for (const dict of (db.dictionary || [])) {
    dictionaryRows.push([dict.arabic || "", dict.english || ""]);
  }

  // Clear ranges to avoid left-over rows
  const rangesToClear = [
    "Settings!A1:Z100",
    "Services!A1:Z1000",
    "Invoices!A1:Z50000",
    "Employees!A1:Z100",
    "CollectionClosings!A1:Z5000",
    "Dictionary!A1:Z10000"
  ];

  for (const r of rangesToClear) {
    try {
      await googleApiFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(r)}:clear`,
        authClient.accessToken,
        {
          method: "POST",
          body: "{}",
        }
      );
    } catch (clearErr) {
      console.log(`Failed to clear range ${r}, might not exist yet:`, clearErr);
    }
  }

  // Write new values
  const dataToUpdate = [
    { range: "Settings!A1", values: settingsRows },
    { range: "Services!A1", values: servicesRows },
    { range: "Invoices!A1", values: invoicesRows },
    { range: "Employees!A1", values: employeesRows },
    { range: "CollectionClosings!A1", values: closingsRows },
    { range: "Dictionary!A1", values: dictionaryRows }
  ];

  await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    authClient.accessToken,
    {
      method: "POST",
      body: JSON.stringify({
        valueInputOption: "RAW",
        data: dataToUpdate
      }),
    }
  );
}

// Pull data from Google Sheets
async function pullDataFromSheets(authClient: { accessToken: string }, spreadsheetId: string) {
  const ranges = [
    "Settings!A1:B100",
    "Services!A1:H1000",
    "Invoices!A1:M50000",
    "Employees!A1:I100",
    "CollectionClosings!A1:F5000",
    "Dictionary!A1:B10000"
  ];
  const params = new URLSearchParams();
  for (const r of ranges) {
    params.append("ranges", r);
  }
  const responseData = await googleApiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`,
    authClient.accessToken
  );

  const valueRanges = responseData.valueRanges || [];
  const db: any = {
    settings: {},
    services: [],
    invoices: [],
    employees: [],
    collectionClosings: [],
    dictionary: []
  };

  // 1. Settings parsing
  const settingsValues = valueRanges[0]?.values || [];
  if (settingsValues.length > 1) {
    for (let i = 1; i < settingsValues.length; i++) {
      const [key, val] = settingsValues[i];
      if (key) {
        let parsedVal: any = val;
        if (val === "true") parsedVal = true;
        else if (val === "false") parsedVal = false;
        else if (!isNaN(Number(val)) && val.trim() !== "") parsedVal = Number(val);
        db.settings[key] = parsedVal;
      }
    }
  }

  // 2. Services parsing
  const servicesValues = valueRanges[1]?.values || [];
  if (servicesValues.length > 1) {
    for (let i = 1; i < servicesValues.length; i++) {
      const [id, name, govPrice, officeFee, duration, instructions, deliveryDaysOffset, notes] = servicesValues[i];
      if (id && name) {
        db.services.push({
          id,
          name,
          govPrice: Number(govPrice || 0),
          officeFee: Number(officeFee || 0),
          duration: duration || "",
          instructions: instructions || "",
          deliveryDaysOffset: Number(deliveryDaysOffset || 0),
          notes: notes || ""
        });
      }
    }
  }

  // 3. Invoices parsing
  const invoicesValues = valueRanges[2]?.values || [];
  if (invoicesValues.length > 1) {
    for (let i = 1; i < invoicesValues.length; i++) {
      const [invoiceId, date, customerName, customerEnglishName, customerPhone, occupation, totalGov, totalOffice, totalAmount, archiveLocation, status, employeeName, servicesDetails] = invoicesValues[i];
      if (invoiceId) {
        let servicesArray = [];
        try {
          servicesArray = servicesDetails ? JSON.parse(servicesDetails) : [];
        } catch (e) {
          console.warn("Failed to parse services JSON for invoice:", invoiceId);
        }

        db.invoices.push({
          invoiceId: Number(invoiceId),
          date: date || "",
          customer: {
            name: customerName || "",
            nameEnglish: customerEnglishName || "",
            phone: customerPhone || "",
            occupation: occupation || "",
            services: servicesArray
          },
          totalGov: Number(totalGov || 0),
          totalOffice: Number(totalOffice || 0),
          totalAmount: Number(totalAmount || 0),
          archiveLocation: archiveLocation || "",
          status: status || "",
          employee: employeeName || "",
          notificationSent: false
        });
      }
    }
  }

  // 4. Employees parsing
  const employeesValues = valueRanges[3]?.values || [];
  if (employeesValues.length > 1) {
    for (let i = 1; i < employeesValues.length; i++) {
      const [username, name, role, password, canCreateInvoices, canEditInvoices, canViewCollection, canManageServices, canViewAmanReport] = employeesValues[i];
      if (username && name) {
        db.employees.push({
          username,
          name,
          role: role || "employee",
          password: password || undefined,
          permissions: {
            canCreateInvoices: canCreateInvoices === "true",
            canEditInvoices: canEditInvoices === "true",
            canViewCollection: canViewCollection === "true",
            canManageServices: canManageServices === "true",
            canViewAmanReport: canViewAmanReport === "true"
          }
        });
      }
    }
  }

  // 5. CollectionClosings parsing
  const closingsValues = valueRanges[4]?.values || [];
  if (closingsValues.length > 1) {
    for (let i = 1; i < closingsValues.length; i++) {
      const [id, date, totalAmount, countInvoices, closedBy, notes] = closingsValues[i];
      if (id) {
        db.collectionClosings.push({
          id,
          closeDate: date || "",
          totalAmount: Number(totalAmount || 0),
          countInvoices: Number(countInvoices || 0),
          closedBy: closedBy || "",
          notes: notes || ""
        });
      }
    }
  }

  // 6. Dictionary parsing
  const dictionaryValues = valueRanges[5]?.values || [];
  if (dictionaryValues.length > 1) {
    for (let i = 1; i < dictionaryValues.length; i++) {
      const [arabic, english] = dictionaryValues[i];
      if (arabic) {
        db.dictionary.push({ arabic, english });
      }
    }
  }

  return db;
}

// 10. Update Google Sheets sync setup
app.post("/api/sheets/connect", async (req, res) => {
  const authClient = getGoogleAuthClient(req);
  if (!authClient) {
    return res.status(401).json({ error: "Unauthorized Google access token" });
  }

  try {
    const db = readDB();
    const { spreadsheetId, spreadsheetUrl } = await ensureSpreadsheetExists(authClient, db.settings.googleSheetId);
    
    db.settings.googleSheetId = spreadsheetId;
    db.settings.googleSheetUrl = spreadsheetUrl;
    db.settings.googleSheetsConnected = true;
    writeDB(db);

    res.json({
      status: "success",
      message: "تم ربط وتجهيز ملف جوجل شيت بنجاح 📊",
      settings: db.settings
    });
  } catch (err: any) {
    console.error("Error in connect sheets:", err);
    res.status(500).json({ error: "حدث خطأ أثناء الربط بجوجل شيت: " + err.message });
  }
});

app.post("/api/sheets/push", async (req, res) => {
  const authClient = getGoogleAuthClient(req);
  if (!authClient) {
    return res.status(401).json({ error: "Unauthorized Google access token" });
  }

  try {
    const db = readDB();
    const spreadsheetId = db.settings.googleSheetId;
    if (!spreadsheetId) {
      return res.status(400).json({ error: "يرجى ربط جوجل شيت أولاً قبل محاولة تصدير البيانات." });
    }

    await pushDataToSheets(authClient, spreadsheetId, db);
    res.json({ status: "success", message: "تم تصدير ونسخ كافة الإعدادات والعمليات والبيانات إلى جوجل شيت بنجاح! 🚀" });
  } catch (err: any) {
    console.error("Error pushing to sheets:", err);
    res.status(500).json({ error: "حدث خطأ أثناء تصدير البيانات: " + err.message });
  }
});

app.post("/api/sheets/pull", async (req, res) => {
  const authClient = getGoogleAuthClient(req);
  if (!authClient) {
    return res.status(401).json({ error: "Unauthorized Google access token" });
  }

  try {
    const db = readDB();
    const spreadsheetId = db.settings.googleSheetId;
    if (!spreadsheetId) {
      return res.status(400).json({ error: "يرجى ربط جوجل شيت أولاً قبل محاولة استيراد البيانات." });
    }

    const sheetsDB = await pullDataFromSheets(authClient, spreadsheetId);
    
    // Retain google sheets settings info locally
    sheetsDB.settings.googleSheetId = db.settings.googleSheetId;
    sheetsDB.settings.googleSheetUrl = db.settings.googleSheetUrl;
    sheetsDB.settings.googleSheetsConnected = true;

    // Save to local file
    writeDB(sheetsDB);

    res.json({
      status: "success",
      message: "تم استيراد ومزامنة البيانات بالكامل من جوجل شيت واعتمادها كقاعدة البيانات النشطة! 📥",
      db: sheetsDB
    });
  } catch (err: any) {
    console.error("Error pulling from sheets:", err);
    res.status(500).json({ error: "حدث خطأ أثناء استيراد البيانات: " + err.message });
  }
});

// Google Apps Script Webhook Helpers & Endpoints
async function pushToGoogleWebhook(webhookUrl: string, db: any) {
  try {
    const wireInvoices = attachDeferredWireBackup(db.invoices || []);
    const deferredRecords = extractDeferredRecordsFromInvoices(db.invoices || []);
    const response = await fetchWithTimeout(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: JSON.stringify({
        action: "push",
        db: {
          ...db,
          invoices: wireInvoices,
          deferredRecords,
        },
        services: db.services || [],
        settings: db.settings || {},
        dictionary: db.dictionary || [],
        invoices: wireInvoices,
        deferredRecords,
        collectionClosings: db.collectionClosings || [],
        governmentFines: db.governmentFines || [],
        amanReport: db.amanReport || [],
        amanPostponedRows: db.amanPostponedRows || [],
        employees: db.employees || []
      }),
      redirect: "follow",
    }, 25000);

    const text = await response.text();
    let result: any;
    try {
      result = JSON.parse(text);
    } catch {
      if (text.includes("Script function not found")) {
        throw new Error("دالة الحفظ غير مفعلة بالسكربت (Script function not found: doPost). السبب: يلزم بعد لصق الكود في Apps Script الضغط على نشر (Deploy) > إدارة عمليات النشر (Manage deployments) وتعديل الإصدار إلى New version.");
      }
      if (text.includes("Authorization is required") || text.includes("accounts.google.com")) {
        throw new Error("يتطلب السكربت إذناً أو تسجيل دخول: يرجى ضبط خيار 'Who has access' على 'Anyone' (أي شخص) عند نشر السكربت.");
      }
      if (text.includes("<!DOCTYPE") || text.includes("<html")) {
        throw new Error("استجاب جوجل بصفحة خطأ ويب وليس بتطبيق سكربت نشط. تأكد من نشر السكربت كتطبيق ويب (Web app).");
      }
      result = { status: "success", message: text };
    }

    if (result && result.error) {
      throw new Error(result.error);
    }
    return result;
  } catch (err: any) {
    console.error("Webhook push error:", err);
    throw new Error(err.message || "تعذر إرسال البيانات إلى رابط السكربت");
  }
}

async function pullFromGoogleWebhook(webhookUrl: string) {
  try {
    const response = await fetchWithTimeout(webhookUrl, {
      method: "GET",
      redirect: "follow",
    }, 25000);

    const text = await response.text();
    let result: any;
    try {
      result = JSON.parse(text);
    } catch {
      if (text.includes("Script function not found")) {
        throw new Error("دالة الاستيراد غير مفعلة بالسكربت (Script function not found: doGet). يرجى التأكد من لصق الكود المحدث في Apps Script ثم تحديث النشر Deploy.");
      }
      if (text.includes("Authorization is required") || text.includes("accounts.google.com")) {
        throw new Error("يتطلب السكربت إذن وصول: تأكد من اختيار 'Anyone' (أي شخص) في Who has access عند نشر السكربت.");
      }
      throw new Error("استجابة غير صالحة من السكربت: " + text.slice(0, 120));
    }

    if (!result || !result.db) {
      throw new Error("لم يتم العثور على حقل البيانات db في استجابة السكربت.");
    }
    if (Array.isArray(result.db.invoices)) {
      result.db.invoices = hydrateAndCleanPulledInvoices(
        result.db.invoices,
        result.db.deferredRecords
      );
    }
    return result.db;
  } catch (err: any) {
    console.error("Webhook pull error:", err);
    throw new Error(err.message || "تعذر سحب البيانات من رابط السكربت");
  }
}

let syncTimeout: NodeJS.Timeout | null = null;
let pendingReasons: string[] = [];

// User strict directive:
// "لا تقم بعمل مزامنة وحفظ تلقائي للبيانات والخدمات كلها الى ملف جوجل شيت لا تعمل مزامنة نهائيا الا عند الضغط على حفظ 
// حالة واحدة فقط اللى تحفظها تلقائيا هو كشف امان بعد الخروج من الخلية اللى يتم الكتابة بها"
function triggerBackgroundWebhookSync(_db: any, _reason: string = "حفظ البيانات") {
  // Automatic background syncing of services, invoices, dictionary, etc. is strictly disabled.
  // Full data synchronization ONLY occurs when the user explicitly clicks a "حفظ" button.
  // The ONLY automatic sync permitted is Aman Report (/api/sheets/webhook/sync-aman) on cell blur.
  return;
}

// Webhook test connection endpoint
app.post("/api/sheets/webhook/test", async (req, res) => {
  const { webhookUrl } = req.body;
  if (!webhookUrl || !webhookUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت صالح يبدأ بـ https://" });
  }

  try {
    const testResponse = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "test" }),
      redirect: "follow",
    });

    const text = await testResponse.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      if (text.includes("Script function not found")) {
        return res.status(400).json({ 
          error: "تم الوصول إلى رابط السكربت ولكن ظهرت رسالة جوجل: (Script function not found: doPost).\nالسبب: كود السكربت لم يُنشر بالإصدار الجديد بعد لصقه. يرجى مسح أي كود قديم في Apps Script، ولصق الكود الجديد، ثم الضغط على زر نشر (Deploy) > إدارة عمليات النشر (Manage deployments) > الضغط على أيقونة القلم (Edit) > واختيار إصدار جديد (New version) ثم الضغط على نشر (Deploy)." 
        });
      }
      if (text.includes("Authorization is required") || text.includes("accounts.google.com")) {
        return res.status(400).json({ 
          error: "إذن الوصول للسكربت غير متاح: عند نشر السكربت (Deploy) يجب أن تختار في خانة 'Who has access' (من يمكنه الوصول) الخيار: 'Anyone' (أي شخص) حتى يتمكن البرنامج من الاتصال والتسجيل دون الحاجة لطلب إذن في كل مرة." 
        });
      }
      if (text.includes("<!DOCTYPE") || text.includes("<html")) {
        return res.status(400).json({ 
          error: "الرابط المدخل فتح صفحة إنترنت عادية وليس رابط تطبيق سكربت ويب نشط. تأكد من نسخ رابط تطبيق الويب (Web app URL) الناتج عن خيار Deploy." 
        });
      }
      data = { status: "success", message: text };
    }

    if (data && data.error) {
      return res.status(400).json({ error: "خطأ من السكربت: " + data.error });
    }

    res.json({
      status: "success",
      message: data.message || "تم اختبار الاتصال بالسكربت بنجاح وقاعدة البيانات مستعدة للتخزين! 📊",
      data,
    });
  } catch (err: any) {
    console.error("Webhook test failed:", err);
    res.status(500).json({ error: "فشل اختبار الاتصال بالرابط: " + err.message });
  }
});

// Webhook Push DB Endpoint
app.post("/api/sheets/webhook/push", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً." });
  }

  try {
    const result = await pushToGoogleWebhook(targetUrl, db);
    res.json({
      status: "success",
      message: result.message || "تم تصدير وحفظ كامل البيانات في جوجل شيت بنجاح! 🚀",
      result,
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل تصدير البيانات إلى السكربت: " + err.message });
  }
});

// Dedicated Webhook Sync Dictionary Endpoint
app.post("/api/sheets/webhook/sync-dictionary", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    // 1. Send push containing ONLY dictionary to avoid touching services or other sheets
    await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_dictionary",
        dictionary: db.dictionary || [],
      }),
      redirect: "follow",
    });

    // 2. Test pulling back to check if the dictionary was actually saved in the Google Sheet tab
    let savedInSheet = false;
    let sheetDictCount = 0;
    try {
      const pulledDB = await pullFromGoogleWebhook(targetUrl);
      sheetDictCount = Array.isArray(pulledDB?.dictionary) ? pulledDB.dictionary.length : 0;
      if (sheetDictCount > 0) {
        savedInSheet = true;
      }
    } catch (e) {
      console.log("Could not pull to verify sheet dictionary:", e);
    }

    if (savedInSheet) {
      return res.json({
        status: "success",
        savedInSheet: true,
        count: sheetDictCount,
        message: `تم تسجيل وتأكيد حفظ ${sheetDictCount} اسماً في ورقة (Dictionary_قاموس_الاسماء) بملف جوجل شيت بنجاح! 📖✅`
      });
    } else {
      return res.json({
        status: "warning",
        savedInSheet: false,
        count: db.dictionary?.length || 0,
        message: `تم إرسال القاموس بنجاح (${db.dictionary?.length || 0} اسماً)، ولكن ملف جوجل شيت لديك لا يزال يعمل بالنسخة القديمة من كود السكربت التي تفتقر لكود ورقة القاموس.\nلتسجيل القاموس: يرجى فتح ملف جوجل شيت > Apps Script > ولصق الكود البرمجي المحدث من الأسفل، ثم الضغط على (Deploy > New version) ليتم إنشاء وحفظ الأسماء فوراً في ورقة Dictionary_قاموس_الاسماء.`
      });
    }
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال القاموس إلى السكربت: " + err.message });
  }
});

// Dedicated Webhook Sync Settings Endpoint
app.post("/api/sheets/webhook/sync-settings", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً." });
  }

  try {
    // 1. Send push containing ONLY settings to update the settings sheet
    await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_settings",
        settings: db.settings,
        db: { settings: db.settings }
      }),
      redirect: "follow",
    });

    // 2. Test pulling back to check if settings were saved in the sheet
    let savedInSheet = false;
    try {
      const pulledDB = await pullFromGoogleWebhook(targetUrl);
      const s = pulledDB?.settings || {};
      if (s.headerText || s.subHeaderText || s.welcomeMessage || s.welcomePassportMessage || s.readyMessage || s.footerText) {
        savedInSheet = true;
      }
    } catch (e) {
      console.log("Could not pull to verify sheet settings:", e);
    }

    if (savedInSheet) {
      return res.json({
        status: "success",
        savedInSheet: true,
        message: "تم حفظ وتحديث إعدادات وبيانات المكتب في ورقة (Settings_الاعدادات_والرسائل) بملف جوجل شيت بنجاح! 💾✅"
      });
    } else {
      return res.json({
        status: "warning",
        savedInSheet: false,
        message: "تم إرسال الإعدادات بنجاح إلى السكربت. إذا لم تظهر ورقة Settings_الاعدادات_والرسائل في ملف جوجل شيت، يرجى تحديث كود Apps Script بالنسخة المحدثة ثم اختيار (Deploy > New version)."
      });
    }
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال الإعدادات إلى السكربت: " + err.message });
  }
});

// Dedicated Webhook Sync Government Fines Endpoint
app.post("/api/sheets/webhook/sync-fines", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    const fines = db.governmentFines || initialData.governmentFines;
    const response = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_fines",
        governmentFines: fines,
        db: { governmentFines: fines }
      }),
      redirect: "follow",
    });

    const text = await response.text();
    let data: any = {};
    try { data = JSON.parse(text); } catch { data = { message: text }; }

    if (
      text.includes("غير معروف") || 
      text.includes("Unknown action") || 
      (data && data.error && String(data.error).includes("غير معروف"))
    ) {
      console.log("push_fines not recognized by older script, falling back to full push...");
      try {
        await pushToGoogleWebhook(targetUrl, db);
      } catch (fbErr) {
        console.warn("Fallback push fines error:", fbErr);
      }
    }

    return res.json({
      status: "success",
      savedInSheet: true,
      count: fines.length,
      message: `تم تسجيل وتأكيد حفظ ${fines.length} بند غرامة في ورقة (GovernmentFines_الغرامات_الحكومية) بملف جوجل شيت بنجاح! ⚖️✅`
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال بنود الغرامات إلى السكربت: " + err.message });
  }
});

// Dedicated Webhook Sync Employees Endpoint
app.post("/api/sheets/webhook/sync-employees", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  const syncResult = await syncEmployeesListToWebhook(targetUrl, db);
  if (!syncResult.sheetSynced) {
    return res.status(syncResult.needsScriptUpdate ? 400 : 500).json({
      error: syncResult.sheetError || syncResult.message,
      needsScriptUpdate: Boolean(syncResult.needsScriptUpdate),
      savedInSheet: false
    });
  }

  return res.json({
    status: "success",
    savedInSheet: true,
    count: syncResult.count,
    message: syncResult.message
  });
});

// Dedicated Webhook Pull Employees Endpoint
app.post("/api/sheets/webhook/pull-employees", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    const pulledDB = await pullFromGoogleWebhook(targetUrl);
    if (pulledDB && Array.isArray(pulledDB.employees) && pulledDB.employees.length > 0) {
      // Merge with existing passwords if pulled sheet didn't include password
      const mergedEmployees = pulledDB.employees.map((pEmp: any) => {
        const pUName = String(pEmp.username || "").trim().toLowerCase();
        const local = (db.employees || []).find((e: any) => String(e.username || "").trim().toLowerCase() === pUName);
        return {
          ...pEmp,
          password: (pEmp.password && String(pEmp.password).trim()) ? String(pEmp.password).trim() : (local?.password || "")
        };
      });
      db.employees = mergedEmployees;
      writeDB(db);

      return res.json({
        status: "success",
        message: `تم استيراد وتحديث ${mergedEmployees.length} حساب موظف وصلاحياتهم من شيت جوجل درايف بنجاح! 📥`,
        employees: mergedEmployees,
        count: mergedEmployees.length
      });
    }

    return res.json({
      status: "success",
      message: "لم يتم العثور على موظفين في شيت جوجل درايف، تم الاحتفاظ بالموظفين الحاليين.",
      employees: db.employees || [],
      count: db.employees?.length || 0
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل استيراد بيانات الموظفين من السكربت: " + err.message });
  }
});

// Dedicated Webhook Sync Aman Report Endpoint (Direct Save to Google Sheets)
// Helper function to normalize any date format to YYYY-MM-DD
function normalizeDateToYMD(dStr: string | undefined): string {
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

// Dedicated Webhook Sync Aman Report Endpoint
app.post("/api/sheets/webhook/sync-aman", async (req, res) => {
  const { webhookUrl, dateFrom, dateTo, amanRows } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    // 1. Immediately cache in local database
    if (Array.isArray(amanRows)) {
      db.amanReport = amanRows;
      writeDB(db);
    }

    // 2. Push to Google Sheet Webhook
    const response = await fetch(targetUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "push_aman",
        dateFrom: dateFrom || "",
        dateTo: dateTo || "",
        amanRows: Array.isArray(amanRows) ? amanRows : [],
      }),
      redirect: "follow",
    });

    const text = await response.text();
    let data: any = {};
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }

    // Fallback if older Apps Script returned "إجراء غير معروف"
    if (
      text.includes("غير معروف") || 
      text.includes("Unknown action") || 
      (data && data.error && String(data.error).includes("غير معروف"))
    ) {
      console.log("push_aman not recognized by older script version, falling back to full push...");
      try {
        await pushToGoogleWebhook(targetUrl, db);
      } catch (fbErr) {
        console.warn("Fallback push error:", fbErr);
      }
    }

    res.json({
      status: "success",
      message: data.message || "تم تسجيل وتحديث كشف أمان في الداتا شيت بجوجل شيت مباشرة بنجاح! 📑✅",
      data,
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال كشف أمان إلى السكربت: " + err.message });
  }
});

// Dedicated Webhook Pull Aman Report Endpoint (Direct Load from Google Sheets)
app.post("/api/sheets/webhook/pull-aman", async (req, res) => {
  const { webhookUrl, dateFrom, dateTo } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    const pulledDB = await pullFromGoogleWebhook(targetUrl);
    let rawAman: any[] = [];
    if (pulledDB && Array.isArray(pulledDB.amanReport) && pulledDB.amanReport.length > 0) {
      rawAman = pulledDB.amanReport;
    }

    // Helper to extract Aman rows from invoices
    const extractFromInvoices = (invoicesList: any[]) => {
      const extracted: any[] = [];
      if (!Array.isArray(invoicesList)) return extracted;
      invoicesList.forEach((inv: any) => {
        if (!inv.customers || !Array.isArray(inv.customers)) return;
        inv.customers.forEach((cust: any, cIdx: number) => {
          if (!cust.services || !Array.isArray(cust.services)) return;
          const amanSrv = cust.services.find((s: any) => {
            const sName = String(s.serviceId || "").trim();
            return sName.startsWith("#") && !sName.startsWith("##");
          });
          if (amanSrv) {
            const srvName = String(amanSrv.serviceId || "");
            const isUrgent = srvName.includes("مستعجل") || srvName.includes("عاجل") || srvName.includes("سريع") || srvName.includes("فورى");
            const hasFine = !!(amanSrv.fineName || (amanSrv.fineAmount && amanSrv.fineAmount > 0));
            extracted.push({
              id: `inv-${inv.invoiceId}-c-${cIdx}`,
              arabicName: cust.arabicName || "",
              birthDate: cust.birthDate || "",
              notes: amanSrv.notes || "",
              invoiceId: inv.invoiceId,
              customerIndex: cIdx,
              date: inv.date || "",
              serviceType: isUrgent ? "سريع" : "عادي",
              hasFine,
              fineName: amanSrv.fineName || "",
              fineAmount: amanSrv.fineAmount || 0,
            });
          }
        });
      });
      return extracted;
    };

    // 1. Prefer pulledDB.amanReport from Google Sheets
    // 2. If empty in pulled sheet, use local db.amanReport
    // 3. User explicit requirement: "بيانات كشف امان تجيبة من ورقة الشيت الخاصة به وليس من الفاتورة نفسها فى كل مرة"
    if (rawAman.length === 0 && db && Array.isArray(db.amanReport) && db.amanReport.length > 0) {
      rawAman = db.amanReport;
    }

    // Only on brand-new setup where neither sheet nor db had any Aman report:
    if (rawAman.length === 0 && (!db.amanReport || db.amanReport.length === 0)) {
      if (pulledDB && Array.isArray(pulledDB.invoices) && pulledDB.invoices.length > 0) {
        rawAman = extractFromInvoices(pulledDB.invoices);
      } else if (db && Array.isArray(db.invoices) && db.invoices.length > 0) {
        rawAman = extractFromInvoices(db.invoices);
      }
    }

    // Enrich rows with serviceType and fine details from invoices if not already present
    const allInvoices = [
      ...(pulledDB?.invoices && Array.isArray(pulledDB.invoices) ? pulledDB.invoices : []),
      ...(db?.invoices && Array.isArray(db.invoices) ? db.invoices : []),
    ];

    // Index local aman rows by invoiceId or name to preserve passportSerial
    const localAmanMap = new Map<string, any>();
    if (Array.isArray(db.amanReport)) {
      db.amanReport.forEach((r: any) => {
        if (r.invoiceId) localAmanMap.set(`inv-${r.invoiceId}-${r.customerIndex ?? 0}`, r);
        if (r.arabicName) localAmanMap.set(`name-${r.arabicName.trim()}`, r);
      });
    }

    rawAman.forEach((row: any) => {
      const local =
        (row.invoiceId ? localAmanMap.get(`inv-${row.invoiceId}-${row.customerIndex ?? 0}`) : null) ||
        (row.arabicName ? localAmanMap.get(`name-${row.arabicName.trim()}`) : null);

      // Retain or restore isReviewed checkmark
      if (row.isReviewed === undefined) {
        row.isReviewed = Boolean(local?.isReviewed);
      }

      // Retain or restore passportSerial (legacy compatibility)
      if (!row.passportSerial) {
        row.passportSerial = local?.passportSerial || "";
      }

      if (!row.serviceType || row.hasFine === undefined) {
        let matchedInv = row.invoiceId ? allInvoices.find((i: any) => i.invoiceId === row.invoiceId) : undefined;
        if (!matchedInv && row.arabicName) {
          matchedInv = allInvoices.find((i: any) => i.customers?.some((c: any) => c.arabicName === row.arabicName));
        }
        if (matchedInv && Array.isArray(matchedInv.customers)) {
          const cust = matchedInv.customers.find((c: any) => c.arabicName === row.arabicName) || matchedInv.customers[0];
          if (cust && Array.isArray(cust.services)) {
            const amanSrv = cust.services.find((s: any) => {
              const sName = String(s.serviceId || "").trim();
              return sName.startsWith("#") && !sName.startsWith("##");
            });
            if (amanSrv) {
              const srvName = String(amanSrv.serviceId || "");
              row.serviceType = (srvName.includes("مستعجل") || srvName.includes("عاجل") || srvName.includes("سريع") || srvName.includes("فورى")) ? "سريع" : "عادي";
              row.hasFine = !!(amanSrv.fineName || (amanSrv.fineAmount && amanSrv.fineAmount > 0));
              row.fineName = amanSrv.fineName || "";
              row.fineAmount = amanSrv.fineAmount || 0;
            }
          }
        }
        if (!row.serviceType) row.serviceType = "عادي";
        if (row.hasFine === undefined) row.hasFine = false;
      }
    });

    // Cache into local database
    if (rawAman.length > 0) {
      db.amanReport = rawAman;
      writeDB(db);
    }

    // Filter by date range using normalized YYYY-MM-DD
    const fromYMD = normalizeDateToYMD(dateFrom);
    const toYMD = normalizeDateToYMD(dateTo);
    let filteredAman = rawAman;

    if (fromYMD && toYMD) {
      filteredAman = rawAman.filter((row: any) => {
        if (!row.date) return true; // keep if no specific date set
        const rowYMD = normalizeDateToYMD(row.date);
        if (!rowYMD) return true;
        return rowYMD >= fromYMD && rowYMD <= toYMD;
      });
    }

    res.json({
      status: "success",
      rows: filteredAman,
      allRowsCount: rawAman.length,
      totalRows: filteredAman.length,
      message: `تم جلب وتحميل ${filteredAman.length} صفاً من كشف أمان من جوجل شيت مباشرة! 📊📥`
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل جلب بيانات كشف أمان من جوجل شيت: " + err.message });
  }
});

// --- Dedicated Aman Report Local Endpoints ---
// GET all Aman report rows from local DB cache
app.get("/api/db/aman", (req, res) => {
  const db = readDB();
  res.json({
    status: "success",
    rows: db.amanReport || [],
  });
});

// POST save Aman report rows (Dedicated Save Button: "الحفظ يكون بتخصيص زرار للحفظ بعد ما اخلص كل المطلوب اضغط حفظ")
app.post("/api/db/aman", async (req, res) => {
  const { rows, postponedRows, syncWithSheets } = req.body;
  const db = readDB();
  if (Array.isArray(rows)) {
    db.amanReport = rows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
  }
  if (Array.isArray(postponedRows)) {
    db.amanPostponedRows = postponedRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
  }
  writeDB(db);

  let sheetSyncResult: any = null;
  if (syncWithSheets) {
    if (Array.isArray(postponedRows)) {
      sheetSyncResult = await pushAmanAndPostponedDirectlyToSheet(db);
    } else {
      sheetSyncResult = await pushAmanDirectlyToSheet(db);
    }
  }

  res.json({
    status: "success",
    rows: db.amanReport || [],
    postponedRows: db.amanPostponedRows || [],
    sheetSyncResult,
    message: "تم حفظ وتحديث كشف أمان في ورقة الشيت بنجاح! 💾✅",
  });
});

// --- Dedicated Aman Postponed Names (الأسماء المرحلة من كشف أمان) Endpoints ---
// GET all postponed names from local DB
app.get("/api/db/aman-postponed", (req, res) => {
  const db = readDB();
  res.json({
    status: "success",
    postponedRows: db.amanPostponedRows || [],
  });
});

// POST save / update postponed names
app.post("/api/db/aman-postponed", async (req, res) => {
  const { postponedRows, syncWithSheets } = req.body;
  const db = readDB();
  if (Array.isArray(postponedRows)) {
    db.amanPostponedRows = postponedRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
    writeDB(db);
  }

  // Directly push to Google Sheets postponed tab
  if (syncWithSheets) {
    await pushPostponedDirectlyToSheet(db);
  }

  res.json({
    status: "success",
    postponedRows: db.amanPostponedRows || [],
    message: "تم حفظ الأسماء المرحلة بنجاح وتحديثها في جوجل شيت",
  });
});

// DELETE single postponed name
app.delete("/api/db/aman-postponed/:id", async (req, res) => {
  const { id } = req.params;
  const db = readDB();
  if (Array.isArray(db.amanPostponedRows)) {
    db.amanPostponedRows = db.amanPostponedRows.filter((item: any) => item.id !== id);
    writeDB(db);
  }

  // Sync deletion directly to Google Sheets
  await pushPostponedDirectlyToSheet(db);

  res.json({
    status: "success",
    postponedRows: db.amanPostponedRows || [],
    message: "تم حذف الاسم من قائمة المؤجلين وتحديث ورقة الشيت",
  });
});

// ATOMIC: Cut row from Aman Report and transfer to Postponed sheet
app.post("/api/db/aman-cut-and-postpone", async (req, res) => {
  const { activeRows, postponedRows } = req.body;
  const db = readDB();

  if (Array.isArray(activeRows)) {
    db.amanReport = activeRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
  }
  if (Array.isArray(postponedRows)) {
    db.amanPostponedRows = postponedRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
  }
  writeDB(db);

  const sheetSynced = await pushAmanAndPostponedDirectlyToSheet(db);

  res.json({
    status: "success",
    sheetSynced,
    activeRows: db.amanReport,
    postponedRows: db.amanPostponedRows,
    message: sheetSynced 
      ? "تم ترحيل الاسم وتحديث ورقة كشف أمان وورقة الأسماء المرحلة بملف الشيت بنجاح! ✂️📑"
      : "تم ترحيل الاسم محلياً بقاعدة البيانات.",
  });
});

// ATOMIC: Insert postponed item into Aman Report
app.post("/api/db/aman-insert-postponed", async (req, res) => {
  const { activeRows, postponedRows } = req.body;
  const db = readDB();

  if (Array.isArray(activeRows)) {
    db.amanReport = activeRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
  }
  if (Array.isArray(postponedRows)) {
    db.amanPostponedRows = postponedRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
  }
  writeDB(db);

  const sheetSynced = await pushAmanAndPostponedDirectlyToSheet(db);

  res.json({
    status: "success",
    sheetSynced,
    activeRows: db.amanReport,
    postponedRows: db.amanPostponedRows,
    message: sheetSynced 
      ? "تم إدراج الاسم في كشف أمان وتحديث ورقة كشف أمان والأسماء المرحلة بنجاح! 📑✅"
      : "تم إدراج الاسم في كشف أمان محلياً بقاعدة البيانات.",
  });
});

// Dedicated Webhook Sync Postponed Aman Endpoint
app.post("/api/sheets/webhook/sync-postponed-aman", async (req, res) => {
  const { webhookUrl, postponedRows } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    const rawRows = Array.isArray(postponedRows) ? postponedRows : (db.amanPostponedRows || []);
    const cleanRows = rawRows.map((r: any) => ({
      ...r,
      birthDate: formatCleanBirthDate(r.birthDate),
    }));
    db.amanPostponedRows = cleanRows;
    writeDB(db);

    await pushPostponedDirectlyToSheet(db);

    res.json({
      status: "success",
      message: `تم حفظ ${cleanRows.length} اسماً مرحلاً في ورقة (Aman_Postponed_الأسماء_المرحلة) بجوجل شيت بنجاح! 📑✅`,
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال الأسماء المرحلة إلى السكربت: " + err.message });
  }
});

// Dedicated Webhook Pull Postponed Aman Endpoint
app.post("/api/sheets/webhook/pull-postponed-aman", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    const pulledDB = await pullFromGoogleWebhook(targetUrl);
    let pulledPostponed: any[] = [];
    if (pulledDB && Array.isArray(pulledDB.amanPostponedRows) && pulledDB.amanPostponedRows.length > 0) {
      pulledPostponed = pulledDB.amanPostponedRows;
      db.amanPostponedRows = pulledPostponed;
      writeDB(db);
    } else {
      pulledPostponed = db.amanPostponedRows || [];
    }

    res.json({
      status: "success",
      postponedRows: pulledPostponed,
      totalRows: pulledPostponed.length,
      message: `تم جلب ${pulledPostponed.length} اسماً من الأسماء المرحلة بجوجل شيت بنجاح! 📑📥`
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل جلب الأسماء المرحلة من جوجل شيت: " + err.message });
  }
});

// Webhook Pull DB Endpoint
app.post("/api/sheets/webhook/pull", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً." });
  }

  try {
    let pulledDB = await pullFromGoogleWebhook(targetUrl);
    
    // Check if sheet contains an updated webhook URL that has additional or newer data (like government fines)
    const sheetWebhookUrl = pulledDB.settings?.googleSheetWebhookUrl;
    if (
      sheetWebhookUrl && 
      typeof sheetWebhookUrl === "string" &&
      sheetWebhookUrl.startsWith("http") && 
      sheetWebhookUrl !== targetUrl && 
      (!pulledDB.governmentFines || !Array.isArray(pulledDB.governmentFines) || pulledDB.governmentFines.length === 0)
    ) {
      console.log("Found updated webhook URL in sheet settings, pulling full fines and data from:", sheetWebhookUrl);
      try {
        const newerDB = await pullFromGoogleWebhook(sheetWebhookUrl);
        if (newerDB) {
          if (Array.isArray(newerDB.governmentFines) && newerDB.governmentFines.length > 0) {
            pulledDB.governmentFines = newerDB.governmentFines;
          }
          if (Array.isArray(newerDB.services) && newerDB.services.length > 0) {
            pulledDB.services = newerDB.services;
          }
          if (Array.isArray(newerDB.dictionary) && newerDB.dictionary.length > 0) {
            pulledDB.dictionary = newerDB.dictionary;
          }
        }
      } catch (errNew: any) {
        console.warn("Could not fetch secondary sheetWebhookUrl:", errNew.message);
      }
    }

    // Retain webhook configuration and enforce manual mode (autoSync: false)
    const pulledSettings = pulledDB.settings || {};
    const hasProfileSettingsInSheet = Boolean(
      pulledSettings.headerText || 
      pulledSettings.subHeaderText || 
      pulledSettings.footerText || 
      pulledSettings.welcomeMessage || 
      pulledSettings.welcomePassportMessage || 
      pulledSettings.readyMessage ||
      pulledSettings.readyPassportMessage ||
      pulledSettings.deliveryMessage
    );

    const activeWebhookUrl = (sheetWebhookUrl && sheetWebhookUrl.startsWith("http")) ? sheetWebhookUrl : targetUrl;

    pulledDB.settings = {
      ...db.settings,
      ...(hasProfileSettingsInSheet ? pulledSettings : {}),
      googleSheetWebhookUrl: activeWebhookUrl,
      autoSyncWebhook: false, // Strict manual mode
      googleSheetId: db.settings.googleSheetId || "",
      googleSheetUrl: db.settings.googleSheetUrl || "",
      googleSheetsConnected: true,
    };

    // If pulledDB has services, keep them; if empty, retain db.services
    if (!pulledDB.services || pulledDB.services.length === 0) {
      pulledDB.services = db.services || [];
    }

    // Merge or retain employees
    if (!pulledDB.employees || pulledDB.employees.length === 0) {
      pulledDB.employees = db.employees || [];
    } else {
      pulledDB.employees = pulledDB.employees.map((pEmp: any) => {
        const pUName = String(pEmp.username || "").trim().toLowerCase();
        const local = (db.employees || []).find((e: any) => String(e.username || "").trim().toLowerCase() === pUName);
        return {
          ...pEmp,
          password: (pEmp.password && String(pEmp.password).trim()) ? String(pEmp.password).trim() : (local?.password || "")
        };
      });
    }

    // If pulledDB has governmentFines, retain them, otherwise fallback to local db or defaults
    if (!pulledDB.governmentFines || !Array.isArray(pulledDB.governmentFines) || pulledDB.governmentFines.length === 0) {
      pulledDB.governmentFines = (db.governmentFines && db.governmentFines.length > 0) 
        ? db.governmentFines 
        : initialData.governmentFines;
    }

    // Preserve any existing local deferred balances/payments so pulling from an older sheet never loses deferred records
    if (Array.isArray(pulledDB.invoices) && Array.isArray(db.invoices) && db.invoices.length > 0) {
      const localById = new Map<string, any>();
      for (const lInv of db.invoices) {
        if (lInv && lInv.invoiceId !== undefined) localById.set(String(lInv.invoiceId), lInv);
      }
      pulledDB.invoices = pulledDB.invoices.map((pInv: any) => {
        const localMatch = localById.get(String(pInv.invoiceId));
        if (!localMatch) return pInv;
        return {
          ...pInv,
          ...mergeDeferredPreservingLocal(localMatch, pInv),
        };
      });
    }

    // Save to local database file
    writeDB(pulledDB);

    const servicesCount = pulledDB.services?.length || 0;
    const finesCount = pulledDB.governmentFines?.length || 0;
    const invoicesCount = pulledDB.invoices?.length || 0;
    const dictionaryCount = pulledDB.dictionary?.length || 0;
    const deferredCount = extractDeferredRecordsFromInvoices(pulledDB.invoices || []).length;

    res.json({
      status: "success",
      message: `تم استيراد كافة البيانات بنجاح من جوجل شيت واعتمادها كقاعدة بيانات نشطة! 📥 (${servicesCount} خدمة، ${finesCount} بند غرامة حكومية، ${invoicesCount} فاتورة، ${deferredCount} بند آجل، ${dictionaryCount} اسم مترجم)`,
      db: pulledDB,
      governmentFines: pulledDB.governmentFines
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل استيراد البيانات من السكربت: " + err.message });
  }
});

// Dedicated Webhook Import Invoices Endpoint (restore past invoices from Google Sheets Excel)
app.post("/api/sheets/webhook/import-invoices", async (req, res) => {
  const { webhookUrl } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ 
      error: "لم يتم العثور على رابط سكربت Webhook صالح لملف جوجل شيت. يرجى التأكد من الرابط في صفحة الإعدادات أولاً." 
    });
  }

  try {
    const pulledDB = await pullFromGoogleWebhook(targetUrl);
    const sheetInvoices = Array.isArray(pulledDB?.invoices) ? pulledDB.invoices : [];

    if (sheetInvoices.length === 0) {
      return res.json({
        status: "empty",
        count: 0,
        newCount: 0,
        updatedCount: 0,
        totalInvoices: db.invoices?.length || 0,
        invoices: db.invoices || [],
        message: "تم الاتصال بملف جوجل شيت بنجاح، ولكن ورقة (Invoices_الفواتير) لا تحتوي على فواتير مسجلة بعد."
      });
    }

    const currentInvoices = db.invoices || [];
    const invoiceMap = new Map<number, any>();

    // Index existing local invoices
    currentInvoices.forEach((inv: any) => {
      if (inv && inv.invoiceId) {
        invoiceMap.set(inv.invoiceId, inv);
      }
    });

    let newCount = 0;
    let updatedCount = 0;

    // Helper to sanitize invoice date (strips GMT+... and timezone words)
    const cleanInvoiceDate = (d: any): string => {
      if (!d) return "";
      let s = String(d).trim();
      // If it contains GMT+... or (Eastern European Summer Time), strip it
      s = s.replace(/\s*GMT[+-]\d+.*$/i, "").trim();
      return s;
    };

    // Merge or append from Google Sheets
    sheetInvoices.forEach((sheetInv: any) => {
      if (!sheetInv || !sheetInv.invoiceId) return;

      const sanitizedSheetInv = {
        ...sheetInv,
        date: cleanInvoiceDate(sheetInv.date)
      };

      if (!invoiceMap.has(sanitizedSheetInv.invoiceId)) {
        // Brand new invoice from sheet
        invoiceMap.set(sanitizedSheetInv.invoiceId, sanitizedSheetInv);
        newCount++;
      } else {
        // Invoice exists locally: update details if sheet has customers or updated status
        const existing = invoiceMap.get(sanitizedSheetInv.invoiceId);
        const sheetCustomers = Array.isArray(sanitizedSheetInv.customers) ? sanitizedSheetInv.customers : [];
        const existingCustomers = Array.isArray(existing.customers) ? existing.customers : [];

        if (sheetCustomers.length > 0 || !existingCustomers.length) {
          invoiceMap.set(sanitizedSheetInv.invoiceId, {
            ...existing,
            ...sanitizedSheetInv,
            ...mergeDeferredPreservingLocal(existing, sanitizedSheetInv),
            date: sanitizedSheetInv.date || existing.date || "",
            archiveDrawer: sanitizedSheetInv.archiveDrawer || existing.archiveDrawer || "",
            status: (sanitizedSheetInv.status && sanitizedSheetInv.status !== "NEW") ? sanitizedSheetInv.status : (existing.status || sanitizedSheetInv.status || "NEW")
          });
          updatedCount++;
        } else {
          invoiceMap.set(sanitizedSheetInv.invoiceId, {
            ...existing,
            ...mergeDeferredPreservingLocal(existing, sanitizedSheetInv),
          });
        }
      }
    });

    // Sort by invoiceId descending: latest operations appear on top
    const mergedInvoices = Array.from(invoiceMap.values()).sort((a, b) => Number(b.invoiceId) - Number(a.invoiceId));

    db.invoices = mergedInvoices;
    writeDB(db);

    const deferredCount = extractDeferredRecordsFromInvoices(mergedInvoices).length;

    res.json({
      status: "success",
      count: sheetInvoices.length,
      newCount,
      updatedCount,
      deferredCount,
      totalInvoices: mergedInvoices.length,
      invoices: mergedInvoices,
      message: `تم استيراد واسترجاع ${sheetInvoices.length} فاتورة (${deferredCount} بند آجل) من جوجل شيت بنجاح! 🎉`
    });
  } catch (err: any) {
    console.error("Failed to import invoices from sheet:", err);
    res.status(500).json({ error: "فشل استيراد الفواتير من جوجل شيت: " + err.message });
  }
});

// Dedicated Webhook Sync Deferred Items Endpoint (Saves Deferred_الآجل + Invoices_الفواتير to Google Sheets)
app.post("/api/sheets/webhook/sync-deferred", async (req, res) => {
  const { webhookUrl } = req.body || {};
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({
      error: "الرجاء إدخال رابط سكربت جوجل شيت (Webhook URL) أولاً في صفحة الإعدادات."
    });
  }

  try {
    const result = await pushDeferredDirectlyToSheet(db, targetUrl);
    if (!result.sheetSynced) {
      return res.status(502).json({
        status: "error",
        error: result.sheetError || result.message,
        ...result,
      });
    }
    res.json({
      status: "success",
      ...result,
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل حفظ بنود الآجل على جوجل شيت: " + err.message });
  }
});

// Dedicated Webhook Pull Deferred Items Endpoint (Restores Deferred_الآجل & invoice deferred balances from Google Sheets)
app.post("/api/sheets/webhook/pull-deferred", async (req, res) => {
  const { webhookUrl } = req.body || {};
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({
      error: "الرجاء إدخال رابط سكربت جوجل شيت (Webhook URL) أولاً في صفحة الإعدادات."
    });
  }

  try {
    const pulledDB = await pullFromGoogleWebhook(targetUrl);
    const sheetInvoices = Array.isArray(pulledDB?.invoices) ? pulledDB.invoices : [];
    const sheetDefRecords = Array.isArray(pulledDB?.deferredRecords) ? pulledDB.deferredRecords : [];

    const invoiceMap = new Map<number, any>();
    (db.invoices || []).forEach((inv: any) => {
      if (inv && inv.invoiceId !== undefined) invoiceMap.set(Number(inv.invoiceId), inv);
    });

    let restoredCount = 0;
    for (const sInv of sheetInvoices) {
      if (!sInv || sInv.invoiceId === undefined) continue;
      const idNum = Number(sInv.invoiceId);
      const existing = invoiceMap.get(idNum);
      if (existing) {
        const mergedDef = mergeDeferredPreservingLocal(existing, sInv);
        if (Object.keys(mergedDef).length > 0) {
          invoiceMap.set(idNum, { ...existing, ...mergedDef });
          restoredCount++;
        }
      } else {
        invoiceMap.set(idNum, sInv);
        if (computeInvoiceDeferredMeta(sInv).hasDeferred) restoredCount++;
      }
    }

    // Also merge any standalone records from Deferred_الآجل onto existing local invoices
    for (const dRec of sheetDefRecords) {
      if (!dRec || dRec.invoiceId === undefined) continue;
      const idNum = Number(dRec.invoiceId);
      const existing = invoiceMap.get(idNum);
      if (existing) {
        const mergedDef = mergeDeferredPreservingLocal(existing, dRec);
        if (Object.keys(mergedDef).length > 0) {
          invoiceMap.set(idNum, { ...existing, ...mergedDef });
        }
      }
    }

    const mergedInvoices = Array.from(invoiceMap.values()).sort(
      (a, b) => Number(b.invoiceId) - Number(a.invoiceId)
    );
    db.invoices = mergedInvoices;
    writeDB(db);

    const deferredList = extractDeferredRecordsFromInvoices(mergedInvoices);
    const unpaidCount = deferredList.filter((r) => (Number(r.deferredRemaining) || 0) > 0.009).length;

    res.json({
      status: "success",
      invoices: mergedInvoices,
      deferredCount: deferredList.length,
      unpaidCount,
      restoredCount,
      message: `تم استرجاع ومزامنة ${deferredList.length} بند آجل (${unpaidCount} غير مسدد) من جوجل شيت بنجاح! 💰📥`,
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل استرجاع بنود الآجل من جوجل شيت: " + err.message });
  }
});

app.post("/api/sheets/sync", (req, res) => {
  const { sheetUrl, sheetId } = req.body;
  const db = readDB();
  db.settings.googleSheetUrl = sheetUrl || "";
  db.settings.googleSheetId = sheetId || "";
  db.settings.googleSheetsConnected = !!(sheetUrl || sheetId);
  writeDB(db);
  res.json({ 
    status: "success", 
    message: "تم تحديث إعدادات الربط بجوجل شيت بنجاح.",
    settings: db.settings 
  });
});

// 11. Update settings endpoint: Manual Save only
app.post("/api/db/settings", async (req, res) => {
  const newSettings = req.body;
  const db = readDB();
  db.settings = { ...db.settings, ...newSettings };
  writeDB(db);

  // User requested: "فقط عند الضغط على حفظ اعمل حفظ على جوجل درايف"
  // When explicitly pressing Save, push all data (invoices, services, settings, dictionary) to Google Drive / Sheets
  const webhookUrl = db.settings?.googleSheetWebhookUrl;
  let sheetSyncMessage = "";
  if (webhookUrl && webhookUrl.startsWith("http")) {
    try {
      await pushToGoogleWebhook(webhookUrl, db);
      sheetSyncMessage = "وتم حفظ وتحديث كافة البيانات في جوجل درايف / شيت إكسيل بنجاح! 📊✅";
    } catch (err: any) {
      console.warn("Could not push to Google Drive/Sheet on explicit save:", err.message);
    }
  }

  res.json({ 
    status: "success", 
    settings: db.settings,
    message: sheetSyncMessage ? `تم حفظ الإعدادات محلياً ${sheetSyncMessage}` : "تم حفظ إعدادات النظام بنجاح!"
  });
});

// ========================================================
// 🎯 Potential Customers & AI Document OCR Endpoints
// ========================================================

// In-memory OCR model health caches to eliminate repeated 403/429 round-trips
let lastWorkingOpenAiOcrModel: string | null = null;
const openAiModelBlockedUntil = new Map<string, number>();

// 1. AI Document Scanner (Egyptian National ID — OpenAI Vision OCR Only)
// Supports single-side ("national_id_front", "national_id_back") and dual-side ("national_id_both" in parallel).
// Uses OpenAI Vision API exclusively (server-side OPENAI_API_KEY).
app.post("/api/ocr/scan-document", async (req, res) => {
  const startedAt = Date.now();
  const { image, frontImage, backImage, documentType, preferredModel } = req.body || {};
  const requestedModelRaw = typeof preferredModel === "string" ? preferredModel.trim() : "";
  const allowedRequestedModels = new Set([
    "gpt-5.4",
    "o3",
    "gpt-5.2",
    "gpt-5",
    "gpt-4.1",
    "gpt-4o",
    "o4-mini",
  ]);
  const explicitRequestedModel = allowedRequestedModels.has(requestedModelRaw)
    ? requestedModelRaw
    : "";
  const isBackOnly = documentType === "national_id_back" && !frontImage && !image && typeof backImage === "string" && backImage.trim().length > 0;
  const primaryImage = isBackOnly ? undefined : (frontImage || image);

  if (!isBackOnly && (!primaryImage || typeof primaryImage !== "string" || !primaryImage.trim())) {
    return res.status(400).json({ error: "لم يتم استلام صورة البطاقة للمسح" });
  }

  const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
  const MAX_IMAGE_CHARS = 10_000_000; // ~7.5MB binary safety limit per image

  const parseAndValidateImage = (raw: string): { mimeType: string; data: string } | null => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_IMAGE_CHARS) {
      return null;
    }

    let mimeType = "image/jpeg";
    let data = trimmed;

    if (trimmed.startsWith("data:")) {
      const match = trimmed.match(/^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/);
      if (!match) {
        return null;
      }
      mimeType = match[1].toLowerCase();
      data = match[2].replace(/\s+/g, "");
    } else {
      data = trimmed.replace(/\s+/g, "");
      if (!/^[A-Za-z0-9+/=]+$/.test(data)) {
        return null;
      }
    }

    if (mimeType === "image/jpg") {
      mimeType = "image/jpeg";
    }
    if (!ALLOWED_IMAGE_MIMES.has(mimeType) || !data) {
      return null;
    }

    return { mimeType, data };
  };

  const frontParsed = primaryImage ? parseAndValidateImage(primaryImage) : null;
  if (!isBackOnly && !frontParsed) {
    return res.status(400).json({ error: "صورة وجه البطاقة غير صالحة أو حجمها كبير جداً (المسموح: JPG / PNG / WebP)." });
  }

  const hasBack = typeof backImage === "string" && backImage.trim().length > 0;
  const backParsed = hasBack ? parseAndValidateImage(backImage) : null;
  if (hasBack && !backParsed) {
    return res.status(400).json({ error: "صورة ظهر البطاقة غير صالحة أو حجمها كبير جداً (المسموح: JPG / PNG / WebP)." });
  }

  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  const envRawModel = (process.env.OPENAI_OCR_MODEL || "").trim();
  // Never allow a legacy mini env var (e.g. gpt-4o-mini) to downgrade flagship National ID OCR accuracy
  const envPreferredOpenAiModel = envRawModel && !/mini/i.test(envRawModel) ? envRawModel : "";
  const preferredOpenAiModel = explicitRequestedModel || envPreferredOpenAiModel || "gpt-5.4";

  if (!openAiKey) {
    return res.status(503).json({
      error: "ميزة قراءة البطاقة تتطلب إضافة مفتاح OPENAI_API_KEY في إعدادات الخادم (Settings > Secrets)."
    });
  }

  const EGYPT_GOV_CODES = new Set([
    "01", "02", "03", "04",
    "11", "12", "13", "14", "15", "16", "17", "18", "19",
    "21", "22", "23", "24", "25", "26", "27", "28", "29",
    "31", "32", "33", "34", "35",
    "88",
  ]);

  const toLatinDigits = (value: unknown): string =>
    String(value || "")
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d).toString())
      .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d).toString());

  const cleanNationalId = (value: unknown): string => {
    const normalized = toLatinDigits(value).replace(/\D/g, "");
    if (normalized.length === 14) return normalized;
    const validSub = normalized.match(/[23]\d{13}/);
    if (validSub) return validSub[0];
    return normalized.slice(0, 14);
  };

  const isStructurallyValidEgyptianNationalId = (nid: string): boolean => {
    if (!/^[23]\d{13}$/.test(nid)) return false;
    const century = nid[0] === "2" ? 1900 : 2000;
    const year = century + Number(nid.slice(1, 3));
    const month = Number(nid.slice(3, 5));
    const day = Number(nid.slice(5, 7));
    const gov = nid.slice(7, 9);

    if (!EGYPT_GOV_CODES.has(gov)) return false;
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;

    const currentYear = new Date().getFullYear();
    if (year < 1900 || year > currentYear) return false;

    const dt = new Date(year, month - 1, day);
    if (
      dt.getFullYear() !== year ||
      dt.getMonth() !== month - 1 ||
      dt.getDate() !== day
    ) {
      return false;
    }
    if (dt.getTime() > Date.now() + 86_400_000) return false;
    return true;
  };

  const resolveBestNationalId = (...candidates: unknown[]): string => {
    const cleaned = candidates
      .map((c) => cleanNationalId(c))
      .filter((c) => c.length > 0);
    if (cleaned.length === 0) return "";
    // Prefer any candidate that passes full Egyptian structural validation (14 digits + real date + valid governorate)
    const strictValid = cleaned.find((c) => isStructurallyValidEgyptianNationalId(c));
    if (strictValid) return strictValid;
    // Check if an Arabic RTL-reversed 14-digit string becomes a structurally valid Egyptian National ID
    for (const c of cleaned) {
      if (c.length === 14) {
        const rev = c.split("").reverse().join("");
        if (isStructurallyValidEgyptianNationalId(rev)) return rev;
      }
    }
    // Next prefer any 14-digit candidate starting with 2 or 3
    const valid14 = cleaned.find((c) => /^[23]\d{13}$/.test(c));
    if (valid14) return valid14;
    // Fallback to longest digit string
    return cleaned.sort((a, b) => b.length - a.length)[0] || "";
  };

  const parseJsonLoose = (raw: string): Record<string, any> => {
    try {
      const cleanJson = raw.replace(/```(?:json)?\n?/gi, "").replace(/```/g, "").trim();
      const firstBrace = cleanJson.indexOf("{");
      const lastBrace = cleanJson.lastIndexOf("}");
      const candidate =
        firstBrace !== -1 && lastBrace > firstBrace
          ? cleanJson.slice(firstBrace, lastBrace + 1)
          : cleanJson;
      return JSON.parse(candidate);
    } catch {
      const pick = (key: string) => {
        const m = raw.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`));
        return m ? m[1] : "";
      };
      return {
        firstNameLine: pick("firstNameLine"),
        restOfNameLine: pick("restOfNameLine"),
        fullArabicName: pick("fullArabicName"),
        arabicName: pick("arabicName"),
        nationalIdArabicDigits: pick("nationalIdArabicDigits"),
        nationalId: pick("nationalId"),
        nationalIdFromBackArabicDigits: pick("nationalIdFromBackArabicDigits"),
        nationalIdFromBack: pick("nationalIdFromBack"),
        professionLine1: pick("professionLine1"),
        professionLine2: pick("professionLine2"),
        fullProfession: pick("fullProfession"),
        profession: pick("profession"),
      };
    }
  };

  const normalizeHamzasForCompare = (str: string): string =>
    str
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .trim();

  const cleanArabicLine = (value: unknown): string => {
    if (!value) return "";
    return String(value)
      .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
      .replace(/جمهورية\s*مصر\s*العربية/g, " ")
      .replace(/بطاقة\s*تحقيق\s*الشخصية/g, " ")
      .replace(/وزارة\s*الداخلية/g, " ")
      .replace(/مصلحة\s*الأحوال\s*المدنية/g, " ")
      .replace(/(?:^|\s)(?:الاسم|الإسم|الاسم\s*بالكامل)\s*[:：\-]?/g, " ")
      .replace(/[0-9٠-٩۰-۹]/g, " ")
      .replace(/[:"'`~!@#$%^&*+=<>?[\]{}()|\\/_.,،؛\-–—•]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  };

  const assembleArabicName = (data: Record<string, any>): string => {
    const line1 = cleanArabicLine(data.firstNameLine);
    const restLinesRaw: string[] = Array.isArray(data.restOfNameLines)
      ? data.restOfNameLines.map((l: unknown) => cleanArabicLine(l)).filter(Boolean)
      : [cleanArabicLine(data.restOfNameLine)].filter(Boolean);
    const line2 = restLinesRaw.join(" ").replace(/\s+/g, " ").trim();
    const full = cleanArabicLine(data.fullArabicName || data.arabicName);

    let combined = "";
    if (line1 && line2) {
      const norm1 = normalizeHamzasForCompare(line1);
      const norm2 = normalizeHamzasForCompare(line2);
      const line1Words = norm1.split(" ").filter(Boolean);
      const line2Words = norm2.split(" ").filter(Boolean);
      const normFullCheck = normalizeHamzasForCompare(full);
      // Preserve repeated Egyptian first+father names (e.g. "محمد محمد السيد حسن", "أحمد أحمد ..."):
      // only suppress line1 when line2 is identical or clearly already contains the full repeated multi-word prefix.
      const line2AlreadyContainsLine1 =
        norm2 === norm1 ||
        (line1Words.length >= 2 && norm2.startsWith(`${norm1} `)) ||
        (line1Words.length === 1 &&
          line2Words.length >= 4 &&
          norm2.startsWith(`${norm1} `) &&
          Boolean(normFullCheck) &&
          !normFullCheck.startsWith(`${norm1} ${norm1}`));
      combined = line2AlreadyContainsLine1 ? line2 : `${line1} ${line2}`;
    } else {
      combined = line1 || line2 || "";
    }

    if (!combined) return full;
    if (!full) return combined;

    const combinedWords = combined.split(" ").filter(Boolean);
    const fullWords = full.split(" ").filter(Boolean);
    const normCombined = normalizeHamzasForCompare(combined);
    const normFull = normalizeHamzasForCompare(full);
    const normLine1 = normalizeHamzasForCompare(line1);

    // Prefer whichever captures MORE valid Arabic name words (never truncate a 4th or 5th name part)
    if (
      fullWords.length > combinedWords.length &&
      fullWords.length <= 8 &&
      (!normLine1 || normFull.startsWith(normLine1) || normFull.includes(normCombined))
    ) {
      return full;
    }
    return combined;
  };

  const cleanProfessionText = (data: Record<string, any>): string => {
    const sanitizePart = (v: unknown) =>
      String(v || "")
        .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
        .replace(/\r?\n+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const linesArr: string[] = Array.isArray(data.professionLines)
      ? data.professionLines.map(sanitizePart).filter(Boolean)
      : [];
    const p1 = sanitizePart(data.professionLine1);
    const p2 = sanitizePart(data.professionLine2);
    const pFull = sanitizePart(data.fullProfession || data.profession);

    let fromLines = "";
    if (linesArr.length > 0) {
      const deduped: string[] = [];
      for (const l of linesArr) {
        if (!deduped.some((prev) => prev.includes(l))) {
          deduped.push(l);
        }
      }
      fromLines = deduped.join(" ");
    } else if (p1 && p2) {
      fromLines = p1.includes(p2) ? p1 : `${p1} ${p2}`;
    } else {
      fromLines = p1 || p2 || "";
    }

    // Choose whichever of fromLines or pFull is more complete (never drop line 2 or line 3)
    let raw =
      pFull && pFull.length > fromLines.length + 2
        ? pFull
        : fromLines || pFull;

    if (!raw) return "";

    // Cut off anything belonging to expiry line, husband line, or ID labels
    raw = raw
      .replace(/(?:البطاقة\s*)?سارية\s*حتى.*$/g, " ")
      .replace(/تنته[يى]\s*(?:ف[يى]|بتاريخ)?.*$/g, " ")
      .replace(/(?:^|\s)زوج(?:ة|ه)\s+.*$/g, " ")
      .replace(/الرقم\s*القوم[يى].*$/g, " ")
      .replace(/(?:^|\s)(?:المهنة|الوظيفة)\s*[:：\-]?/g, " ");

    // Strip leaked standalone Gender / Religion / Marital-status metadata tokens
    const forbiddenStatusTokens = new Set([
      "ذكر",
      "أنثى",
      "انثى",
      "انثي",
      "أنثي",
      "مسلم",
      "مسلمة",
      "مسلمه",
      "مسيحي",
      "مسيحى",
      "مسيحية",
      "مسيحيه",
      "أعزب",
      "اعزب",
      "آنسة",
      "انسة",
      "آنسه",
      "انسه",
      "متزوج",
      "متزوجة",
      "متزوجه",
      "أرمل",
      "ارمل",
      "أرملة",
      "ارملة",
      "ارمله",
      "مطلق",
      "مطلقة",
      "مطلقه",
    ]);

    const filteredTokens = raw
      .replace(/[|•*_~`]/g, " ")
      .split(/\s+/)
      .filter((tok) => {
        const cleanTok = tok.replace(/^[:\-،؛./]+|[:\-،؛./]+$/g, "");
        if (!cleanTok) return false;
        if (forbiddenStatusTokens.has(cleanTok)) return false;
        // Drop isolated 7+ digit serial/ID numbers if accidentally included
        const latinDigits = toLatinDigits(cleanTok);
        if (/^\d{7,}$/.test(latinDigits)) return false;
        return true;
      });

    return filteredTokens
      .join(" ")
      .replace(/\s+/g, " ")
      .replace(/^[\-–—:,،؛./\s]+|[\-–—:,،؛./\s]+$/g, "")
      .trim()
      .slice(0, 120);
  };

  // Flagship-first OpenAI Vision + Reasoning model chain:
  // Prioritizes gpt-5.4 (detail:"original" + reasoning), o3 (deep visual reasoning), gpt-5.2, gpt-5, gpt-4.1, gpt-4o.
  const buildOpenAiCandidateModels = (excludeModel?: string): string[] => {
    const now = Date.now();
    const flagshipOrder = [
      ...(explicitRequestedModel ? [explicitRequestedModel] : []),
      ...(envPreferredOpenAiModel ? [envPreferredOpenAiModel] : []),
      "gpt-5.4",
      "o3",
      "gpt-5.2",
      "gpt-5",
      "gpt-4.1",
      "gpt-4o",
      "o4-mini",
      "gpt-5-mini",
      "gpt-4.1-mini",
      "gpt-4o-mini",
    ];

    const rawList = [
      ...(explicitRequestedModel ? [explicitRequestedModel] : []),
      ...(envPreferredOpenAiModel ? [envPreferredOpenAiModel] : []),
      ...(!explicitRequestedModel &&
      lastWorkingOpenAiOcrModel &&
      !/mini/i.test(lastWorkingOpenAiOcrModel)
        ? [lastWorkingOpenAiOcrModel]
        : []),
      ...flagshipOrder,
    ].filter((m): m is string => Boolean(m && m.trim() && m !== excludeModel));

    const unique = Array.from(new Set(rawList));
    const available = unique.filter((m) => (openAiModelBlockedUntil.get(m) || 0) <= now);
    return available.length > 0 ? available : [preferredOpenAiModel];
  };

  const buildStrictSchema = (side: "front" | "back") =>
    side === "front"
      ? {
          name: "egyptian_id_front_ocr",
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              orientationDetected: {
                type: "string",
                enum: ["upright", "rotated_90", "rotated_180", "rotated_270"],
              },
              allVisibleLinesTopToBottom: {
                type: "array",
                items: { type: "string" },
              },
              firstNameLine: { type: "string" },
              restOfNameLines: {
                type: "array",
                items: { type: "string" },
              },
              fullArabicName: { type: "string" },
              addressLines: {
                type: "array",
                items: { type: "string" },
              },
              nationalIdArabicDigits: { type: "string" },
              nationalIdDigitsLeftToRight: {
                type: "array",
                items: { type: "string" },
              },
              nationalId: { type: "string" },
              confidenceNotes: { type: "string" },
            },
            required: [
              "orientationDetected",
              "allVisibleLinesTopToBottom",
              "firstNameLine",
              "restOfNameLines",
              "fullArabicName",
              "addressLines",
              "nationalIdArabicDigits",
              "nationalIdDigitsLeftToRight",
              "nationalId",
              "confidenceNotes",
            ],
          },
        }
      : {
          name: "egyptian_id_back_ocr",
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              orientationDetected: {
                type: "string",
                enum: ["upright", "rotated_90", "rotated_180", "rotated_270"],
              },
              allVisibleLinesTopToBottom: {
                type: "array",
                items: { type: "string" },
              },
              nationalIdFromBackArabicDigits: { type: "string" },
              nationalIdFromBackDigitsLeftToRight: {
                type: "array",
                items: { type: "string" },
              },
              nationalIdFromBack: { type: "string" },
              professionLines: {
                type: "array",
                items: { type: "string" },
              },
              fullProfession: { type: "string" },
              statusRowIgnored: { type: "string" },
              confidenceNotes: { type: "string" },
            },
            required: [
              "orientationDetected",
              "allVisibleLinesTopToBottom",
              "nationalIdFromBackArabicDigits",
              "nationalIdFromBackDigitsLeftToRight",
              "nationalIdFromBack",
              "professionLines",
              "fullProfession",
              "statusRowIgnored",
              "confidenceNotes",
            ],
          },
        };

  const extractResponsesApiText = (respJson: any): string => {
    if (typeof respJson?.output_text === "string" && respJson.output_text.trim()) {
      return respJson.output_text.trim();
    }
    if (Array.isArray(respJson?.output)) {
      const parts: string[] = [];
      for (const item of respJson.output) {
        if (item?.type === "message" && Array.isArray(item.content)) {
          for (const c of item.content) {
            if (
              (c?.type === "output_text" || c?.type === "text") &&
              typeof c?.text === "string"
            ) {
              parts.push(c.text);
            }
          }
        }
      }
      if (parts.length > 0) return parts.join("").trim();
    }
    return "";
  };

  const extractNationalIdFromRawTranscript = (rawText: string): string => {
    if (!rawText) return "";
    const candidates: string[] = [];
    const lines = rawText.split(/\r?\n/);
    for (const line of lines) {
      const latinLine = toLatinDigits(line);
      // Match 14 digits possibly separated by spaces/dashes/dots on the same line
      const matches = latinLine.match(/[23](?:[\s\-–—.]*\d){13}/g);
      if (matches) {
        for (const m of matches) {
          const digits = m.replace(/\D/g, "");
          if (digits.length === 14) candidates.push(digits);
        }
      }
      const lineDigits = latinLine.replace(/\D/g, "");
      if (lineDigits.length >= 14) {
        const sub = lineDigits.match(/[23]\d{13}/);
        if (sub) candidates.push(sub[0]);
      }
    }
    const wholeDigits = toLatinDigits(rawText).replace(/\D/g, "");
    const wholeMatch = wholeDigits.match(/[23]\d{13}/g);
    if (wholeMatch) {
      candidates.push(...wholeMatch);
    }
    return resolveBestNationalId(...candidates);
  };

  // Unified OpenAI engine supporting both pure image-to-text OCR and strict structured JSON parsing
  // via Responses API (/v1/responses) with automatic fallback to Chat Completions (/v1/chat/completions).
  const callOpenAiEngine = async (params: {
    systemInstruction: string;
    prompt: string;
    img?: { mimeType: string; data: string };
    strictSchema?: { name: string; schema: Record<string, any> };
    reasoningEffort?: "low" | "medium" | "high";
    forceModel?: string;
    timeoutMs?: number;
  }): Promise<{ text: string; modelUsed: string; errorMessage?: string }> => {
    const openAiCandidates = params.forceModel
      ? [params.forceModel]
      : buildOpenAiCandidateModels();
    let hadModelAccessError = false;
    let failureMessage = "";
    const dataUrl = params.img ? `data:${params.img.mimeType};base64,${params.img.data}` : null;
    const effortLevel = params.reasoningEffort || "medium";
    const timeoutMs = params.timeoutMs || (effortLevel === "high" ? 45000 : 32000);

    for (const candidateModel of openAiCandidates) {
      const isReasoningModel = /^(o1|o3|o4|gpt-5)/i.test(candidateModel);
      const supportsOriginalDetail = Boolean(dataUrl) && /^gpt-5\.4/i.test(candidateModel);

      const callResponsesApi = async (imageDetail: "original" | "high") => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const userContent: any[] = [{ type: "input_text", text: params.prompt }];
          if (dataUrl) {
            userContent.push({
              type: "input_image",
              image_url: dataUrl,
              detail: imageDetail,
            });
          }

          const respBody: Record<string, any> = {
            model: candidateModel,
            store: false,
            instructions: params.systemInstruction,
            max_output_tokens: isReasoningModel ? 6000 : 2200,
            input: [
              {
                role: "user",
                content: userContent,
              },
            ],
          };

          if (params.strictSchema) {
            respBody.text = {
              format: {
                type: "json_schema",
                name: params.strictSchema.name,
                strict: true,
                schema: params.strictSchema.schema,
              },
            };
          }

          if (isReasoningModel) {
            respBody.reasoning = { effort: effortLevel };
          } else {
            respBody.temperature = 0;
          }

          const oaResponse = await fetch("https://api.openai.com/v1/responses", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${openAiKey}`,
            },
            body: JSON.stringify(respBody),
            signal: controller.signal,
          });
          const oaJson: any = await oaResponse.json().catch(() => ({}));
          return { ok: oaResponse.ok, status: oaResponse.status, json: oaJson };
        } finally {
          clearTimeout(timeoutId);
        }
      };

      const callChatCompletionsApi = async () => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const userContent: any = dataUrl
            ? [
                { type: "text", text: params.prompt },
                {
                  type: "image_url",
                  image_url: {
                    url: dataUrl,
                    detail: "high",
                  },
                },
              ]
            : params.prompt;

          const chatBody: Record<string, any> = {
            model: candidateModel,
            max_completion_tokens: isReasoningModel ? 6000 : 2200,
            messages: [
              { role: "system", content: params.systemInstruction },
              { role: "user", content: userContent },
            ],
          };

          if (params.strictSchema) {
            chatBody.response_format = {
              type: "json_schema",
              json_schema: {
                name: params.strictSchema.name,
                strict: true,
                schema: params.strictSchema.schema,
              },
            };
          }

          if (isReasoningModel) {
            chatBody.reasoning_effort = effortLevel;
          } else {
            chatBody.temperature = 0;
          }

          const oaResponse = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${openAiKey}`,
            },
            body: JSON.stringify(chatBody),
            signal: controller.signal,
          });
          const oaJson: any = await oaResponse.json().catch(() => ({}));
          return { ok: oaResponse.ok, status: oaResponse.status, json: oaJson };
        } finally {
          clearTimeout(timeoutId);
        }
      };

      try {
        let respResult = await callResponsesApi(supportsOriginalDetail ? "original" : "high");

        if (!respResult.ok && respResult.status === 400 && supportsOriginalDetail) {
          respResult = await callResponsesApi("high");
        }

        if (respResult.ok) {
          const extractedText = extractResponsesApiText(respResult.json);
          if (extractedText) {
            lastWorkingOpenAiOcrModel = candidateModel;
            openAiModelBlockedUntil.delete(candidateModel);
            return { text: extractedText, modelUsed: candidateModel };
          }
        }

        if ((!respResult.ok && respResult.status === 400) || respResult.ok) {
          const chatResult = await callChatCompletionsApi();
          if (chatResult.ok && chatResult.json?.choices?.[0]?.message?.content) {
            lastWorkingOpenAiOcrModel = candidateModel;
            openAiModelBlockedUntil.delete(candidateModel);
            return {
              text: String(chatResult.json.choices[0].message.content).trim(),
              modelUsed: candidateModel,
            };
          }
          respResult = chatResult;
        }

        const oaErrCode = String(
          respResult.json?.error?.code ||
            respResult.json?.error?.type ||
            `HTTP_${respResult.status}`
        );
        if (
          respResult.status === 403 ||
          respResult.status === 404 ||
          oaErrCode === "model_not_found"
        ) {
          hadModelAccessError = true;
          openAiModelBlockedUntil.set(candidateModel, Date.now() + 15 * 60 * 1000);
          if (lastWorkingOpenAiOcrModel === candidateModel) {
            lastWorkingOpenAiOcrModel = null;
          }
          continue;
        }

        if (respResult.status === 401) {
          failureMessage = "مفتاح OpenAI API غير صالح، يرجى التحقق من OPENAI_API_KEY في الإعدادات.";
          break;
        }
        if (respResult.status === 429) {
          failureMessage = "تم تجاوز رصيد أو حد استخدام OpenAI API حالياً، يرجى مراجعة الرصيد في حساب OpenAI.";
          break;
        }

        failureMessage = `تعذر قراءة البطاقة عبر OpenAI حالياً (${oaErrCode}).`;
        break;
      } catch (oaErr: any) {
        const isAbort = oaErr?.name === "AbortError";
        failureMessage = isAbort
          ? "انتهت مهلة الاتصال بخدمة OpenAI، يرجى إعادة المحاولة."
          : "تعذر الاتصال بخدمة OpenAI حالياً.";
        break;
      }
    }

    if (!failureMessage && hadModelAccessError) {
      failureMessage =
        "مفتاح OpenAI المستخدم لا يملك صلاحية الوصول لموديلات الرؤية المتقدمة (مثل gpt-5.4 أو gpt-5 أو gpt-4.1 أو gpt-4o). يرجى مراجعة صلاحيات المفتاح في حساب OpenAI.";
    }

    return {
      text: "",
      modelUsed: "",
      errorMessage: failureMessage || "تعذر قراءة البطاقة عبر OpenAI حالياً، يرجى إعادة المحاولة.",
    };
  };

  // STAGE 1 (Direct-Vision Structured OCR): Sends the actual full-detail image directly with strict JSON schema
  // capturing every visible line + every Arabic name line + every individual digit (1..14) of the Egyptian National ID.
  const runDirectVisionStructuredOcr = async (
    img: { mimeType: string; data: string },
    side: "front" | "back",
    forceModel?: string
  ): Promise<{ data: Record<string, any>; rawText: string; modelUsed: string; errorMessage?: string }> => {
    const strictSchema = buildStrictSchema(side);
    const systemInstruction =
      side === "front"
        ? [
            "You are a forensic-grade Arabic OCR specialist for Egyptian National ID cards (الوجه الأمامي لبطاقة الرقم القومي المصرية).",
            "First mentally rotate the card upright so 'جمهورية مصر العربية / بطاقة تحقيق الشخصية' is at top-right and the portrait photo is on the left.",
            "1) Transcribe EVERY SINGLE visible printed Arabic line from top to bottom verbatim into allVisibleLinesTopToBottom.",
            "2) Citizen Name: printed on 2 (or 3) lines immediately below 'بطاقة تحقيق الشخصية' and immediately ABOVE the address. Egyptian IDs almost always have 4 or 5 Arabic name words total (First Name on line 1; Father + Grandfather + Great-Grandfather/Family on line 2, and sometimes a 3rd name line). Put line 1 into firstNameLine, ALL remaining name lines into restOfNameLines, and the complete unabridged full name into fullArabicName. NEVER drop a repeated first/father name (e.g. 'محمد محمد ...') and NEVER mix address words into the name.",
            "3) Inspect Arabic dots carefully (ب/ت/ث/ن/ي، ج/ح/خ، د/ذ، ر/ز، س/ش، ص/ض، ط/ظ، ع/غ، ف/ق، ه/ة).",
            "4) National ID (الرقم القومي): printed at bottom-right as EXACTLY 14 Eastern Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) reading LEFT-TO-RIGHT. Watch tiny dot zeros '٠' carefully and distinguish ٢ vs ٣, ٥ vs ٠, ٧ vs ٨, ٦ vs ٩. Output the exact 14 Arabic-Indic digits in nationalIdArabicDigits, list all 14 individual Latin digits left-to-right as 14 array items in nationalIdDigitsLeftToRight (e.g. ['2','9','5',...]), and output the 14-digit Latin string in nationalId (must start with 2 or 3, followed by YYMMDD valid birth date and valid Egyptian governorate code).",
          ].join(" ")
        : [
            "You are a forensic-grade Arabic OCR specialist for Egyptian National ID cards (الوجه الخلفي لبطاقة الرقم القومي المصرية).",
            "First mentally rotate the card upright so the 14-digit National ID & issue date are at the top and 'البطاقة سارية حتى' is at the bottom.",
            "1) Transcribe EVERY visible printed line top-to-bottom into allVisibleLinesTopToBottom.",
            "2) Read the 14-digit National ID at the top left-to-right into nationalIdFromBackArabicDigits, nationalIdFromBackDigitsLeftToRight (14 individual Latin digits), and nationalIdFromBack.",
            "3) Locate the Gender/Religion/Marital-Status line (e.g. 'ذكر مسلم متزوج' / 'أنثى مسلمة متزوجة') and place it in statusRowIgnored.",
            "4) Capture EVERY line (1, 2, or 3 lines) printed ABOVE statusRowIgnored and BELOW the top National ID/date into professionLines and join them completely into fullProfession without dropping any words. NEVER include gender, religion, marital status, husband name ('زوجة ...'), or expiry date inside profession.",
          ].join(" ");

    const prompt =
      side === "front"
        ? "افحص صورة وجه بطاقة الرقم القومي المصرية بدقة مجهرية واستخرج: جميع الأسطر المرئية، والاسم بالكامل (السطر الأول + باقي سطور الاسم كاملةً 4 أو 5 مقاطع بدون حذف أي كلمة حتى لو تكرر اسم الأب)، والرقم القومي الـ 14 رقماً من اليسار لليمين رقماً برقم بدقة تامة بدون إسقاط أي صفر (٠)."
        : "افحص صورة ظهر بطاقة الرقم القومي المصرية بدقة مجهرية واستخرج: جميع الأسطر المرئية، والرقم القومي العلوي الـ 14 رقماً من اليسار لليمين رقماً برقم، وكامل أسطر المهنة أو المؤهل بدون أي بتر أو اختصار.";

    const res = await callOpenAiEngine({
      systemInstruction,
      prompt,
      img,
      strictSchema,
      reasoningEffort: "medium",
      forceModel,
      timeoutMs: 40000,
    });

    if (res.errorMessage || !res.text) {
      return { data: {}, rawText: "", modelUsed: res.modelUsed, errorMessage: res.errorMessage };
    }

    const parsed = parseJsonLoose(res.text);
    const rawText = Array.isArray(parsed.allVisibleLinesTopToBottom)
      ? parsed.allVisibleLinesTopToBottom.map((l: unknown) => String(l || "").trim()).filter(Boolean).join("\n")
      : "";

    const digitsArrayJoined = Array.isArray(
      side === "front" ? parsed.nationalIdDigitsLeftToRight : parsed.nationalIdFromBackDigitsLeftToRight
    )
      ? (side === "front"
          ? parsed.nationalIdDigitsLeftToRight
          : parsed.nationalIdFromBackDigitsLeftToRight
        )
          .map((d: unknown) => toLatinDigits(d).replace(/\D/g, ""))
          .join("")
      : "";

    const transcriptNid = extractNationalIdFromRawTranscript(rawText);
    if (side === "front") {
      const mergedNid = resolveBestNationalId(
        parsed.nationalId,
        digitsArrayJoined,
        parsed.nationalIdArabicDigits,
        transcriptNid
      );
      if (mergedNid) parsed.nationalId = mergedNid;
    } else {
      const mergedBackNid = resolveBestNationalId(
        parsed.nationalIdFromBack,
        digitsArrayJoined,
        parsed.nationalIdFromBackArabicDigits,
        transcriptNid
      );
      if (mergedBackNid) parsed.nationalIdFromBack = mergedBackNid;
    }

    return { data: parsed, rawText, modelUsed: res.modelUsed };
  };

  // STAGE 2 (Conditional High-Reasoning Visual Escalation): Runs ONLY when Pass 1 has incomplete name/ID/profession.
  // Cross-checks with an alternate flagship model (e.g. gpt-5.4 <-> o3) when available + high reasoning effort.
  const runTargetedVisualVerify = async (
    img: { mimeType: string; data: string },
    side: "front" | "back",
    rawTranscript: string,
    verificationHint: string,
    previousModel?: string
  ): Promise<{ data: Record<string, any>; modelUsed: string; errorMessage?: string }> => {
    const strictSchema = buildStrictSchema(side);
    const systemInstruction =
      side === "front"
        ? "You are a forensic-grade Arabic OCR verifier for the FRONT of Egyptian National ID cards. Re-inspect the actual card image at pixel level alongside the initial reading, fix EVERY missing Arabic name word (ensure all 4 or 5 name parts from line 1 + line 2 are present) and EVERY misread/missing digit of the 14-digit National ID (check tiny zero dots '٠' and left-to-right order carefully), and output strict complete JSON."
        : "You are a forensic-grade Arabic OCR verifier for the BACK of Egyptian National ID cards. Re-inspect the actual card image at pixel level alongside the initial reading, capture ALL lines (1-3 lines) of the profession above the gender/religion/marital-status line without truncation, verify the top 14-digit National ID digit-by-digit, and output strict complete JSON.";

    const prompt = `القراءة الأولية من الصورة كانت:\n"""\n${rawTranscript || "(غير متاح)"}\n"""\n\nملاحظات التدقيق الإلزامي (افحص الصورة الأصلية بدقة عالية وأصلح النقص بالكامل):\n${verificationHint}`;

    // If user didn't lock a specific model, try cross-verifying with an alternate flagship model (gpt-5.4 <-> o3) first
    const alternateFlagship =
      !explicitRequestedModel && previousModel
        ? previousModel === "gpt-5.4"
          ? "o3"
          : previousModel === "o3"
            ? "gpt-5.4"
            : undefined
        : undefined;

    let res = alternateFlagship
      ? await callOpenAiEngine({
          systemInstruction,
          prompt,
          img,
          strictSchema,
          reasoningEffort: "high",
          forceModel: alternateFlagship,
          timeoutMs: 45000,
        })
      : { text: "", modelUsed: "", errorMessage: "skip_alt" };

    if (res.errorMessage || !res.text) {
      res = await callOpenAiEngine({
        systemInstruction,
        prompt,
        img,
        strictSchema,
        reasoningEffort: "high",
        forceModel: previousModel || undefined,
        timeoutMs: 45000,
      });
    }

    if (res.errorMessage || !res.text) {
      return { data: {}, modelUsed: res.modelUsed, errorMessage: res.errorMessage };
    }

    return { data: parseJsonLoose(res.text), modelUsed: res.modelUsed };
  };

  // Complete Direct-Vision + Self-Healing Escalation Pipeline per card side
  const runTextFirstVerifiedSideOcr = async (
    img: { mimeType: string; data: string },
    side: "front" | "back"
  ): Promise<{
    data: Record<string, any>;
    rawText: string;
    provider: "openai";
    modelUsed?: string;
    errorMessage?: string;
  }> => {
    const pass1 = await runDirectVisionStructuredOcr(img, side);
    if (pass1.errorMessage) {
      return {
        data: {},
        rawText: "",
        provider: "openai",
        modelUsed: pass1.modelUsed,
        errorMessage: pass1.errorMessage || "تعذر قراءة بيانات البطاقة عبر OpenAI.",
      };
    }

    const baseData: Record<string, any> = pass1.data || {};
    const activeModel = pass1.modelUsed;
    let finalRawText = pass1.rawText;

    if (side === "front") {
      const name1 = assembleArabicName(baseData);
      const name1Words = name1.split(/\s+/).filter(Boolean);
      const nid1DigitsArr = Array.isArray(baseData.nationalIdDigitsLeftToRight)
        ? baseData.nationalIdDigitsLeftToRight.map((d: unknown) => toLatinDigits(d).replace(/\D/g, "")).join("")
        : "";
      const nid1 = resolveBestNationalId(
        baseData.nationalId,
        nid1DigitsArr,
        baseData.nationalIdArabicDigits,
        extractNationalIdFromRawTranscript(finalRawText)
      );
      const nid1Valid = isStructurallyValidEgyptianNationalId(nid1);

      const issues: string[] = [];
      if (name1Words.length < 4) {
        issues.push(
          `القراءة الأولى أعطت الاسم ("${name1 || "فارغ"}") بعدد (${name1Words.length}) مقاطع فقط! بطاقة الرقم القومي المصرية تحتوي على 4 أو 5 مقاطع للاسم على سطرين أعلى يمين البطاقة. اقرأ السطر الأول والسطر الثاني (والثالث إن وجد) بالكامل دون حذف أي مقطع (حتى لو تكرر الاسم الأول مع اسم الأب مثل محمد محمد).`
        );
      }
      if (!nid1Valid) {
        issues.push(
          `القراءة الأولى أعطت الرقم القومي ("${nid1 || "فارغ"}") وهو غير مكتمل أو غير صالح (يجب أن يكون 14 رقماً بالضبط من اليسار لليمين تبدأ بـ 2 أو 3 مع تاريخ ميلاد وكود محافظة صحيح). افحص كل رقم من الأرقام الـ 14 المطبوعة أسفل يمين البطاقة بعناية خاصة النقطة (٠) والفرق بين ٢ و٣ و٥ و٠.`
        );
      }

      if (issues.length > 0) {
        const stage3 = await runTargetedVisualVerify(
          img,
          "front",
          finalRawText,
          issues.join("\n"),
          activeModel || undefined
        );
        if (!stage3.errorMessage && Object.keys(stage3.data).length > 0) {
          const name2 = assembleArabicName(stage3.data);
          const name2Words = name2.split(/\s+/).filter(Boolean);
          const nid2DigitsArr = Array.isArray(stage3.data.nationalIdDigitsLeftToRight)
            ? stage3.data.nationalIdDigitsLeftToRight.map((d: unknown) => toLatinDigits(d).replace(/\D/g, "")).join("")
            : "";
          const nid2 = resolveBestNationalId(
            stage3.data.nationalId,
            nid2DigitsArr,
            stage3.data.nationalIdArabicDigits
          );
          const nid2Valid = isStructurallyValidEgyptianNationalId(nid2);

          const bestName =
            name2Words.length > name1Words.length || (!name1 && name2)
              ? name2
              : name1;
          const bestNid = nid2Valid
            ? nid2
            : nid1Valid
              ? nid1
              : nid2.length > nid1.length
                ? nid2
                : nid1;

          if (
            Array.isArray(stage3.data.allVisibleLinesTopToBottom) &&
            stage3.data.allVisibleLinesTopToBottom.length > 0
          ) {
            const v3Text = stage3.data.allVisibleLinesTopToBottom.join("\n").trim();
            if (v3Text.length > finalRawText.length) {
              finalRawText = v3Text;
            }
          }

          return {
            data: {
              ...baseData,
              ...stage3.data,
              fullArabicName: bestName,
              arabicName: bestName,
              nationalId: bestNid,
            },
            rawText: finalRawText,
            provider: "openai",
            modelUsed: stage3.modelUsed || activeModel,
          };
        }
      }

      return {
        data: {
          ...baseData,
          fullArabicName: name1,
          arabicName: name1,
          nationalId: nid1,
        },
        rawText: finalRawText,
        provider: "openai",
        modelUsed: activeModel,
      };
    } else {
      const prof1 = cleanProfessionText(baseData);
      const nidBack1Arr = Array.isArray(baseData.nationalIdFromBackDigitsLeftToRight)
        ? baseData.nationalIdFromBackDigitsLeftToRight.map((d: unknown) => toLatinDigits(d).replace(/\D/g, "")).join("")
        : "";
      const nidBack1 = resolveBestNationalId(
        baseData.nationalIdFromBack,
        nidBack1Arr,
        baseData.nationalIdFromBackArabicDigits,
        extractNationalIdFromRawTranscript(finalRawText)
      );
      const nidBack1Valid = isStructurallyValidEgyptianNationalId(nidBack1);

      const issues: string[] = [];
      if (!prof1 || prof1.length < 3) {
        issues.push(
          `القراءة الأولى لم تلتقط المهنة كاملة ("${prof1 || "فارغ"}"). افحص ظهر البطاقة بدقة: المهنة تقع مباشرة أعلى سطر (ذكر/أنثى + مسلم/مسيحي + الحالة الاجتماعية) وتحت الرقم القومي العلوي، وقد تكون سطراً أو سطرين أو ثلاثة أسطر. استخرجها كاملة بدون اختصار.`
        );
      }
      if (!nidBack1Valid) {
        issues.push(
          `الرقم القومي المقروء من أعلى ظهر البطاقة ("${nidBack1 || "فارغ"}") غير مكتمل أو غير صالح (يجب أن يكون 14 رقماً صالحاً من اليسار لليمين). أعد قراءته رقماً برقم بدقة.`
        );
      }

      if (issues.length > 0) {
        const stage3 = await runTargetedVisualVerify(
          img,
          "back",
          finalRawText,
          issues.join("\n"),
          activeModel || undefined
        );
        if (!stage3.errorMessage && Object.keys(stage3.data).length > 0) {
          const prof2 = cleanProfessionText(stage3.data);
          const nidBack2Arr = Array.isArray(stage3.data.nationalIdFromBackDigitsLeftToRight)
            ? stage3.data.nationalIdFromBackDigitsLeftToRight.map((d: unknown) => toLatinDigits(d).replace(/\D/g, "")).join("")
            : "";
          const nidBack2 = resolveBestNationalId(
            stage3.data.nationalIdFromBack,
            nidBack2Arr,
            stage3.data.nationalIdFromBackArabicDigits
          );
          const nidBack2Valid = isStructurallyValidEgyptianNationalId(nidBack2);

          const bestProf = prof2.length > prof1.length ? prof2 : prof1;
          const bestNidBack = nidBack2Valid
            ? nidBack2
            : nidBack1Valid
              ? nidBack1
              : nidBack2.length > nidBack1.length
                ? nidBack2
                : nidBack1;

          if (
            Array.isArray(stage3.data.allVisibleLinesTopToBottom) &&
            stage3.data.allVisibleLinesTopToBottom.length > 0
          ) {
            const v3Text = stage3.data.allVisibleLinesTopToBottom.join("\n").trim();
            if (v3Text.length > finalRawText.length) {
              finalRawText = v3Text;
            }
          }

          return {
            data: {
              ...baseData,
              ...stage3.data,
              fullProfession: bestProf,
              profession: bestProf,
              nationalIdFromBack: bestNidBack,
            },
            rawText: finalRawText,
            provider: "openai",
            modelUsed: stage3.modelUsed || activeModel,
          };
        }
      }

      return {
        data: {
          ...baseData,
          fullProfession: prof1,
          profession: prof1,
          nationalIdFromBack: nidBack1,
        },
        rawText: finalRawText,
        provider: "openai",
        modelUsed: activeModel,
      };
    }
  };

  try {
    // Run front and back concurrently: Stage 1 (Verbatim Image-to-Text via OpenAI) -> Stage 2 (Structured Parsing via OpenAI) -> Stage 3 (Targeted Visual Verification if needed)
    const tasks: Promise<{
      side: "front" | "back";
      res: {
        data: Record<string, any>;
        rawText: string;
        provider: "openai";
        modelUsed?: string;
        errorMessage?: string;
      };
    }>[] = [];
    if (frontParsed) {
      tasks.push(
        runTextFirstVerifiedSideOcr(frontParsed, "front").then((r) => ({ side: "front" as const, res: r }))
      );
    }
    if (backParsed) {
      tasks.push(
        runTextFirstVerifiedSideOcr(backParsed, "back").then((r) => ({ side: "back" as const, res: r }))
      );
    }

    const results = await Promise.all(tasks);
    const extracted: any = {};
    const rawTextResult: { front?: string; back?: string } = {};
    const provider: "openai" = "openai";
    let modelUsed = "";
    let anySuccess = false;
    let firstError = "";
    let frontNationalId = "";
    let backNationalId = "";

    for (const item of results) {
      if (item.res.errorMessage) {
        if (!firstError) firstError = item.res.errorMessage;
        continue;
      }
      anySuccess = true;
      if (item.res.modelUsed) modelUsed = item.res.modelUsed;
      if (item.side === "front") {
        if (item.res.rawText) rawTextResult.front = item.res.rawText;
        const cleanedName = assembleArabicName(item.res.data);
        if (cleanedName) extracted.arabicName = cleanedName;
        frontNationalId = resolveBestNationalId(
          item.res.data.nationalId,
          item.res.data.nationalIdArabicDigits,
          extractNationalIdFromRawTranscript(item.res.rawText)
        );
        if (frontNationalId) extracted.nationalId = frontNationalId;
      } else {
        if (item.res.rawText) rawTextResult.back = item.res.rawText;
        const cleanedProf = cleanProfessionText(item.res.data);
        if (cleanedProf) extracted.profession = cleanedProf;
        backNationalId = resolveBestNationalId(
          item.res.data.nationalIdFromBack,
          item.res.data.nationalIdFromBackArabicDigits,
          extractNationalIdFromRawTranscript(item.res.rawText)
        );
        if (backNationalId) {
          extracted.nationalIdFromBack = backNationalId;
        }
      }
    }

    if (!anySuccess) {
      return res.status(502).json({
        error: firstError || "تعذر قراءة البطاقة حالياً، يرجى إعادة المحاولة.",
      });
    }

    // Cross-side National ID reconciliation when both front & back are present in one call
    if (backNationalId) {
      if (!frontNationalId) {
        extracted.nationalId = backNationalId;
      } else if (
        !isStructurallyValidEgyptianNationalId(frontNationalId) &&
        isStructurallyValidEgyptianNationalId(backNationalId)
      ) {
        extracted.nationalId = backNationalId;
      } else if (frontNationalId === backNationalId && isStructurallyValidEgyptianNationalId(frontNationalId)) {
        extracted.nationalIdVerifiedBothSides = true;
      }
    }

    if (extracted.nationalId && extracted.nationalId.length === 14) {
      const nidInfo = parseEgyptianNationalId(extracted.nationalId);
      if (nidInfo) {
        extracted.birthDate = nidInfo.birthDate;
        extracted.calculatedAge = nidInfo.age;
        extracted.gender = nidInfo.gender;
      }
    }

    const elapsedMs = Date.now() - startedAt;
    const finalModelLabel = modelUsed || lastWorkingOpenAiOcrModel || preferredOpenAiModel;
    console.log(
      `[OCR 2-Stage Text->Parse] Done in ${elapsedMs}ms via ${provider} (${finalModelLabel}) type=${documentType || (isBackOnly ? "national_id_back" : hasBack ? "national_id_both" : "national_id_front")} nameWords=${(extracted.arabicName || "").split(/\s+/).filter(Boolean).length} nidLen=${(extracted.nationalId || "").length} profLen=${(extracted.profession || "").length}`
    );

    res.json({
      status: "success",
      provider,
      model: finalModelLabel,
      pipeline: "openai_text_extract_then_parse",
      rawText: rawTextResult,
      extracted,
      documentType: documentType || (isBackOnly ? "national_id_back" : hasBack ? "national_id_both" : "national_id_front"),
      message: "تم استخراج النص وبيانات البطاقة بنجاح عبر OpenAI"
    });
  } catch (err: any) {
    console.error("AI OCR Document Scanner Error:", err?.message || err);
    res.status(500).json({ error: "فشل استخراج البيانات من البطاقة، يرجى إعادة المحاولة." });
  }
});

// 1A-1B. Re-parse Edited/Extracted Egyptian National ID Text via OpenAI
app.post("/api/ocr/parse-text", async (req, res) => {
  const { frontText, backText, preferredModel } = req.body || {};
  const cleanFrontText = typeof frontText === "string" ? frontText.trim().slice(0, 6000) : "";
  const cleanBackText = typeof backText === "string" ? backText.trim().slice(0, 6000) : "";

  if (!cleanFrontText && !cleanBackText) {
    return res.status(400).json({ error: "يرجى إدخال نص البطاقة لتحليله." });
  }

  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!openAiKey) {
    return res.status(503).json({
      error: "ميزة تحليل نص البطاقة تتطلب إضافة مفتاح OPENAI_API_KEY في إعدادات الخادم."
    });
  }

  const toLatinDigits = (value: unknown): string =>
    String(value || "")
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d).toString())
      .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d).toString());

  const extractNidFromText = (raw: string): string => {
    const latin = toLatinDigits(raw);
    const match = latin.match(/[23](?:[\s\-–—.]*\d){13}/);
    if (match) return match[0].replace(/\D/g, "");
    const digits = latin.replace(/\D/g, "");
    const sub = digits.match(/[23]\d{13}/);
    return sub ? sub[0] : "";
  };

  const requestedParseModel =
    typeof preferredModel === "string" && preferredModel.trim() && preferredModel !== "auto_best"
      ? preferredModel.trim()
      : "";
  const envParseRaw = (process.env.OPENAI_OCR_MODEL || "").trim();
  const envParseModel = envParseRaw && !/mini/i.test(envParseRaw) ? envParseRaw : "";
  const preferredModelResolved =
    requestedParseModel || envParseModel || lastWorkingOpenAiOcrModel || "gpt-5.4";
  const candidateModels = Array.from(
    new Set([preferredModelResolved, "gpt-5.4", "o3", "gpt-5.2", "gpt-5", "gpt-4.1", "gpt-4o", "gpt-4o-mini"])
  );

  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      fullArabicName: { type: "string" },
      nationalId: { type: "string" },
      nationalIdFromBack: { type: "string" },
      fullProfession: { type: "string" },
    },
    required: ["fullArabicName", "nationalId", "nationalIdFromBack", "fullProfession"],
  };

  const prompt = [
    "استخرج بيانات بطاقة الرقم القومي المصرية بدقة تامة من النص التالي بدون حذف أي مقطع من الاسم الرباعي/الخماسي وبدون بتر أي كلمة من المهنة:",
    cleanFrontText ? `\n[نص وجه البطاقة]:\n${cleanFrontText}` : "",
    cleanBackText ? `\n[نص ظهر البطاقة]:\n${cleanBackText}` : "",
    "\nقواعد صارمة:\n- fullArabicName: الاسم بالكامل بالعربية فقط بدون عنوان أو أرقام.\n- nationalId: الرقم القومي الـ 14 رقماً بالأرقام الإنجليزية (0-9) من الوجه.\n- nationalIdFromBack: الرقم القومي الـ 14 رقماً بالأرقام الإنجليزية من الظهر إن وجد.\n- fullProfession: المهنة أو المؤهل الكامل من الظهر بدون النوع أو الديانة أو الحالة الاجتماعية أو اسم الزوج أو تاريخ الانتهاء.",
  ]
    .filter(Boolean)
    .join("\n");

  for (const model of candidateModels) {
    const isReasoning = /^(o1|o3|o4|gpt-5)/i.test(model);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25000);
      try {
        const body: Record<string, any> = {
          model,
          max_completion_tokens: isReasoning ? 2048 : 800,
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "egyptian_id_text_parse",
              strict: true,
              schema,
            },
          },
          messages: [
            {
              role: "system",
              content:
                "You extract structured Egyptian National ID fields (fullArabicName, 14-digit nationalId, nationalIdFromBack, fullProfession) verbatim from Arabic OCR text without dropping any words or digits.",
            },
            { role: "user", content: prompt },
          ],
        };
        if (isReasoning) {
          body.reasoning_effort = "low";
        } else {
          body.temperature = 0;
        }

        const oaResp = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${openAiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const oaJson: any = await oaResp.json().catch(() => ({}));
        if (!oaResp.ok) {
          if (oaResp.status === 403 || oaResp.status === 404) continue;
          return res.status(502).json({ error: "تعذر تحليل النص عبر OpenAI حالياً، يرجى إعادة المحاولة." });
        }

        const content = String(oaJson?.choices?.[0]?.message?.content || "").trim();
        const parsed = JSON.parse(content || "{}");
        const frontNid =
          toLatinDigits(parsed.nationalId || "").replace(/\D/g, "").slice(0, 14) ||
          extractNidFromText(cleanFrontText);
        const backNid =
          toLatinDigits(parsed.nationalIdFromBack || "").replace(/\D/g, "").slice(0, 14) ||
          extractNidFromText(cleanBackText);
        const resolvedNid = frontNid.length === 14 ? frontNid : backNid.length === 14 ? backNid : frontNid || backNid;

        const extracted: Record<string, any> = {
          arabicName: String(parsed.fullArabicName || "").replace(/\s+/g, " ").trim(),
          nationalId: resolvedNid,
          nationalIdFromBack: backNid,
          profession: String(parsed.fullProfession || "").replace(/\s+/g, " ").trim(),
        };

        if (resolvedNid.length === 14) {
          const nidInfo = parseEgyptianNationalId(resolvedNid);
          if (nidInfo) {
            extracted.birthDate = nidInfo.birthDate;
            extracted.calculatedAge = nidInfo.age;
            extracted.gender = nidInfo.gender;
          }
        }

        return res.json({
          status: "success",
          provider: "openai",
          model,
          extracted,
        });
      } finally {
        clearTimeout(timeoutId);
      }
    } catch {
      continue;
    }
  }

  return res.status(502).json({ error: "تعذر تحليل النص عبر OpenAI حالياً." });
});

// 1A-2. Customer Passport Portrait Studio — OpenAI + Artguru Pipeline
// Stage 1: Fast face/head/neck geometry detection for exact 4.5x5.5 alignment without touching facial pixels
// Stage 2: Unrestricted OpenAI / Artguru background removal & enhancement
// Stage 3: Client-side high-res finishing & 4.5x6.5 card / print sheet composition

function parseIncomingDataUrl(raw: string): { mimeType: string; base64Data: string } | null {
  const ALLOWED_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.length > 20_000_000) return null;

  let mimeType = "image/jpeg";
  let base64Data = trimmed;
  if (trimmed.startsWith("data:")) {
    const m = trimmed.match(/^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!m) return null;
    mimeType = m[1].toLowerCase();
    base64Data = m[2].replace(/\s+/g, "");
  } else {
    base64Data = trimmed.replace(/\s+/g, "");
  }
  if (mimeType === "image/jpg") mimeType = "image/jpeg";
  if (!ALLOWED_MIMES.has(mimeType) || !base64Data) return null;
  return { mimeType, base64Data };
}

function clampCoord(v: unknown, fallback: number, min = 0, max = 1000): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeDetectedGeometry(raw: any) {
  const faceLeftX = clampCoord(raw?.faceLeftX, 340, 40, 880);
  const faceRightX = clampCoord(raw?.faceRightX, 660, faceLeftX + 60, 960);
  const faceCenterX = clampCoord(raw?.faceCenterX, Math.round((faceLeftX + faceRightX) / 2), faceLeftX, faceRightX);
  const headTopY = clampCoord(raw?.headTopY, 120, 0, 750);
  const faceTopY = clampCoord(raw?.faceTopY, Math.min(headTopY + 90, 820), headTopY, 850);
  const chinY = clampCoord(raw?.chinY, Math.min(faceTopY + 320, 960), faceTopY + 70, 980);
  const eyesY = clampCoord(raw?.eyesY, Math.round(faceTopY + (chinY - faceTopY) * 0.42), faceTopY, chinY);
  const neckBottomY = clampCoord(raw?.neckBottomY, Math.min(chinY + 110, 995), chinY + 20, 1000);
  return {
    faceCenterX,
    eyesY,
    headTopY,
    faceTopY,
    chinY,
    faceLeftX,
    faceRightX,
    neckBottomY,
    hasHijab: Boolean(raw?.hasHijab),
  };
}

app.post("/api/photo/detect-face", async (req, res) => {
  const { image } = req.body || {};
  const parsed = typeof image === "string" ? parseIncomingDataUrl(image) : null;
  if (!parsed) {
    return res.status(400).json({ error: "يرجى إرسال صورة صالحة لتحديد موقع الوجه." });
  }

  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();

  const detectPrompt = `Analyze this portrait photograph and locate the main person's head, face, eyes, chin, and collar line using normalized 0 to 1000 coordinates (0 = top/left edge, 1000 = bottom/right edge).
Return ONLY valid JSON with these exact keys:
{
  "faceCenterX": number,
  "eyesY": number,
  "headTopY": number,
  "faceTopY": number,
  "chinY": number,
  "faceLeftX": number,
  "faceRightX": number,
  "neckBottomY": number,
  "hasHijab": boolean
}
Guidelines:
- headTopY: very top of the hair or headscarf/hijab.
- faceTopY: top of the forehead/hairline (or front edge of hijab on forehead).
- eyesY: vertical center of the pupils.
- chinY: very bottom tip of the chin.
- faceLeftX / faceRightX: left and right outer edges of the face/cheeks (not including wide shoulders).
- neckBottomY: where the neck meets the shirt collar / upper chest.
- hasHijab: true if wearing a headscarf/hijab, false otherwise.`;

  const tryOpenAiDetect = async () => {
    if (!openAiKey) return null;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    try {
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_OCR_MODEL || "gpt-4o-mini",
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: detectPrompt },
                {
                  type: "image_url",
                  image_url: {
                    url: `data:${parsed.mimeType};base64,${parsed.base64Data}`,
                    detail: "low",
                  },
                },
              ],
            },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const json: any = await resp.json().catch(() => ({}));
      const txt = json?.choices?.[0]?.message?.content;
      if (!txt) return null;
      return sanitizeDetectedGeometry(JSON.parse(txt));
    } catch {
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  };

  const geometry = await tryOpenAiDetect();

  if (!geometry) {
    return res.json({
      status: "fallback",
      geometry: sanitizeDetectedGeometry({}),
    });
  }

  return res.json({
    status: "success",
    geometry,
  });
});

const ARTGURU_BASE = "https://api.artguru.ai";
const ARTGURU_SAFE_TASK_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const ARTGURU_ALLOWED_BUSINESS_TYPES = new Set([
  "ENHANCE",
  "UNBLUR",
  "UPSCALE",
  "REMOVE_BACKGROUND",
]);
const ARTGURU_ALLOWED_STEP_TAGS = new Set([
  "enhance:portrait",
  "unblur:portrait",
  "upscale:4k:portrait",
  "remove-bg",
]);

function isSafeExternalHttpsImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.includes(":") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
    ) {
      return false;
    }
    return host.includes(".");
  } catch {
    return false;
  }
}

function mapArtguruHttpError(status: number, json: any, contextLabel: string): string {
  const msg = String(json?.message || json?.msg || json?.error || "").trim();
  const msgLower = msg.toLowerCase();
  const bizCode = typeof json?.code === "number" ? json.code : undefined;
  if (
    status === 401 ||
    status === 403 ||
    bizCode === -1 ||
    msgLower.includes("api key") ||
    msgLower.includes("api-key") ||
    msgLower.includes("unauthorized")
  ) {
    return "مفتاح Artguru API غير صالح أو غير مفعّل، يرجى مراجعة ARTGURU_API_KEY في الإعدادات (Settings > Secrets).";
  }
  if (
    status === 402 ||
    msgLower.includes("credit") ||
    msgLower.includes("balance") ||
    msgLower.includes("quota") ||
    msgLower.includes("insufficient")
  ) {
    return "رصيد النقاط (Credits) في حساب Artguru API غير كافٍ حالياً. يرجى شحن الرصيد أو التبديل مؤقتاً إلى OpenAI.";
  }
  if (
    status === 429 ||
    bizCode === -1000 ||
    msgLower.includes("rate limit") ||
    msgLower.includes("too many") ||
    msgLower.includes("temporarily unavailable")
  ) {
    return "خادم Artguru مشغول مؤقتاً أو تم بلوغ الحد الأقصى للطلبات المتزامنة، يرجى الانتظار ثوانٍ وإعادة المحاولة.";
  }
  const codeHint = bizCode !== undefined ? `code=${bizCode}` : `HTTP ${status}`;
  return `تعذر تنفيذ ${contextLabel} عبر Artguru حالياً (${codeHint}${msg ? `: ${msg.slice(0, 120)}` : ""}).`;
}

async function downloadSafeArtguruImageAsDataUrl(initialUrl: string): Promise<string> {
  let targetUrl = initialUrl;
  let imgResp: Response | null = null;
  for (let hop = 0; hop < 3; hop++) {
    if (!isSafeExternalHttpsImageUrl(targetUrl)) {
      throw new Error("رابط الصورة الناتجة من Artguru غير صالح للأمان.");
    }
    const dlController = new AbortController();
    const dlTimeout = setTimeout(() => dlController.abort(), 30000);
    let resp: Response;
    try {
      resp = await fetch(targetUrl, {
        method: "GET",
        redirect: "manual",
        signal: dlController.signal,
      });
    } finally {
      clearTimeout(dlTimeout);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (!loc) {
        throw new Error("رابط إعادة التوجيه للصورة من Artguru غير مكتمل.");
      }
      targetUrl = new URL(loc, targetUrl).toString();
      continue;
    }
    imgResp = resp;
    break;
  }

  if (!imgResp) {
    throw new Error("تجاوز تنزيل الصورة من Artguru الحد الأقصى لإعادة التوجيه.");
  }
  if (!imgResp.ok) {
    throw new Error(`تعذر تنزيل الصورة المعالجة من خادم Artguru (HTTP ${imgResp.status}).`);
  }

  const fetchedMimeRaw = (imgResp.headers.get("content-type") || "image/png").split(";")[0].trim().toLowerCase();
  if (!fetchedMimeRaw.startsWith("image/")) {
    throw new Error("الاستجابة المستلمة من رابط نتيجة Artguru ليست ملف صورة صالحاً.");
  }

  const arrBuf = await imgResp.arrayBuffer();
  if (arrBuf.byteLength === 0 || arrBuf.byteLength > 18 * 1024 * 1024) {
    throw new Error("حجم الصورة المستلمة من Artguru غير مناسب للمعالجة.");
  }

  return `data:${fetchedMimeRaw};base64,${Buffer.from(arrBuf).toString("base64")}`;
}

async function uploadBufferToArtguru(
  key: string,
  buf: Buffer,
  imgMime: string,
  ext: string
): Promise<string> {
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const formData = new FormData();
      const blob = new Blob([buf], { type: imgMime });
      // Official Artguru OpenAPI /api/v1/image/upload requires multipart field name "image"
      formData.append("image", blob, `portrait.${ext}`);

      const resp = await fetch(`${ARTGURU_BASE}/api/v1/image/upload`, {
        method: "POST",
        headers: {
          "x-api-key": key,
        },
        body: formData,
        signal: controller.signal,
      });

      const json: any = await resp.json().catch(() => ({}));
      const uploadedUrl =
        json?.data?.imageUrl ||
        json?.data?.url ||
        json?.data?.image ||
        json?.data?.fileUrl ||
        (typeof json?.data === "string" ? json.data : "") ||
        json?.imageUrl ||
        json?.url ||
        "";

      if (resp.ok && json?.code === 0 && uploadedUrl && typeof uploadedUrl === "string") {
        return uploadedUrl.trim();
      }
      if (resp.ok && uploadedUrl && typeof uploadedUrl === "string" && (json?.code === undefined || json?.code === 200)) {
        return uploadedUrl.trim();
      }

      console.warn(
        `[PhotoStudio][Artguru] upload failed attempt=${attempt + 1} status=${resp.status} requestId=${json?.requestId || ""} code=${json?.code ?? ""} msg=${json?.message || json?.msg || ""}`
      );
      lastErr = new Error(mapArtguruHttpError(resp.status, json, "رفع الصورة"));

      const isRetryable = resp.status === 429 || resp.status === 503 || json?.code === -1000;
      if (isRetryable && attempt === 0) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timeoutId);
    }
  }
  throw lastErr || new Error("تعذر رفع الصورة إلى خادم Artguru.");
}

async function submitArtguruTaskOnce(
  key: string,
  endpointPath:
    | "/api/v1/enhance/generate"
    | "/api/v1/unblur/generate"
    | "/api/v1/upscale/generate"
    | "/api/v1/background/remove/generate",
  sourceImageUrl: string,
  stepLabel: string
): Promise<{ taskId: string; businessType: string; rank?: number; waitTime?: number; directUrl?: string }> {
  const payload: Record<string, any> = { image: sourceImageUrl };
  if (endpointPath === "/api/v1/enhance/generate" || endpointPath === "/api/v1/unblur/generate") {
    payload.mode = "portrait";
  } else if (endpointPath === "/api/v1/upscale/generate") {
    payload.mode = "portrait";
    payload.resolution = "4k";
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);
    let resp: Response;
    let json: any = {};
    try {
      resp = await fetch(`${ARTGURU_BASE}${endpointPath}`, {
        method: "POST",
        headers: {
          "x-api-key": key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      json = await resp.json().catch(() => ({}));
    } finally {
      clearTimeout(timeoutId);
    }

    const taskId = String(json?.data?.taskId || json?.taskId || "").trim();
    const businessType = String(json?.data?.businessType || json?.businessType || "").trim().toUpperCase();
    const directUrl = String(json?.data?.generateUrl || json?.generateUrl || "").trim();

    if (resp.ok && (json?.code === 0 || json?.code === 200 || json?.code === undefined)) {
      if (directUrl && isSafeExternalHttpsImageUrl(directUrl)) {
        return { taskId: taskId || "direct", businessType: businessType || "ENHANCE", directUrl };
      }
      if (taskId && ARTGURU_SAFE_TASK_ID_RE.test(taskId) && ARTGURU_ALLOWED_BUSINESS_TYPES.has(businessType)) {
        return {
          taskId,
          businessType,
          rank: typeof json?.data?.asyncTaskQueueVO?.rank === "number" ? json.data.asyncTaskQueueVO.rank : undefined,
          waitTime:
            typeof json?.data?.asyncTaskQueueVO?.waitTime === "number" ? json.data.asyncTaskQueueVO.waitTime : undefined,
        };
      }
    }

    console.warn(
      `[PhotoStudio][Artguru] submit ${endpointPath} failed attempt=${attempt + 1} status=${resp.status} requestId=${json?.requestId || ""} code=${json?.code ?? ""} msg=${json?.message || json?.msg || ""}`
    );
    const isRetryable = resp.status === 429 || resp.status === 503 || json?.code === -1000;
    if (isRetryable && attempt === 0) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    throw new Error(mapArtguruHttpError(resp.status, json, stepLabel));
  }

  throw new Error(`تعذر إرسال مهمة ${stepLabel} إلى Artguru.`);
}

interface PassportEnhanceJobRecord {
  id: string;
  status: "pending" | "ready" | "error";
  stage: string;
  createdAt: number;
  updatedAt: number;
  provider?: "artguru" | "openai";
  model?: string;
  usedMask?: boolean;
  fallbackNotice?: string;
  outputBuffer?: Buffer;
  outputMimeType?: string;
  error?: string;
}

const passportEnhanceJobs = new Map<string, PassportEnhanceJobRecord>();
const PASSPORT_JOB_TTL_MS = 10 * 60 * 1000;

function cleanupExpiredPassportJobs() {
  const now = Date.now();
  for (const [id, job] of passportEnhanceJobs.entries()) {
    if (now - job.updatedAt > PASSPORT_JOB_TTL_MS) {
      passportEnhanceJobs.delete(id);
    }
  }
  // Cap total buffered jobs in memory to prevent unbounded RAM growth
  if (passportEnhanceJobs.size > 24) {
    const oldest = Array.from(passportEnhanceJobs.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    for (let i = 0; i < oldest.length - 18; i++) {
      passportEnhanceJobs.delete(oldest[i][0]);
    }
  }
}

interface PassportEnhanceResult {
  provider: "artguru" | "openai";
  model: string;
  usedMask: boolean;
  outputDataUrl: string;
  outputMimeType: string;
  outputBuffer: Buffer;
  fallbackNotice?: string;
}

async function runPassportEnhanceCore(
  rawBody: any,
  onStage?: (stageLabel: string) => void
): Promise<PassportEnhanceResult> {
  const startedAt = Date.now();
  const {
    image,
    mask,
    preferredProvider,
    openAiModel,
    artguruMode = "enhance",
    whiteBackground = true,
    enhanceQuality = true,
    enhanceLighting = false,
    skinRetouch = false,
    detailSharpening = false,
    suitStyle = "keep_original",
    customClothingNote = "",
    customOpenAiPrompt = "",
    allowFallback = false,
  } = rawBody || {};

  if (!image || typeof image !== "string" || !image.trim()) {
    const err: any = new Error("يرجى التقاط أو رفع صورة العميل أولاً قبل المعالجة.");
    err.httpStatus = 400;
    throw err;
  }

  const parsedImage = parseIncomingDataUrl(image);
  if (!parsedImage) {
    const err: any = new Error("صيغة الصورة غير مدعومة أو حجمها كبير جداً (المسموح: JPG / PNG / WebP).");
    err.httpStatus = 400;
    throw err;
  }
  const { mimeType, base64Data } = parsedImage;

  const parsedMask = typeof mask === "string" && mask.trim() ? parseIncomingDataUrl(mask) : null;
  const maskBuffer = parsedMask && parsedMask.mimeType === "image/png" ? Buffer.from(parsedMask.base64Data, "base64") : null;

  const artguruApiKey = (process.env.ARTGURU_API_KEY || "").trim();
  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  const requestedOpenAiModel = typeof openAiModel === "string" && openAiModel.trim() ? openAiModel.trim() : "";
  const envOpenAiImageModel = (process.env.OPENAI_IMAGE_MODEL || "").trim();
  const resolvedProvider: "artguru" | "openai" =
    preferredProvider === "artguru" ? "artguru" : "openai";
  const resolvedArtguruMode: "enhance" | "unblur" | "upscale" =
    artguruMode === "unblur" ? "unblur" : artguruMode === "upscale" ? "upscale" : "enhance";
  const safeCustomDetails = [
    typeof customOpenAiPrompt === "string" ? customOpenAiPrompt.trim() : "",
    typeof customClothingNote === "string" ? customClothingNote.trim() : "",
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 2000);
  const shouldEnhanceQuality = Boolean(enhanceQuality || detailSharpening || enhanceLighting || skinRetouch);

  if (!artguruApiKey && !openAiKey) {
    const err: any = new Error(
      "تعديل الصور يتطلب تفعيل مفتاح OPENAI_API_KEY أو ARTGURU_API_KEY في إعدادات الخادم (Settings > Secrets)."
    );
    err.httpStatus = 503;
    throw err;
  }

  // UNRESTRICTED NATURAL PROMPT: Zero extra rules, zero artificial constraints — only what the user asked for!
  const promptParts: string[] = [];

  if (whiteBackground && shouldEnhanceQuality) {
    promptParts.push("Remove the background and replace it with a pure white background, and enhance the photo quality.");
  } else if (whiteBackground) {
    promptParts.push("Remove the background and replace it with a pure white background.");
  } else if (shouldEnhanceQuality) {
    promptParts.push("Enhance the photo quality.");
  }

  if (suitStyle === "mens_suit_tie") {
    promptParts.push("Dress the person in a classic dark formal suit, white shirt, and tie.");
  } else if (suitStyle === "mens_suit_open") {
    promptParts.push("Dress the person in a classic dark formal suit with a white shirt and no tie.");
  } else if (suitStyle === "womens_blazer") {
    promptParts.push("Dress the person in a formal dark women's blazer over a white top.");
  }

  if (safeCustomDetails) {
    promptParts.push(safeCustomDetails);
  }

  if (promptParts.length === 0) {
    promptParts.push("Remove the background and replace it with a pure white background, and enhance the photo quality.");
  }

  const editPrompt = promptParts.join(" ");
  const imageBuffer = Buffer.from(base64Data, "base64");
  const fileExt = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";

  let outputDataUrl = "";
  let usedProvider: "artguru" | "openai" = resolvedProvider;
  let usedModel = "";
  let usedMask = false;
  let artguruError = "";
  let openAiError = "";

  const runArtguruEdit = async () => {
    if (outputDataUrl) return;
    if (!artguruApiKey) {
      artguruError =
        "مفتاح Artguru API غير مضاف بعد. يرجى إضافة ARTGURU_API_KEY في إعدادات الأسرار (Settings > Secrets) أو اختيار OpenAI.";
      return;
    }

    const submitAndPoll = async (
      endpointPath:
        | "/api/v1/enhance/generate"
        | "/api/v1/unblur/generate"
        | "/api/v1/upscale/generate"
        | "/api/v1/background/remove/generate",
      sourceImageUrl: string,
      stepLabel: string
    ): Promise<string> => {
      const submitted = await submitArtguruTaskOnce(artguruApiKey, endpointPath, sourceImageUrl, stepLabel);
      if (submitted.directUrl) return submitted.directUrl;

      const pollUrl = `${ARTGURU_BASE}/api/v1/tasks/${encodeURIComponent(submitted.businessType)}/${encodeURIComponent(submitted.taskId)}`;
      const pollDeadline = Date.now() + 75000;

      while (Date.now() < pollDeadline) {
        await new Promise((r) => setTimeout(r, 1500));
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15000);
        let pollResp: Response;
        let pollJson: any = {};
        try {
          pollResp = await fetch(pollUrl, {
            method: "GET",
            headers: { "x-api-key": artguruApiKey },
            signal: controller.signal,
          });
          pollJson = await pollResp.json().catch(() => ({}));
        } finally {
          clearTimeout(timeoutId);
        }

        if (!pollResp.ok) {
          if (pollResp.status === 429 || pollResp.status >= 500) continue;
          throw new Error(mapArtguruHttpError(pollResp.status, pollJson, stepLabel));
        }

        const taskData = pollJson?.data || pollJson || {};
        const status = String(taskData?.status || "").toUpperCase();

        if (status === "SUCCESS" || status === "SUCCEEDED" || status === "COMPLETED") {
          const genUrl = String(taskData?.generateUrl || taskData?.url || taskData?.resultUrl || "").trim();
          if (!genUrl) {
            throw new Error(`اكتملت عملية ${stepLabel} عبر Artguru بدون رابط للصورة الناتجة.`);
          }
          return genUrl;
        }
        if (status === "FAIL" || status === "FAILED" || status === "ERROR" || status === "OTHER") {
          const reason = String(taskData?.errorMessage || taskData?.message || pollJson?.message || "").trim();
          throw new Error(
            `تعذر إتمام ${stepLabel} عبر Artguru (${status}${reason ? `: ${reason.slice(0, 100)}` : ""}).`
          );
        }
      }

      throw new Error(`استغرقت معالجة ${stepLabel} عبر Artguru وقتاً أطول من المعتاد، يرجى إعادة المحاولة.`);
    };

    try {
      let currentImageUrl = await uploadBufferToArtguru(artguruApiKey, imageBuffer, mimeType, fileExt);
      const executedSteps: string[] = [];

      const shouldRunQualityStage = Boolean(
        enhanceLighting || skinRetouch || detailSharpening || !whiteBackground
      );

      if (shouldRunQualityStage) {
        if (resolvedArtguruMode === "unblur") {
          currentImageUrl = await submitAndPoll("/api/v1/unblur/generate", currentImageUrl, "إزالة الضبابية (Unblur)");
          executedSteps.push("unblur:portrait");
        } else if (resolvedArtguruMode === "upscale") {
          currentImageUrl = await submitAndPoll("/api/v1/upscale/generate", currentImageUrl, "تكبير الدقة 4K (Upscale)");
          executedSteps.push("upscale:4k:portrait");
        } else {
          currentImageUrl = await submitAndPoll("/api/v1/enhance/generate", currentImageUrl, "تحسين البورتريه HD");
          executedSteps.push("enhance:portrait");
        }
      }

      if (whiteBackground) {
        currentImageUrl = await submitAndPoll("/api/v1/background/remove/generate", currentImageUrl, "عزل الخلفية البيضاء");
        executedSteps.push("remove-bg");
      }

      outputDataUrl = await downloadSafeArtguruImageAsDataUrl(currentImageUrl);
      usedProvider = "artguru";
      usedModel = `artguru (${executedSteps.join(" + ")})`;
      usedMask = false;
    } catch (err: any) {
      if (err?.name === "AbortError") {
        artguruError = "انتهت مهلة الاتصال بخدمة Artguru API، يرجى إعادة المحاولة.";
      } else {
        artguruError = err?.message || "تعذر معالجة الصورة عبر Artguru حالياً.";
      }
    }
  };

  const runOpenAiEdit = async () => {
    if (!openAiKey || outputDataUrl) return;
    // Strictly use the exact OpenAI model typed by the user when provided; otherwise use env/default
    const candidateModels = requestedOpenAiModel
      ? [requestedOpenAiModel]
      : Array.from(
          new Set(
            [
              envOpenAiImageModel,
              "gpt-image-2.6-sunburst",
              "gpt-image-1.5",
            ].filter(Boolean)
          )
        );

    let hadAccessError = false;
    let lastAccessErrMsg = "";

    for (const modelName of candidateModels) {
      const isGptImage2 = modelName.toLowerCase().startsWith("gpt-image-2");
      onStage?.(
        `جاري إزالة الخلفية البيضاء وتحسين الجودة عبر OpenAI (${modelName})...`
      );

      const attemptCall = async (opts: {
        includeInputFidelity: boolean;
        includeComplexity: boolean;
        includeMask: boolean;
        includeOutputFormat: boolean;
        includeQuality: boolean;
        includeSize: boolean;
      }) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 120000);
        try {
          const formData = new FormData();
          formData.append("model", modelName);
          formData.append("prompt", editPrompt);
          if (opts.includeSize) {
            formData.append("size", "auto");
          }
          if (opts.includeQuality) {
            formData.append("quality", "high");
          }
          if (opts.includeOutputFormat) {
            formData.append("output_format", "png");
          }
          if (opts.includeComplexity && isGptImage2) {
            formData.append("complexity", "low");
          }
          // Only gpt-image-1.5 / chatgpt-image-latest support input_fidelity; gpt-image-2* models reject it
          if (opts.includeInputFidelity && !isGptImage2 && !modelName.includes("mini")) {
            formData.append("input_fidelity", "high");
          }
          const blob = new Blob([imageBuffer], { type: mimeType });
          formData.append("image", blob, `portrait.${fileExt}`);

          const canSendMask = Boolean(opts.includeMask && maskBuffer && mimeType === "image/png");
          if (canSendMask && maskBuffer) {
            const maskBlob = new Blob([maskBuffer], { type: "image/png" });
            formData.append("mask", maskBlob, "mask.png");
          }

          const response = await fetch("https://api.openai.com/v1/images/edits", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${openAiKey}`,
            },
            body: formData,
            signal: controller.signal,
          });

          const json: any = await response.json().catch(() => ({}));
          return { response, json, sentMask: canSendMask };
        } finally {
          clearTimeout(timeoutId);
        }
      };

      try {
        const callOpts = {
          includeInputFidelity: !isGptImage2 && !modelName.includes("mini"),
          includeComplexity: false,
          includeMask: Boolean(maskBuffer && mimeType === "image/png"),
          includeOutputFormat: true,
          includeQuality: true,
          includeSize: true,
        };

        let { response, json, sentMask } = await attemptCall(callOpts);

        // Automatically strip any optional parameter rejected with HTTP 400
        for (let retryIdx = 0; retryIdx < 5 && !response.ok && response.status === 400; retryIdx++) {
          const errParam = String(json?.error?.param || "").toLowerCase();
          const msgLower = String(json?.error?.message || "").toLowerCase();
          const isParamRejection =
            msgLower.includes("does not support") ||
            msgLower.includes("unknown parameter") ||
            msgLower.includes("invalid value") ||
            msgLower.includes("unrecognized");

          if (errParam === "model" && !isParamRejection) {
            break;
          }

          let changed = false;
          if (callOpts.includeInputFidelity && (errParam === "input_fidelity" || msgLower.includes("input_fidelity"))) {
            callOpts.includeInputFidelity = false;
            changed = true;
          } else if (callOpts.includeComplexity && (errParam === "complexity" || msgLower.includes("complexity"))) {
            callOpts.includeComplexity = false;
            changed = true;
          } else if (callOpts.includeQuality && (errParam === "quality" || msgLower.includes("quality"))) {
            callOpts.includeQuality = false;
            changed = true;
          } else if (callOpts.includeSize && (errParam === "size" || msgLower.includes("size"))) {
            callOpts.includeSize = false;
            changed = true;
          } else if (
            callOpts.includeMask &&
            (errParam === "mask" || msgLower.includes("mask") || msgLower.includes("alpha") || msgLower.includes("rgba"))
          ) {
            callOpts.includeMask = false;
            changed = true;
          } else if (callOpts.includeOutputFormat && (errParam === "output_format" || msgLower.includes("output_format"))) {
            callOpts.includeOutputFormat = false;
            changed = true;
          } else if (
            callOpts.includeInputFidelity ||
            callOpts.includeComplexity ||
            callOpts.includeMask ||
            callOpts.includeOutputFormat ||
            callOpts.includeQuality ||
            callOpts.includeSize
          ) {
            callOpts.includeInputFidelity = false;
            callOpts.includeComplexity = false;
            callOpts.includeMask = false;
            callOpts.includeOutputFormat = false;
            callOpts.includeQuality = false;
            callOpts.includeSize = false;
            changed = true;
          }

          if (!changed) break;
          ({ response, json, sentMask } = await attemptCall(callOpts));
        }

        if (response.ok) {
          const b64 = json?.data?.[0]?.b64_json;
          const imgUrl = json?.data?.[0]?.url;
          if (b64) {
            outputDataUrl = `data:image/png;base64,${b64}`;
            usedProvider = "openai";
            usedModel = modelName;
            usedMask = sentMask;
            return;
          }
          if (imgUrl && typeof imgUrl === "string") {
            const imgResp = await fetch(imgUrl);
            if (imgResp.ok) {
              const arrBuf = await imgResp.arrayBuffer();
              const fetchedMime = imgResp.headers.get("content-type") || "image/png";
              outputDataUrl = `data:${fetchedMime};base64,${Buffer.from(arrBuf).toString("base64")}`;
              usedProvider = "openai";
              usedModel = modelName;
              usedMask = sentMask;
              return;
            }
          }
        }

        const errCode = String(json?.error?.code || json?.error?.type || `HTTP_${response.status}`);
        const errParam = String(json?.error?.param || "");
        const errMsg = String(json?.error?.message || "");
        const errMsgLower = errMsg.toLowerCase();
        console.warn(`[PhotoStudio][OpenAI] model=${modelName} status=${response.status} code=${errCode} param=${errParam} msg=${errMsg}`);

        if (response.status === 401) {
          openAiError = "مفتاح OpenAI API غير صالح، يرجى مراجعة OPENAI_API_KEY في الإعدادات.";
          return;
        }
        if (response.status === 429) {
          openAiError = "تم تجاوز حد الاستخدام أو الرصيد في حساب OpenAI API حالياً.";
          return;
        }
        if (errMsgLower.includes("verified") || errMsgLower.includes("verify your organization")) {
          openAiError = `موديل صور OpenAI (${modelName}) يتطلب إتمام توثيق المنظمة (Organization Verification) في لوحة platform.openai.com — حساب الـ API منفصل عن اشتراك موقع ChatGPT.`;
          return;
        }

        const isModelUnsupported =
          response.status === 403 ||
          response.status === 404 ||
          errCode === "model_not_found" ||
          (response.status === 400 && errParam.toLowerCase() === "model" && !errMsgLower.includes("does not support"));

        if (isModelUnsupported) {
          hadAccessError = true;
          if (errMsg) lastAccessErrMsg = errMsg;
          continue;
        }
        const detailHint = errMsg ? errMsg.slice(0, 180) : errParam ? `${errCode}: ${errParam}` : errCode;
        openAiError = `تعذر معالجة الصورة عبر OpenAI حالياً (${detailHint}).`;
        return;
      } catch (err: any) {
        openAiError =
          err?.name === "AbortError"
            ? "انتهت مهلة معالجة الصورة عبر OpenAI، يرجى إعادة المحاولة."
            : "تعذر الاتصال بخدمة OpenAI لتعديل الصور حالياً.";
        return;
      }
    }

    if (!outputDataUrl && !openAiError && hadAccessError) {
      const triedList = candidateModels.join(" / ");
      const exactHint = lastAccessErrMsg ? ` — رد OpenAI: ${lastAccessErrMsg.slice(0, 180)}` : "";
      openAiError = `حساب OpenAI API الحالي لا يملك صلاحية الوصول للموديل (${triedList}) أو أن الاسم غير متاح على مفتاح الـ API.${exactHint}`;
    }
  };

  try {
    let fallbackNotice = "";
    if (resolvedProvider === "artguru") {
      await runArtguruEdit();
      if (!outputDataUrl && allowFallback && artguruApiKey && openAiKey) {
        await runOpenAiEdit();
        if (outputDataUrl && artguruError) {
          fallbackNotice = "تعذر استخدام Artguru مؤقتاً، فتمت المعالجة تلقائياً عبر OpenAI.";
        }
      }
    } else {
      if (!openAiKey) {
        openAiError = "مفتاح OPENAI_API_KEY غير مضاف في إعدادات الخادم (Settings > Secrets).";
      } else {
        await runOpenAiEdit();
      }
    }

    if (!outputDataUrl) {
      const finalError =
        resolvedProvider === "artguru"
          ? (artguruError || openAiError || "تعذر معالجة الصورة عبر Artguru حالياً.")
          : (openAiError || "تعذر معالجة الصورة عبر OpenAI حالياً.");
      const err: any = new Error(finalError);
      err.httpStatus = 502;
      throw err;
    }

    const elapsedMs = Date.now() - startedAt;
    const sizeKb = Math.round(outputDataUrl.length / 1024);
    console.log(`[PhotoStudio] Done in ${elapsedMs}ms via ${usedProvider} (${usedModel}, mask=${usedMask}, ${sizeKb}KB)`);

    const parsedOut = parseIncomingDataUrl(outputDataUrl);
    const outputMimeType = parsedOut?.mimeType || "image/png";
    const outputBuffer = parsedOut
      ? Buffer.from(parsedOut.base64Data, "base64")
      : Buffer.from(outputDataUrl.replace(/^data:[^;]+;base64,/, ""), "base64");

    return {
      provider: usedProvider,
      model: usedModel,
      usedMask,
      outputDataUrl,
      outputMimeType,
      outputBuffer,
      fallbackNotice: fallbackNotice || undefined,
    };
  } catch (err: any) {
    if (err?.httpStatus) throw err;
    console.error("Passport Photo Studio Error:", err?.message || err);
    const wrapped: any = new Error("حدث خطأ غير متوقع أثناء معالجة الصورة، يرجى إعادة المحاولة.");
    wrapped.httpStatus = 500;
    throw wrapped;
  }
}

// Discover live image-editing models actually enabled on the configured OPENAI_API_KEY
app.get("/api/photo/openai-models", async (_req, res) => {
  const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!openAiKey) {
    return res.json({ status: "no_key", models: [] });
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${openAiKey}` },
      signal: controller.signal,
    });
    if (!resp.ok) {
      return res.json({ status: "error", models: [] });
    }
    const json: any = await resp.json().catch(() => ({}));
    const rawIds: string[] = Array.isArray(json?.data)
      ? json.data
          .map((m: any) => String(m?.id || "").trim())
          .filter((id: string) => Boolean(id))
      : [];

    const preferredOrder = [
      "gpt-image-2.6-sunburst",
      "gpt-image-2.6-flare",
      "gpt-image-2.5-sunburst",
      "gpt-image-2.5-flare",
      "gpt-image-1.5",
      "chatgpt-image-latest",
    ];

    const imageModels = rawIds
      .filter((id) => {
        const lower = id.toLowerCase();
        if (lower === "gpt-image-1" || lower === "gpt-image-1-mini") return false;
        return lower.startsWith("gpt-image-") || lower.startsWith("chatgpt-image");
      })
      .sort((a, b) => {
        const ia = preferredOrder.indexOf(a);
        const ib = preferredOrder.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return b.localeCompare(a);
      });

    res.setHeader("Cache-Control", "no-store");
    return res.json({ status: "success", models: imageModels });
  } catch {
    return res.json({ status: "error", models: [] });
  } finally {
    clearTimeout(timeoutId);
  }
});

// Fast Non-Blocking Start Endpoint for OpenAI Photo Studio (returns jobId in <100ms, immune to proxy timeouts!)
app.post("/api/photo/enhance-passport/start", (req, res) => {
  cleanupExpiredPassportJobs();

  const body = req.body || {};
  const image = body?.image;
  if (!image || typeof image !== "string" || !image.trim()) {
    return res.status(400).json({ error: "يرجى التقاط أو رفع صورة العميل أولاً قبل المعالجة." });
  }
  const parsedImage = parseIncomingDataUrl(image);
  if (!parsedImage) {
    return res.status(400).json({ error: "صيغة الصورة غير مدعومة أو حجمها كبير جداً (المسموح: JPG / PNG / WebP)." });
  }
  if (!(process.env.ARTGURU_API_KEY || "").trim() && !(process.env.OPENAI_API_KEY || "").trim()) {
    return res.status(503).json({
      error: "تعديل الصور يتطلب تفعيل مفتاح OPENAI_API_KEY أو ARTGURU_API_KEY في إعدادات الخادم (Settings > Secrets).",
    });
  }

  const jobId = crypto.randomUUID();
  const now = Date.now();
  const initialStage = "جاري بدء إزالة الخلفية وتحسين الجودة عبر OpenAI...";

  const job: PassportEnhanceJobRecord = {
    id: jobId,
    status: "pending",
    stage: initialStage,
    createdAt: now,
    updatedAt: now,
  };
  passportEnhanceJobs.set(jobId, job);

  // Fire-and-forget background processing so HTTP returns immediately
  void runPassportEnhanceCore(body, (stageLabel) => {
    const existing = passportEnhanceJobs.get(jobId);
    if (existing && existing.status === "pending") {
      existing.stage = stageLabel;
      existing.updatedAt = Date.now();
    }
  })
    .then((result) => {
      const existing = passportEnhanceJobs.get(jobId);
      if (!existing) return;
      existing.status = "ready";
      existing.stage = "اكتملت المعالجة بنجاح";
      existing.provider = result.provider;
      existing.model = result.model;
      existing.usedMask = result.usedMask;
      existing.fallbackNotice = result.fallbackNotice;
      existing.outputBuffer = result.outputBuffer;
      existing.outputMimeType = result.outputMimeType;
      existing.updatedAt = Date.now();
    })
    .catch((err: any) => {
      const existing = passportEnhanceJobs.get(jobId);
      if (!existing) return;
      existing.status = "error";
      existing.error = err?.message || "تعذر معالجة الصورة حالياً، يرجى إعادة المحاولة.";
      existing.updatedAt = Date.now();
    });

  res.setHeader("Cache-Control", "no-store");
  return res.status(202).json({
    status: "pending",
    jobId,
    stage: initialStage,
  });
});

// Ultra-fast Polling Status Endpoint (<5ms, lightweight JSON)
app.get("/api/photo/enhance-passport/status/:jobId", (req, res) => {
  cleanupExpiredPassportJobs();
  const jobId = String(req.params.jobId || "").trim();
  const job = passportEnhanceJobs.get(jobId);
  res.setHeader("Cache-Control", "no-store");

  if (!job) {
    return res.status(404).json({
      status: "error",
      error: "انتهت صلاحية جلسة معالجة هذه الصورة أو أُعيد تشغيل الخادم. يرجى إعادة الضغط على زر المعالجة.",
    });
  }

  job.updatedAt = Date.now();

  if (job.status === "pending") {
    return res.json({
      status: "pending",
      stage: job.stage,
      elapsedMs: Date.now() - job.createdAt,
    });
  }

  if (job.status === "error") {
    const errorMsg = job.error || "تعذر معالجة الصورة حالياً، يرجى إعادة المحاولة.";
    passportEnhanceJobs.delete(jobId);
    return res.json({
      status: "error",
      error: errorMsg,
    });
  }

  return res.json({
    status: "ready",
    provider: job.provider || "openai",
    model: job.model || "openai",
    usedMask: Boolean(job.usedMask),
    fallbackNotice: job.fallbackNotice || undefined,
    mimeType: job.outputMimeType || "image/png",
    sizeBytes: job.outputBuffer?.length || 0,
  });
});

// Binary Image Download Endpoint (33% smaller than base64 JSON, zero JSON truncation!)
app.get("/api/photo/enhance-passport/result/:jobId", (req, res) => {
  const jobId = String(req.params.jobId || "").trim();
  const job = passportEnhanceJobs.get(jobId);
  res.setHeader("Cache-Control", "no-store");

  if (!job || job.status !== "ready" || !job.outputBuffer) {
    return res.status(404).json({ error: "الصورة المعالجة غير متاحة أو انتهت صلاحيتها، يرجى إعادة المحاولة." });
  }

  const mimeType = job.outputMimeType || "image/png";
  const buf = job.outputBuffer;
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Content-Length", String(buf.length));
  return res.status(200).send(buf);
});

// Legacy synchronous endpoint kept for backwards compatibility
app.post("/api/photo/enhance-passport", async (req, res) => {
  try {
    const result = await runPassportEnhanceCore(req.body);
    res.setHeader("Cache-Control", "no-store");
    return res.json({
      status: "success",
      provider: result.provider,
      model: result.model,
      usedMask: result.usedMask,
      image: result.outputDataUrl,
      fallbackNotice: result.fallbackNotice,
    });
  } catch (err: any) {
    const status = typeof err?.httpStatus === "number" ? err.httpStatus : 500;
    return res.status(status).json({
      error: err?.message || "حدث خطأ غير متوقع أثناء معالجة الصورة، يرجى إعادة المحاولة.",
    });
  }
});

// Fast Non-Blocking Artguru Start Endpoint (uploads + submits 1st async task in ~1-2s, never hits proxy timeout)
app.post("/api/photo/artguru/start", async (req, res) => {
  const {
    image,
    artguruMode = "enhance",
    artguruStage = "full",
    whiteBackground = true,
    enhanceLighting = true,
    skinRetouch = true,
    detailSharpening = true,
  } = req.body || {};

  const artguruApiKey = (process.env.ARTGURU_API_KEY || "").trim();
  if (!artguruApiKey) {
    return res.status(503).json({
      error: "مفتاح Artguru API غير مضاف بعد. يرجى إضافة ARTGURU_API_KEY في إعدادات الأسرار (Settings > Secrets).",
      missingKey: true,
    });
  }

  if (!image || typeof image !== "string" || !image.trim()) {
    return res.status(400).json({ error: "يرجى التقاط أو رفع صورة العميل أولاً قبل المعالجة." });
  }

  const parsedImage = parseIncomingDataUrl(image);
  if (!parsedImage) {
    return res.status(400).json({ error: "صيغة الصورة غير مدعومة أو حجمها كبير جداً (المسموح: JPG / PNG / WebP)." });
  }

  const resolvedMode: "enhance" | "unblur" | "upscale" =
    artguruMode === "unblur" ? "unblur" : artguruMode === "upscale" ? "upscale" : "enhance";
  const resolvedStage: "remove_bg_only" | "enhance_only" | "full" =
    artguruStage === "remove_bg_only"
      ? "remove_bg_only"
      : artguruStage === "enhance_only"
        ? "enhance_only"
        : "full";
  const shouldRunQualityStage =
    resolvedStage === "enhance_only"
      ? true
      : resolvedStage === "remove_bg_only"
        ? false
        : Boolean(enhanceLighting || skinRetouch || detailSharpening || !whiteBackground);

  try {
    const imgBuf = Buffer.from(parsedImage.base64Data, "base64");
    const ext = parsedImage.mimeType === "image/png" ? "png" : parsedImage.mimeType === "image/webp" ? "webp" : "jpg";
    const uploadedUrl = await uploadBufferToArtguru(artguruApiKey, imgBuf, parsedImage.mimeType, ext);

    let endpoint:
      | "/api/v1/enhance/generate"
      | "/api/v1/unblur/generate"
      | "/api/v1/upscale/generate"
      | "/api/v1/background/remove/generate" = "/api/v1/enhance/generate";
    let stepTag = "enhance:portrait";
    let stepLabel = "تحسين البورتريه HD";
    let nextRemoveBg = resolvedStage === "full" ? Boolean(whiteBackground) : false;

    if (shouldRunQualityStage) {
      if (resolvedMode === "unblur") {
        endpoint = "/api/v1/unblur/generate";
        stepTag = "unblur:portrait";
        stepLabel = "إزالة الضبابية (Unblur)";
      } else if (resolvedMode === "upscale") {
        endpoint = "/api/v1/upscale/generate";
        stepTag = "upscale:4k:portrait";
        stepLabel = "تكبير الدقة 4K (Upscale)";
      }
    } else {
      endpoint = "/api/v1/background/remove/generate";
      stepTag = "remove-bg";
      stepLabel = "عزل الخلفية البيضاء";
      nextRemoveBg = false;
    }

    const submitted = await submitArtguruTaskOnce(artguruApiKey, endpoint, uploadedUrl, stepLabel);

    res.setHeader("Cache-Control", "no-store");
    if (submitted.directUrl) {
      if (nextRemoveBg) {
        const bgSub = await submitArtguruTaskOnce(
          artguruApiKey,
          "/api/v1/background/remove/generate",
          submitted.directUrl,
          "عزل الخلفية البيضاء"
        );
        if (bgSub.directUrl) {
          const dataUrl = await downloadSafeArtguruImageAsDataUrl(bgSub.directUrl);
          return res.json({
            status: "success",
            provider: "artguru",
            model: `artguru (${stepTag} + remove-bg)`,
            image: dataUrl,
          });
        }
        return res.json({
          status: "pending",
          taskId: bgSub.taskId,
          businessType: bgSub.businessType,
          stepLabel: "عزل الخلفية البيضاء",
          executedSteps: [stepTag, "remove-bg"],
          nextRemoveBg: false,
          rank: bgSub.rank,
          waitTime: bgSub.waitTime,
        });
      }
      const dataUrl = await downloadSafeArtguruImageAsDataUrl(submitted.directUrl);
      return res.json({
        status: "success",
        provider: "artguru",
        model: `artguru (${stepTag})`,
        image: dataUrl,
      });
    }

    return res.json({
      status: "pending",
      taskId: submitted.taskId,
      businessType: submitted.businessType,
      stepLabel,
      executedSteps: [stepTag],
      nextRemoveBg,
      rank: submitted.rank,
      waitTime: submitted.waitTime,
    });
  } catch (err: any) {
    const msg =
      err?.name === "AbortError"
        ? "انتهت مهلة الاتصال بخدمة Artguru API، يرجى إعادة المحاولة."
        : err?.message || "تعذر بدء معالجة الصورة عبر Artguru حالياً.";
    return res.status(502).json({ error: msg });
  }
});

// Fast Non-Blocking Artguru Poll Endpoint (~0.5-1.5s per call, chains background removal cleanly)
app.post("/api/photo/artguru/poll", async (req, res) => {
  const { taskId, businessType, nextRemoveBg = false, executedSteps = [] } = req.body || {};

  const artguruApiKey = (process.env.ARTGURU_API_KEY || "").trim();
  if (!artguruApiKey) {
    return res.status(503).json({
      error: "مفتاح Artguru API غير مضاف في إعدادات الخادم.",
      missingKey: true,
    });
  }

  const cleanTaskId = typeof taskId === "string" ? taskId.trim() : "";
  const cleanBiz = typeof businessType === "string" ? businessType.trim().toUpperCase() : "";

  if (!cleanTaskId || !ARTGURU_SAFE_TASK_ID_RE.test(cleanTaskId) || !ARTGURU_ALLOWED_BUSINESS_TYPES.has(cleanBiz)) {
    return res.status(400).json({ error: "بيانات تتبع مهمة Artguru غير صالحة." });
  }

  const safeSteps: string[] = Array.isArray(executedSteps)
    ? executedSteps.filter((s: any) => typeof s === "string" && ARTGURU_ALLOWED_STEP_TAGS.has(s)).slice(0, 4)
    : [];

  try {
    const pollUrl = `${ARTGURU_BASE}/api/v1/tasks/${encodeURIComponent(cleanBiz)}/${encodeURIComponent(cleanTaskId)}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    let pollResp: Response;
    let pollJson: any = {};
    try {
      pollResp = await fetch(pollUrl, {
        method: "GET",
        headers: { "x-api-key": artguruApiKey },
        signal: controller.signal,
      });
      pollJson = await pollResp.json().catch(() => ({}));
    } finally {
      clearTimeout(timeoutId);
    }

    res.setHeader("Cache-Control", "no-store");

    if (!pollResp.ok) {
      if (pollResp.status === 429 || pollResp.status >= 500) {
        return res.json({ status: "pending" });
      }
      return res.status(502).json({ error: mapArtguruHttpError(pollResp.status, pollJson, "متابعة حالة الصورة") });
    }

    const taskData = pollJson?.data || pollJson || {};
    const taskStatus = String(taskData?.status || "").toUpperCase();

    if (taskStatus === "SUCCESS" || taskStatus === "SUCCEEDED" || taskStatus === "COMPLETED") {
      const genUrl = String(taskData?.generateUrl || taskData?.url || taskData?.resultUrl || "").trim();
      if (!genUrl) {
        return res.status(502).json({ error: "اكتملت المعالجة عبر Artguru بدون رابط للصورة الناتجة." });
      }

      // If enhancement finished and white background removal is next, chain it cleanly right here
      if (Boolean(nextRemoveBg)) {
        const bgSub = await submitArtguruTaskOnce(
          artguruApiKey,
          "/api/v1/background/remove/generate",
          genUrl,
          "عزل الخلفية البيضاء"
        );
        const combinedSteps = [...safeSteps, "remove-bg"];
        if (bgSub.directUrl) {
          const dataUrl = await downloadSafeArtguruImageAsDataUrl(bgSub.directUrl);
          return res.json({
            status: "success",
            provider: "artguru",
            model: `artguru (${combinedSteps.join(" + ")})`,
            image: dataUrl,
          });
        }
        return res.json({
          status: "next_step",
          taskId: bgSub.taskId,
          businessType: bgSub.businessType,
          stepLabel: "عزل الخلفية البيضاء",
          executedSteps: combinedSteps,
          nextRemoveBg: false,
          rank: bgSub.rank,
          waitTime: bgSub.waitTime,
        });
      }

      const dataUrl = await downloadSafeArtguruImageAsDataUrl(genUrl);
      const modelSummary = safeSteps.length > 0 ? `artguru (${safeSteps.join(" + ")})` : `artguru (${cleanBiz.toLowerCase()})`;
      console.log(`[PhotoStudio][Artguru] Async pipeline finished (${modelSummary}, ${Math.round(dataUrl.length / 1024)}KB)`);
      return res.json({
        status: "success",
        provider: "artguru",
        model: modelSummary,
        image: dataUrl,
      });
    }

    if (taskStatus === "FAIL" || taskStatus === "FAILED" || taskStatus === "ERROR" || taskStatus === "OTHER") {
      const reason = String(taskData?.errorMessage || taskData?.message || pollJson?.message || "").trim();
      return res.status(502).json({
        error: `تعذر إتمام معالجة الصورة عبر Artguru (${taskStatus}${reason ? `: ${reason.slice(0, 100)}` : ""}).`,
      });
    }

    return res.json({ status: "pending" });
  } catch (err: any) {
    const msg =
      err?.name === "AbortError"
        ? "انتهت مهلة التحقق من حالة Artguru، سيتم إعادة المحاولة..."
        : err?.message || "تعذر متابعة حالة الصورة عبر Artguru حالياً.";
    return res.status(502).json({ error: msg });
  }
});

// 1B. AI Smart Voice Dictation (Arabic Egyptian Speech -> Single or Multi-Customer Structured Fields)
app.post("/api/voice/parse-customer", async (req, res) => {
  const { audio, mimeType: rawMimeType, applicantCapacities, allowMultiple } = req.body || {};
  const isMultiCustomer = Boolean(allowMultiple);

  if (!audio || typeof audio !== "string") {
    return res.status(400).json({ error: "لم يتم استلام التسجيل الصوتي للمعالجة." });
  }

  let mimeType = typeof rawMimeType === "string" && rawMimeType.trim()
    ? rawMimeType.split(";")[0].trim().toLowerCase()
    : "audio/webm";
  let base64Data = audio.trim();

  if (base64Data.startsWith("data:")) {
    const parts = base64Data.split(";base64,");
    if (parts.length === 2) {
      mimeType = parts[0].replace("data:", "").split(";")[0].trim().toLowerCase() || mimeType;
      base64Data = parts[1].trim();
    }
  }

  const allowedAudioMimes = new Set([
    "audio/webm",
    "audio/mp4",
    "audio/m4a",
    "audio/ogg",
    "audio/wav",
    "audio/wave",
    "audio/x-wav",
    "audio/mpeg",
    "audio/mp3",
    "audio/aac",
    "audio/flac",
  ]);
  if (!allowedAudioMimes.has(mimeType)) {
    mimeType = "audio/webm";
  }

  if (base64Data.length < 200) {
    return res.status(400).json({ error: "التسجيل الصوتي قصير جداً، يرجى التحدث بوضوح ثم الضغط على إيقاف." });
  }
  const maxBase64Bytes = isMultiCustomer ? 24 * 1024 * 1024 : 16 * 1024 * 1024;
  if (base64Data.length > maxBase64Bytes) {
    return res.status(413).json({
      error: isMultiCustomer
        ? "حجم التسجيل الصوتي كبير جداً، يرجى تقسيم الإملاء على تسجيلين (كل تسجيل أقل من دقيقتين)."
        : "حجم التسجيل الصوتي كبير جداً، يرجى اختصار الإملاء لأقل من 45 ثانية.",
    });
  }

  if (!ai) {
    return res.status(503).json({
      error: "ميزة الإملاء الصوتي الذكي تتطلب ضبط GEMINI_API_KEY في إعدادات الخادم (Settings > Secrets أو Render Environment Variables)."
    });
  }

  const callWithTransientRetry = async <T>(fn: () => Promise<T>, label: string): Promise<T> => {
    let lastErr: any = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        const msg = err?.message || JSON.stringify(err);
        const isTransient = msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("429") || msg.includes("high demand");
        if (isTransient && attempt === 0) {
          console.warn(`[Voice ${label}] Transient error, retrying in 600ms...`);
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  };

  try {
    const audioPart = {
      inlineData: {
        mimeType,
        data: base64Data,
      },
    };

    const capacitiesList = Array.isArray(applicantCapacities) && applicantCapacities.length > 0
      ? applicantCapacities.map((c: any) => String(c || "").trim()).filter(Boolean)
      : ["بنفسه", "الأب", "الأم", "الزوج", "الزوجة", "الأخ", "الأخت", "الابن", "الابنة", "الوكيل"];

    const extractionRules = `قواعد الاستخراج الصارمة:
1. arabicName: الاسم الكامل باللغة العربية فقط (بدون كلمات توضيحية مثل: الاسم، العميل، المواطن، أستاذ، السيد، اسمه). إذا لم يُذكر اسم أرجع سلسلة فارغة "".
2. nationalId: الرقم القومي المصري المكون من 14 رقماً بأرقام إنجليزية (0-9) بدون مسافات (يبدأ عادةً بـ 2 أو 3). حوّل الأرقام المنطوقة بالعربية المصرية مثل (اتنين تسعة خمسة صفر واحد...) إلى أرقام إنجليزية بدقة. لا تخلط بينه وبين رقم الهاتف. إذا لم يُذكر أرجع "".
3. phone: رقم الهاتف بأرقام إنجليزية (0-9) بدون مسافات (مثل رقم مصري من 11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015، وحوّل "زيرو عشرة" إلى 010 و"زيرو حداشر" إلى 011 و"زيرو اتناشر" إلى 012 و"زيرو خمستاشر" إلى 015). إذا لم يُذكر أرجع "".
4. profession: المهنة أو الوظيفة باللغة العربية (بحد أقصى 32 حرفاً، بدون كلمة "المهنة" أو "شغال" أو "وظيفته"، مثل: مهندس مدني، محاسب، ربة منزل، طالب، حاصل على بكالوريوس تجارة، طبيب، سائق، بدون عمل). إذا لم تُذكر أرجع "".
5. applicantCapacity: صفة مقدم الطلب إذا ذُكرت صراحةً، واختر أقرب قيمة مطابقة من هذه القائمة فقط: [${capacitiesList.join("، ")}]. إذا لم تُذكر أرجع "".
6. لا تخترع أو تخمّن أي حقل لم يُذكر في التسجيل الصوتي.`;

    const baseExtractionSchemaProps = {
      arabicName: {
        type: Type.STRING,
        description: "Full customer Arabic name without label words, or empty string if not spoken.",
      },
      nationalId: {
        type: Type.STRING,
        description: "14-digit Egyptian National ID in Western digits (0-9), or empty string if not spoken.",
      },
      phone: {
        type: Type.STRING,
        description: "Phone number in Western digits (0-9), or empty string if not spoken.",
      },
      profession: {
        type: Type.STRING,
        description: "Customer Arabic profession (max 32 chars), or empty string if not spoken.",
      },
      applicantCapacity: {
        type: Type.STRING,
        description: "Applicant capacity matching the provided Arabic options, or empty string if not spoken.",
      },
    };

    const candidateFlashModels = ["gemini-4-hydrogen", "gemini-3.1-flash-lite"];

    let transcript = "";
    let parsed: any = null;
    let transcribeSucceeded = false;

    // Stage 1: Try dedicated Egyptian Arabic audio transcription via gemini-3.5-transcribe (v1beta)
    try {
      const transcribeResp = await callWithTransientRetry(
        () =>
          ai!.models.generateContent({
            model: "gemini-3.5-transcribe",
            contents: {
              parts: [
                audioPart,
                {
                  text: "Transcribe this Egyptian Arabic audio accurately in Arabic script. Preserve all spoken Arabic person names, Egyptian national ID digits, phone numbers, professions, and applicant relationship terms accurately.",
                },
              ],
            },
          }),
        "Transcribe"
      );

      transcript = (transcribeResp.text || "").trim();
      transcribeSucceeded = true;
    } catch (transcribeErr: any) {
      const tMsg = String(transcribeErr?.message || "");
      console.warn(
        "[Voice Transcribe] gemini-3.5-transcribe unavailable, falling back to direct multimodal audio extraction:",
        tMsg
      );
    }

    if (transcribeSucceeded) {
      if (!transcript) {
        return res.status(422).json({
          error: "لم يتم التقاط كلام واضح في التسجيل الصوتي، يرجى التحدث بالقرب من الميكروفون وإعادة المحاولة.",
        });
      }

      // Stage 2: Structured Customer Field Extraction from transcript
      const multiRules = isMultiCustomer
        ? `\n7. هام جداً لتعدد الأفراد: قد يتضمن النص بيانات عميل واحد أو عدة أفراد من أسرة أو مجموعة (مثل 2 أو 4 أو 6 أفراد أو أكثر). استخرج كل شخص مذكور كعنصر مستقل داخل المصفوفة "customers" بنفس الترتيب الذي ذُكر به، ولا تدمج شخصين في عنصر واحد، ولا تحذف أي شخص حتى لو لم تُذكر كل بياناته. إذا ذُكر رقم هاتف مشترك للأسرة كلها فضعه في حقل phone لكل فرد.`
        : "";

      const extractionPrompt = `النص المفرغ من إملاء موظف مكتب جوازات مصري:
"""
${transcript}
"""

${isMultiCustomer ? 'استخرج بيانات جميع الأفراد المذكورين فعلياً في النص داخل المصفوفة "customers" بصيغة JSON حسب المخطط المحدد.' : "استخرج فقط البيانات المذكورة فعلياً في النص وأرجعها بصيغة JSON حسب المخطط المحدد."}
${extractionRules}${multiRules}`;

      const customerItemSchema = {
        type: Type.OBJECT,
        properties: baseExtractionSchemaProps,
        required: ["arabicName", "nationalId", "phone", "profession", "applicantCapacity"],
      };

      const stage2Schema = isMultiCustomer
        ? {
            type: Type.OBJECT,
            properties: {
              customers: {
                type: Type.ARRAY,
                description: "List of all explicitly spoken customers/family members in order.",
                items: customerItemSchema,
              },
            },
            required: ["customers"],
          }
        : customerItemSchema;

      let extractLastErr: any = null;
      for (const modelName of candidateFlashModels) {
        try {
          const extractConfig: any = {
            systemInstruction: isMultiCustomer
              ? "You are an accurate Arabic data extraction assistant for an Egyptian passports office. Extract EVERY explicitly spoken customer or family member into the 'customers' array in strict JSON without merging people or hallucinating missing fields."
              : "You are an accurate Arabic data extraction assistant for an Egyptian passports and government services office. Extract only explicitly spoken customer fields into strict JSON without hallucinating missing fields.",
            responseMimeType: "application/json",
            responseSchema: stage2Schema,
          };
          if (modelName === "gemini-4-hydrogen") {
            extractConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const extractResp = await callWithTransientRetry(
            () =>
              ai!.models.generateContent({
                model: modelName,
                contents: extractionPrompt,
                config: extractConfig,
              }),
            `Extract:${modelName}`
          );

          const rawJson = (extractResp.text || "{}").replace(/```(?:json)?\n?/gi, "").replace(/```/g, "").trim();
          parsed = JSON.parse(rawJson);
          break;
        } catch (err: any) {
          extractLastErr = err;
          console.warn(`[Voice Extract Fallback] ${modelName} failed:`, err?.message || err);
        }
      }

      if (!parsed) {
        throw extractLastErr || new Error("تعذر استخراج بيانات العميل من النص المفرغ.");
      }
    } else {
      // Fallback Direct Multimodal Audio -> Transcript + Structured JSON in one request
      const multiRules = isMultiCustomer
        ? `\n7. هام جداً لتعدد الأفراد: قد يتضمن التسجيل الصوتي بيانات عميل واحد أو عدة أفراد من أسرة أو مجموعة (مثل 2 أو 4 أو 6 أفراد أو أكثر). استخرج كل شخص مذكور كعنصر مستقل داخل المصفوفة "customers" بنفس الترتيب الذي ذُكر به، ولا تدمج شخصين في عنصر واحد، ولا تحذف أي شخص حتى لو لم تُذكر كل بياناته. إذا ذُكر رقم هاتف مشترك للأسرة كلها فضعه في حقل phone لكل فرد.`
        : "";

      const directAudioPrompt = isMultiCustomer
        ? `استمع إلى التسجيل الصوتي باللهجة العربية المصرية لموظف مكتب جوازات يملي بيانات عميل واحد أو عدة أفراد من أسرة أو مجموعة.
أولاً: فرّغ الكلام المسموع بدقة في الحقل transcript باللغة العربية.
ثانياً: استخرج بيانات جميع الأفراد المذكورين فعلياً في التسجيل داخل المصفوفة "customers" بصيغة JSON حسب المخطط المحدد.
${extractionRules}${multiRules}`
        : `استمع إلى التسجيل الصوتي باللهجة العربية المصرية لموظف مكتب جوازات يملي بيانات عميل في جملة واحدة.
أولاً: فرّغ الكلام المسموع بدقة في الحقل transcript باللغة العربية.
ثانياً: استخرج فقط البيانات المذكورة فعلياً في التسجيل وأرجعها بصيغة JSON حسب المخطط المحدد.
${extractionRules}`;

      const customerItemSchema = {
        type: Type.OBJECT,
        properties: baseExtractionSchemaProps,
        required: ["arabicName", "nationalId", "phone", "profession", "applicantCapacity"],
      };

      const directSchema = isMultiCustomer
        ? {
            type: Type.OBJECT,
            properties: {
              transcript: {
                type: Type.STRING,
                description: "Exact Arabic transcription of the spoken audio.",
              },
              customers: {
                type: Type.ARRAY,
                description: "List of all explicitly spoken customers/family members in order.",
                items: customerItemSchema,
              },
            },
            required: ["transcript", "customers"],
          }
        : {
            type: Type.OBJECT,
            properties: {
              transcript: {
                type: Type.STRING,
                description: "Exact Arabic transcription of the spoken audio.",
              },
              ...baseExtractionSchemaProps,
            },
            required: ["transcript", "arabicName", "nationalId", "phone", "profession", "applicantCapacity"],
          };

      let directLastErr: any = null;
      for (const modelName of candidateFlashModels) {
        try {
          const directConfig: any = {
            systemInstruction: isMultiCustomer
              ? "You are an accurate Egyptian Arabic speech-to-data assistant for an Egyptian passports office. Transcribe the audio accurately in Arabic script into 'transcript', and extract EVERY explicitly spoken customer or family member into the 'customers' array in strict JSON without merging people or hallucinating."
              : "You are an accurate Egyptian Arabic speech-to-data assistant for an Egyptian passports office. Transcribe the audio accurately in Arabic script into 'transcript', and extract only explicitly spoken customer fields into strict JSON without hallucinating.",
            responseMimeType: "application/json",
            responseSchema: directSchema,
          };
          if (modelName === "gemini-4-hydrogen") {
            directConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }

          const directResp = await callWithTransientRetry(
            () =>
              ai!.models.generateContent({
                model: modelName,
                contents: {
                  parts: [audioPart, { text: directAudioPrompt }],
                },
                config: directConfig,
              }),
            `DirectAudio:${modelName}`
          );

          const rawJson = (directResp.text || "{}").replace(/```(?:json)?\n?/gi, "").replace(/```/g, "").trim();
          parsed = JSON.parse(rawJson);
          transcript = String(parsed.transcript || "").trim();
          break;
        } catch (err: any) {
          directLastErr = err;
          console.warn(`[Voice DirectAudio Fallback] ${modelName} failed:`, err?.message || err);
        }
      }

      if (!parsed) {
        throw directLastErr || new Error("تعذر معالجة التسجيل الصوتي عبر نماذج الذكاء الاصطناعي المتاحة.");
      }

      const hasAnyDirectCustomer = isMultiCustomer
        ? Array.isArray(parsed.customers) && parsed.customers.length > 0
        : Boolean(parsed.arabicName || parsed.nationalId || parsed.phone || parsed.profession);

      if (!transcript && !hasAnyDirectCustomer) {
        return res.status(422).json({
          error: "لم يتم التقاط كلام واضح في التسجيل الصوتي، يرجى التحدث بالقرب من الميكروفون وإعادة المحاولة.",
        });
      }
    }

    const toWesternDigits = (val: string) =>
      String(val || "")
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

    const normalizeCustomerRecord = (rawItem: any) => {
      const arabicName = String(rawItem?.arabicName || "").replace(/[a-zA-Z0-9]/g, "").replace(/\s+/g, " ").trim();
      const nationalId = toWesternDigits(rawItem?.nationalId || "").replace(/\D/g, "").slice(0, 14);
      const phone = toWesternDigits(rawItem?.phone || "").replace(/\D/g, "");
      const profession = String(rawItem?.profession || "").replace(/[a-zA-Z]/g, "").replace(/\s+/g, " ").trim().slice(0, 32);
      const rawCapacity = String(rawItem?.applicantCapacity || "").trim();
      const matchedCapacity = rawCapacity
        ? capacitiesList.find((opt) => opt === rawCapacity || opt.includes(rawCapacity) || rawCapacity.includes(opt)) || ""
        : "";

      let birthDate = "";
      if (nationalId.length >= 7) {
        const nidInfo = parseEgyptianNationalId(nationalId.padEnd(14, "0"));
        if (nidInfo?.birthDate) {
          birthDate = nidInfo.birthDate.replace(/-/g, "/");
        }
      }

      return {
        arabicName,
        nationalId,
        birthDate,
        phone,
        profession,
        applicantCapacity: matchedCapacity,
      };
    };

    const rawList = isMultiCustomer
      ? (Array.isArray(parsed.customers) ? parsed.customers : [parsed])
      : [parsed];

    const normalizedCustomers = rawList
      .map(normalizeCustomerRecord)
      .filter((c: any) => Boolean(c.arabicName || c.nationalId || c.phone || c.profession || c.applicantCapacity));

    const primaryExtracted = normalizedCustomers[0] || {
      arabicName: "",
      nationalId: "",
      birthDate: "",
      phone: "",
      profession: "",
      applicantCapacity: "",
    };

    return res.json({
      status: "success",
      transcript,
      extracted: primaryExtracted,
      customers: normalizedCustomers,
    });
  } catch (err: any) {
    console.error("AI Voice Dictation Error:", err);
    const msg = String(err?.message || "");
    if (msg.includes("API_KEY_INVALID") || msg.includes("PERMISSION_DENIED") || msg.includes("403")) {
      return res.status(403).json({
        error: "مفتاح GEMINI_API_KEY غير صالح أو غير مفعل على الخادم. يرجى مراجعة إعدادات الأسرار (Settings > Secrets).",
      });
    }
    if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
      return res.status(429).json({
        error: "تم تجاوز حد الطلبات المؤقت لخدمة الذكاء الاصطناعي، يرجى المحاولة بعد قليل.",
      });
    }
    return res.status(500).json({
      error: "تعذر تفريغ الصوت واستخراج البيانات: " + (msg || "خطأ غير متوقع"),
    });
  }
});

// 2. GET all potential customers
app.get("/api/db/potential-customers", (req, res) => {
  const db = readDB();
  db.potentialCustomers = db.potentialCustomers || [];

  const invNids = new Set(
    (db.invoices || []).flatMap((inv: any) => 
      (inv.customers || []).map((c: any) => (c.nationalId || "").toString().trim()).filter((nid: string) => nid.length >= 10)
    )
  );
  const invNames = new Set(
    (db.invoices || []).flatMap((inv: any) => 
      (inv.customers || []).map((c: any) => (c.arabicName || "").toString().trim()).filter((name: string) => name.length >= 3)
    )
  );

  const prevLen = db.potentialCustomers.length;
  db.potentialCustomers = db.potentialCustomers.filter((p: any) => {
    if (p.status === "تم_التحويل_لفاتورة") return false;
    const pNid = (p.nationalId || "").toString().trim();
    const pName = (p.arabicName || "").toString().trim();
    if (pNid && invNids.has(pNid)) return false;
    if (pName && invNames.has(pName)) return false;
    return true;
  });

  if (db.potentialCustomers.length !== prevLen) {
    writeDB(db);
    pushPotentialCustomersDirectlyToSheet(db).catch(err =>
      console.warn("Background potential customers cleanup sheet push notice:", err.message)
    );
  }

  res.json({
    status: "success",
    potentialCustomers: db.potentialCustomers || []
  });
});

// 3. POST save potential customer(s)
app.post("/api/db/potential-customers", async (req, res) => {
  const { customer, customers, syncWithSheets } = req.body;
  const db = readDB();
  db.potentialCustomers = db.potentialCustomers || [];

  const itemsToAdd: any[] = [];
  if (customer && typeof customer === "object") {
    itemsToAdd.push(customer);
  }
  if (Array.isArray(customers)) {
    itemsToAdd.push(...customers);
  }

  const added: any[] = [];
  for (const item of itemsToAdd) {
    const newId = item.id || `prospect-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newItem = {
      ...item,
      id: newId,
      createdAt: item.createdAt || new Date().toISOString().split("T")[0],
      status: item.status || "جديد"
    };
    added.push(newItem);
  }

  // Insert batch at the top while preserving exact entered order (1..N)
  if (added.length > 0) {
    db.potentialCustomers.unshift(...added);
  }

  writeDB(db);

  if (syncWithSheets) {
    pushPotentialCustomersDirectlyToSheet(db).catch(err =>
      console.warn("Background potential customers sheet push notice:", err.message)
    );
  }

  res.json({
    status: "success",
    potentialCustomers: db.potentialCustomers,
    added,
    message: `تم حفظ ${added.length} من العملاء المحتملين بنجاح!`
  });
});

// 4. PUT update potential customer
app.put("/api/db/potential-customers/:id", async (req, res) => {
  const { id } = req.params;
  const updateData = req.body;
  const db = readDB();
  db.potentialCustomers = db.potentialCustomers || [];

  const idx = db.potentialCustomers.findIndex((c: any) => c.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: "العميل المحتمل غير موجود" });
  }

  db.potentialCustomers[idx] = {
    ...db.potentialCustomers[idx],
    ...updateData,
    id
  };

  writeDB(db);

  pushPotentialCustomersDirectlyToSheet(db).catch(err =>
    console.warn("Background potential customers sheet push notice:", err.message)
  );

  res.json({
    status: "success",
    potentialCustomer: db.potentialCustomers[idx],
    potentialCustomers: db.potentialCustomers,
    message: "تم تحديث بيانات العميل المحتمل بنجاح"
  });
});

// 5. DELETE potential customer
app.delete("/api/db/potential-customers/:id", async (req, res) => {
  const { id } = req.params;
  const db = readDB();
  db.potentialCustomers = db.potentialCustomers || [];

  db.potentialCustomers = db.potentialCustomers.filter((c: any) => c.id !== id);
  writeDB(db);

  pushPotentialCustomersDirectlyToSheet(db).catch(err =>
    console.warn("Background potential customers sheet push notice:", err.message)
  );

  res.json({
    status: "success",
    potentialCustomers: db.potentialCustomers,
    message: "تم حذف العميل المحتمل بنجاح"
  });
});

// 6. Direct Webhook Sync Potential Customers to Google Sheet
app.post("/api/sheets/webhook/sync-potential-customers", async (req, res) => {
  const { webhookUrl, potentialCustomers } = req.body;
  const db = readDB();
  const targetUrl = webhookUrl || db.settings?.googleSheetWebhookUrl;

  if (!targetUrl || !targetUrl.startsWith("http")) {
    return res.status(400).json({ error: "الرجاء إدخال رابط سكربت Webhook صالح أولاً في قسم إعدادات جوجل شيت." });
  }

  try {
    if (Array.isArray(potentialCustomers)) {
      db.potentialCustomers = potentialCustomers;
      writeDB(db);
    }
    const synced = await pushPotentialCustomersDirectlyToSheet(db);
    res.json({
      status: "success",
      synced,
      message: `تم حفظ ومزامنة ورقة (العملاء المحتملين) بجوجل شيت بنجاح! 📑✅`
    });
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال العملاء المحتملين إلى السكربت: " + err.message });
  }
});

// 7. Import Potential Customers directly from a dedicated Google Sheet (CSV export / Published CSV / Apps Script JSON)
function normalizeArabicTextServer(text: string): string {
  return String(text || "")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeDigitsServer(text: string): string {
  return String(text || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function normalizeEgyptianPhoneFromSheet(raw: string): string {
  const clean = normalizeDigitsServer(raw).replace(/^'+/, "").replace(/\D/g, "");
  if (!clean) return "";
  if (clean.length === 10 && clean.startsWith("1")) {
    return "0" + clean;
  }
  if (clean.length === 12 && clean.startsWith("201")) {
    return "0" + clean.slice(2);
  }
  if (clean.length === 14 && clean.startsWith("00201")) {
    return "0" + clean.slice(4);
  }
  if (clean.length === 11 && clean.startsWith("01")) {
    return clean;
  }
  return clean.slice(0, 15);
}

function normalizeDateFromSheet(raw: string): string {
  const s = normalizeDigitsServer(raw).replace(/^'+/, "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  }
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return "";
}

function translateArabicNameUsingDictServer(arabicName: string, dictionary: any[]): string {
  const words = String(arabicName || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || !Array.isArray(dictionary) || dictionary.length === 0) return "";
  const map = new Map<string, string>();
  for (const item of dictionary) {
    if (item?.arabic && item?.english) {
      const key = normalizeArabicTextServer(item.arabic);
      if (key && !map.has(key)) {
        map.set(key, String(item.english).trim().toUpperCase());
      }
    }
  }
  const translated: string[] = [];
  for (const w of words) {
    const found = map.get(normalizeArabicTextServer(w));
    if (found) translated.push(found);
  }
  return translated.length === words.length ? translated.join(" ") : "";
}

function parseCsvRowsRfc4180(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field.trim());
        field = "";
      } else if (ch === "\r") {
        if (text[i + 1] === "\n") i++;
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

function resolveGoogleSheetFetchSpec(rawInput: string, sheetName?: string): {
  mode: "csv" | "apps_script";
  fetchUrl: string;
  normalizedSettingUrl: string;
} | { error: string } {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) {
    return { error: "يرجى إدخال رابط ملف جوجل شيت أولاً." };
  }

  // Case 1: Bare Spreadsheet ID
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) {
    const fetchUrl = sheetName
      ? `https://docs.google.com/spreadsheets/d/${trimmed}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`
      : `https://docs.google.com/spreadsheets/d/${trimmed}/export?format=csv`;
    return {
      mode: "csv",
      fetchUrl,
      normalizedSettingUrl: `https://docs.google.com/spreadsheets/d/${trimmed}/edit`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { error: "الرابط المدخل غير صالح. يرجى نسخ رابط ملف جوجل شيت بالكامل من شريط العنوان." };
  }

  if (parsed.protocol !== "https:") {
    return { error: "يُسمح فقط بروابط HTTPS الرسمية من Google Sheets أو Google Apps Script." };
  }

  const host = parsed.hostname.toLowerCase();

  // Case 2: Apps Script Web App (/macros/s/.../exec)
  if (host === "script.google.com" && /^\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/i.test(parsed.pathname)) {
    return {
      mode: "apps_script",
      fetchUrl: parsed.toString(),
      normalizedSettingUrl: parsed.toString(),
    };
  }

  // Case 3: Official Google Sheets URL
  if (host === "docs.google.com") {
    // Published to web link: /spreadsheets/d/e/{PUB_ID}/...
    const pubMatch = parsed.pathname.match(/^\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]+)/);
    if (pubMatch) {
      const pubId = pubMatch[1];
      const gid = parsed.searchParams.get("gid") || (parsed.hash.match(/gid=(\d+)/)?.[1] ?? "");
      const fetchUrl = gid
        ? `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?gid=${encodeURIComponent(gid)}&single=true&output=csv`
        : `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=csv`;
      return {
        mode: "csv",
        fetchUrl,
        normalizedSettingUrl: trimmed,
      };
    }

    // Standard Spreadsheet link: /spreadsheets/d/{SPREADSHEET_ID}/...
    const idMatch = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (idMatch) {
      const spreadsheetId = idMatch[1];
      const gid = parsed.searchParams.get("gid") || (parsed.hash.match(/gid=(\d+)/)?.[1] ?? "");
      let fetchUrl: string;
      if (sheetName) {
        fetchUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;
      } else if (gid) {
        fetchUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${encodeURIComponent(gid)}`;
      } else {
        fetchUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv`;
      }
      return {
        mode: "csv",
        fetchUrl,
        normalizedSettingUrl: trimmed,
      };
    }
  }

  return {
    error: "الرابط ليس رابط جوجل شيت صالحاً. يرجى استخدام رابط يبدأ بـ https://docs.google.com/spreadsheets/d/...",
  };
}

type SheetColumnField =
  | "arabicName"
  | "englishName"
  | "nationalId"
  | "profession"
  | "phone"
  | "birthDate"
  | "applicantCapacity"
  | "notes"
  | "familyGroupLabel";

function matchHeaderToField(rawHeader: string): SheetColumnField | null {
  const h = normalizeArabicTextServer(rawHeader).replace(/[:\-_()[\]]/g, " ").replace(/\s+/g, " ").trim();
  if (!h) return null;

  // English name must be checked before generic "name" / "الاسم"
  if (
    h.includes("انجليز") ||
    h.includes("انكليز") ||
    h.includes("english") ||
    h === "en" ||
    h === "name en" ||
    h === "en name"
  ) {
    return "englishName";
  }

  // National ID
  if (
    h.includes("رقم قومي") ||
    h.includes("الرقم القومي") ||
    h.includes("قومي") ||
    h.includes("بطاقه") ||
    h.includes("هويه") ||
    h.includes("national") ||
    h === "nid" ||
    h === "id number" ||
    h === "ssn"
  ) {
    return "nationalId";
  }

  // Phone
  if (
    h.includes("هاتف") ||
    h.includes("موبايل") ||
    h.includes("تليفون") ||
    h.includes("تلفون") ||
    h.includes("جوال") ||
    h.includes("واتس") ||
    h.includes("رقم التواصل") ||
    h.includes("تواصل") ||
    h.includes("phone") ||
    h.includes("mobile") ||
    h.includes("whatsapp") ||
    h === "tel" ||
    h === "contact"
  ) {
    return "phone";
  }

  // Profession
  if (
    h.includes("مهنه") ||
    h.includes("وظيفه") ||
    h.includes("عمل") ||
    h.includes("مؤهل") ||
    h.includes("profession") ||
    h.includes("occupation") ||
    h.includes("job") ||
    h === "work"
  ) {
    return "profession";
  }

  // Birth date
  if (
    h.includes("ميلاد") ||
    h.includes("birth") ||
    h === "dob"
  ) {
    return "birthDate";
  }

  // Applicant capacity
  if (
    h.includes("صفه") ||
    h.includes("مقدم الطلب") ||
    h.includes("capacity")
  ) {
    return "applicantCapacity";
  }

  // Family group
  if (
    h.includes("اسره") ||
    h.includes("عائله") ||
    h.includes("مجموعه") ||
    h.includes("family") ||
    h === "group"
  ) {
    return "familyGroupLabel";
  }

  // Notes
  if (
    h.includes("ملاحظ") ||
    h.includes("ملحوظ") ||
    h.includes("note") ||
    h.includes("comment") ||
    h.includes("remark")
  ) {
    return "notes";
  }

  // Arabic Name
  if (
    h.includes("الاسم") ||
    h.includes("اسم العميل") ||
    h.includes("اسم المواطن") ||
    h.includes("اسم صاحب") ||
    h === "اسم" ||
    h === "العميل" ||
    h === "المواطن" ||
    h.includes("full name") ||
    h.includes("customer name") ||
    h.includes("arabic name") ||
    h === "name" ||
    h === "client"
  ) {
    return "arabicName";
  }

  return null;
}

function extractCustomerFromRowHeuristic(cells: string[]): Partial<Record<SheetColumnField, string>> {
  const out: Partial<Record<SheetColumnField, string>> = {};
  const textCandidates: string[] = [];

  for (const rawCell of cells) {
    const cell = String(rawCell || "").replace(/^'+/, "").trim();
    if (!cell) continue;
    // Skip pure small row index numbers like "1", "2", "15"
    if (/^\d{1,4}$/.test(normalizeDigitsServer(cell))) continue;

    const digitsOnly = normalizeDigitsServer(cell).replace(/\D/g, "");

    // 14-digit Egyptian National ID
    if (!out.nationalId && digitsOnly.length === 14 && (digitsOnly.startsWith("2") || digitsOnly.startsWith("3"))) {
      out.nationalId = digitsOnly;
      continue;
    }

    // Egyptian Phone number (with or without leading 0 or +20)
    if (
      !out.phone &&
      ((digitsOnly.length === 11 && digitsOnly.startsWith("01")) ||
        (digitsOnly.length === 10 && digitsOnly.startsWith("1")) ||
        (digitsOnly.length === 12 && digitsOnly.startsWith("201")))
    ) {
      out.phone = normalizeEgyptianPhoneFromSheet(cell);
      continue;
    }

    // Date string
    const parsedDate = normalizeDateFromSheet(cell);
    if (!out.birthDate && parsedDate) {
      out.birthDate = parsedDate;
      continue;
    }

    // Pure Latin name
    if (!out.englishName && /^[A-Za-z][A-Za-z\s.'-]{2,}$/.test(cell)) {
      out.englishName = cell.toUpperCase();
      continue;
    }

    textCandidates.push(cell);
  }

  if (textCandidates.length >= 1) out.arabicName = textCandidates[0];
  if (textCandidates.length >= 2) out.profession = textCandidates[1];
  if (textCandidates.length >= 3) out.notes = textCandidates.slice(2).join(" - ");

  return out;
}

app.post("/api/potential-customers/import-google-sheet", async (req, res) => {
  const { sheetUrl, sheetName, saveUrlToSettings = true } = req.body || {};
  const db = readDB();
  db.settings = db.settings || {};
  db.potentialCustomers = db.potentialCustomers || [];
  db.invoices = db.invoices || [];
  db.dictionary = db.dictionary || [];

  const targetUrl = String(sheetUrl ?? db.settings.potentialCustomersSheetUrl ?? "").trim();
  const targetSheetName =
    sheetName !== undefined
      ? String(sheetName || "").trim()
      : String(db.settings.potentialCustomersSheetName || "").trim();

  const spec = resolveGoogleSheetFetchSpec(targetUrl, targetSheetName);
  if ("error" in spec) {
    return res.status(400).json({ error: spec.error });
  }

  // Persist link right away when requested so user doesn't have to re-paste after adjusting sharing permissions
  if (saveUrlToSettings !== false) {
    db.settings.potentialCustomersSheetUrl = spec.normalizedSettingUrl;
    db.settings.potentialCustomersSheetName = targetSheetName;
    writeDB(db);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  let rawResponseText = "";
  let responseStatus = 0;
  let finalUrl = "";

  try {
    const response = await fetch(spec.fetchUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "MazayaPassportsERP/1.0",
        Accept: spec.mode === "apps_script" ? "application/json, text/plain, */*" : "text/csv, text/plain, */*",
      },
    });
    responseStatus = response.status;
    finalUrl = response.url || "";
    rawResponseText = await response.text();
  } catch (err: any) {
    clearTimeout(timeout);
    if (err?.name === "AbortError") {
      return res.status(504).json({ error: "انتهت مهلة الاتصال بجوجل شيت (20 ثانية). يرجى التأكد من اتصال الإنترنت والمحاولة مرة أخرى." });
    }
    return res.status(502).json({ error: "تعذر الاتصال بجوجل شيت: " + (err?.message || "خطأ في الشبكة") });
  } finally {
    clearTimeout(timeout);
  }

  const trimmedBody = rawResponseText.trim();
  const looksLikeHtmlLogin =
    finalUrl.includes("accounts.google.com") ||
    /^<!doctype\s+html/i.test(trimmedBody) ||
    /^<html/i.test(trimmedBody) ||
    trimmedBody.includes("ServiceLogin");

  if (looksLikeHtmlLogin || responseStatus === 401 || responseStatus === 403) {
    return res.status(403).json({
      error:
        "لا يمكن قراءة الملف لأن صلاحية المشاركة مقيدة. يرجى فتح ملف جوجل شيت ثم الضغط على (مشاركة / Share) ← اختيار (أي شخص لديه الرابط / Anyone with the link) ← بصلاحية (عارض / Viewer) ثم المحاولة مرة أخرى.",
    });
  }

  if (responseStatus < 200 || responseStatus >= 300) {
    return res.status(400).json({
      error: targetSheetName
        ? `تعذر قراءة الورقة «${targetSheetName}» من جوجل شيت (رمز ${responseStatus}). تأكد من تطابق اسم الورقة أو اترك حقل اسم الورقة فارغاً لقراءة الورقة الأولى.`
        : `تعذر تحميل بيانات جوجل شيت (رمز ${responseStatus}). تأكد من صحة الرابط وصلاحية المشاركة.`,
    });
  }

  const extractedRecords: Partial<Record<SheetColumnField, string>>[] = [];

  if (spec.mode === "apps_script") {
    try {
      const json = JSON.parse(trimmedBody);
      const list = Array.isArray(json)
        ? json
        : Array.isArray(json?.potentialCustomers)
          ? json.potentialCustomers
          : Array.isArray(json?.data)
            ? json.data
            : Array.isArray(json?.rows)
              ? json.rows
              : [];

      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        if (Array.isArray(item)) {
          extractedRecords.push(extractCustomerFromRowHeuristic(item.map((v: any) => String(v ?? ""))));
        } else {
          const rec: Partial<Record<SheetColumnField, string>> = {};
          for (const [k, v] of Object.entries(item)) {
            const val = String(v ?? "").trim();
            if (!val) continue;
            const field = matchHeaderToField(k);
            if (field && !rec[field]) rec[field] = val;
          }
          if (!rec.arabicName && (item as any).arabicName) rec.arabicName = String((item as any).arabicName).trim();
          if (!rec.englishName && (item as any).englishName) rec.englishName = String((item as any).englishName).trim();
          if (!rec.nationalId && (item as any).nationalId) rec.nationalId = String((item as any).nationalId).trim();
          if (!rec.profession && (item as any).profession) rec.profession = String((item as any).profession).trim();
          if (!rec.phone && (item as any).phone) rec.phone = String((item as any).phone).trim();
          if (!rec.birthDate && (item as any).birthDate) rec.birthDate = String((item as any).birthDate).trim();
          if (!rec.notes && (item as any).notes) rec.notes = String((item as any).notes).trim();
          extractedRecords.push(rec);
        }
      }
    } catch {
      return res.status(400).json({ error: "رابط Apps Script لم يُرجع بيانات JSON صالحة." });
    }
  } else {
    const csvRows = parseCsvRowsRfc4180(rawResponseText);
    if (csvRows.length === 0) {
      return res.status(400).json({ error: "ملف جوجل شيت فارغ ولا يحتوي على صفوف بيانات." });
    }

    // Detect header row among first 3 rows
    let headerRowIndex = -1;
    let columnMap: Partial<Record<SheetColumnField, number>> = {};

    const maxScan = Math.min(3, csvRows.length);
    for (let r = 0; r < maxScan; r++) {
      const candidateMap: Partial<Record<SheetColumnField, number>> = {};
      let matchCount = 0;
      csvRows[r].forEach((cell, colIdx) => {
        const field = matchHeaderToField(cell);
        if (field && candidateMap[field] === undefined) {
          candidateMap[field] = colIdx;
          matchCount++;
        }
      });
      if (matchCount >= 2 || (matchCount === 1 && (candidateMap.arabicName !== undefined || candidateMap.nationalId !== undefined))) {
        headerRowIndex = r;
        columnMap = candidateMap;
        break;
      }
    }

    if (headerRowIndex >= 0) {
      for (let r = headerRowIndex + 1; r < csvRows.length; r++) {
        const row = csvRows[r];
        const rec: Partial<Record<SheetColumnField, string>> = {};
        (Object.keys(columnMap) as SheetColumnField[]).forEach((field) => {
          const idx = columnMap[field];
          if (idx !== undefined && row[idx] !== undefined) {
            const val = String(row[idx]).replace(/^'+/, "").trim();
            if (val) rec[field] = val;
          }
        });
        extractedRecords.push(rec);
      }
    } else {
      for (const row of csvRows) {
        extractedRecords.push(extractCustomerFromRowHeuristic(row));
      }
    }
  }

  // Build lookup of already-invoiced 14-digit national IDs so we don't re-import completed clients
  const invoicedNids = new Set<string>();
  for (const inv of db.invoices) {
    const custs = Array.isArray(inv?.customers) ? inv.customers : [];
    for (const c of custs) {
      const nid = normalizeDigitsServer(c?.nationalId || "").replace(/\D/g, "");
      if (nid.length === 14) invoicedNids.add(nid);
    }
  }

  let totalParsed = 0;
  let addedCount = 0;
  let updatedCount = 0;
  let skippedConvertedCount = 0;
  const newlyAdded: any[] = [];
  const seenNidsInBatch = new Set<string>();
  const seenNamesInBatch = new Set<string>();

  for (let i = 0; i < extractedRecords.length; i++) {
    const rec = extractedRecords[i];
    const arabicName = String(rec.arabicName || "").replace(/\s+/g, " ").trim();
    const rawNid = normalizeDigitsServer(rec.nationalId || "").replace(/^'+/, "").replace(/\D/g, "").slice(0, 14);
    const phone = normalizeEgyptianPhoneFromSheet(rec.phone || "");
    const profession = String(rec.profession || "").replace(/\s+/g, " ").trim().slice(0, 48);
    const notes = String(rec.notes || "").trim();
    const applicantCapacity = String(rec.applicantCapacity || "").trim();
    const familyGroupLabel = String(rec.familyGroupLabel || "").trim();

    if (!arabicName && rawNid.length < 14) continue;

    // Skip duplicate header-like lines inside data
    if (arabicName && matchHeaderToField(arabicName) === "arabicName" && !rawNid && !phone) {
      continue;
    }

    totalParsed++;

    if (rawNid.length === 14 && invoicedNids.has(rawNid)) {
      skippedConvertedCount++;
      continue;
    }

    const nidInfo = rawNid.length === 14 ? parseEgyptianNationalId(rawNid) : null;
    const birthDate = normalizeDateFromSheet(rec.birthDate || "") || nidInfo?.birthDate || "";
    const documentType =
      nidInfo && nidInfo.age < 15
        ? "شهادة_ميلاد"
        : rawNid.length === 14
          ? "بطاقة_رقم_قومي"
          : "يدوي";

    const englishName =
      String(rec.englishName || "").trim().toUpperCase() ||
      (arabicName ? translateArabicNameUsingDictServer(arabicName, db.dictionary) : "");

    const normalizedNameKey = normalizeArabicTextServer(arabicName);

    // Deduplicate within the same sheet
    if (rawNid.length === 14) {
      if (seenNidsInBatch.has(rawNid)) continue;
      seenNidsInBatch.add(rawNid);
    } else if (normalizedNameKey) {
      const namePhoneKey = `${normalizedNameKey}|${phone}`;
      if (seenNamesInBatch.has(namePhoneKey)) continue;
      seenNamesInBatch.add(namePhoneKey);
    }

    // Match existing potential customer
    const existingIdx = db.potentialCustomers.findIndex((existing: any) => {
      const exNid = normalizeDigitsServer(existing?.nationalId || "").replace(/\D/g, "");
      if (rawNid.length === 14 && exNid.length === 14) {
        return exNid === rawNid;
      }
      if (!rawNid && !exNid && normalizedNameKey) {
        const exName = normalizeArabicTextServer(existing?.arabicName || "");
        const exPhone = normalizeEgyptianPhoneFromSheet(existing?.phone || "");
        if (exName === normalizedNameKey && (!phone || !exPhone || exPhone === phone)) {
          return true;
        }
      }
      return false;
    });

    if (existingIdx !== -1) {
      const cur = db.potentialCustomers[existingIdx];
      let changed = false;
      const next = { ...cur };

      if (arabicName && arabicName !== cur.arabicName) {
        next.arabicName = arabicName;
        changed = true;
      }
      if (englishName && englishName !== cur.englishName) {
        next.englishName = englishName;
        changed = true;
      }
      if (rawNid && rawNid !== cur.nationalId) {
        next.nationalId = rawNid;
        changed = true;
      }
      if (birthDate && birthDate !== cur.birthDate) {
        next.birthDate = birthDate;
        changed = true;
      }
      if (profession && profession !== cur.profession) {
        next.profession = profession;
        changed = true;
      }
      if (phone && phone !== cur.phone) {
        next.phone = phone;
        changed = true;
      }
      if (applicantCapacity && applicantCapacity !== cur.applicantCapacity) {
        next.applicantCapacity = applicantCapacity;
        changed = true;
      }
      if (notes && notes !== cur.notes) {
        next.notes = notes;
        changed = true;
      }
      if (familyGroupLabel && familyGroupLabel !== cur.familyGroupLabel) {
        next.familyGroupLabel = familyGroupLabel;
        changed = true;
      }
      if (documentType && !cur.documentType) {
        next.documentType = documentType;
        changed = true;
      }

      if (changed) {
        db.potentialCustomers[existingIdx] = next;
        updatedCount++;
      }
    } else {
      const newEntry = {
        id: `pot-sheet-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        arabicName: arabicName || rawNid,
        englishName,
        nationalId: rawNid,
        birthDate,
        profession,
        phone,
        applicantCapacity,
        documentType,
        notes,
        familyGroupLabel: familyGroupLabel || undefined,
        status: "جديد",
        source: "google_sheet",
        createdAt: new Date().toISOString(),
      };
      newlyAdded.push(newEntry);
      addedCount++;
    }
  }

  if (newlyAdded.length > 0) {
    db.potentialCustomers.unshift(...newlyAdded);
  }

  writeDB(db);

  const summaryParts: string[] = [];
  if (addedCount > 0) summaryParts.push(`تمت إضافة ${addedCount} عميل جديد`);
  if (updatedCount > 0) summaryParts.push(`تحديث ${updatedCount} عميل`);
  if (skippedConvertedCount > 0) summaryParts.push(`تخطي ${skippedConvertedCount} تم عمل فاتورة لهم مسبقاً`);
  if (summaryParts.length === 0) {
    summaryParts.push(
      totalParsed > 0
        ? `البيانات محدّثة بالفعل (${totalParsed} سجل بالشيت دون تغييرات جديدة)`
        : "لم يتم العثور على سجلات عملاء صالحة في الورقة"
    );
  }

  return res.json({
    status: "success",
    potentialCustomers: db.potentialCustomers,
    addedCount,
    updatedCount,
    totalParsed,
    skippedConvertedCount,
    settings: db.settings,
    message: `تم الجلب من جوجل شيت بنجاح — ${summaryParts.join("، ")}.`,
  });
});

// ==========================================
// Mojeeb WhatsApp Business API Proxy Route
// POST https://api.mojeeb.app/v1/whatsapp/messages
// Keeps MOJEEB_API_KEY strictly server-side in process.env
// ==========================================
const MOJEEB_MESSAGES_URL = "https://api.mojeeb.app/v1/whatsapp/messages";
const MOJEEB_TEMPLATES_URL = "https://api.mojeeb.app/v1/whatsapp/templates";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const E164_REGEX = /^\+[1-9]\d{6,14}$/;
const META_TEMPLATE_LANG_REGEX = /^[a-zA-Z]{2,3}(_[a-zA-Z0-9]{2,8})?$/;

function normalizePhoneToE164Server(rawPhone: string): string {
  const western = String(rawPhone || "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .trim();

  if (!western) return "";

  const hadPlus = western.startsWith("+");
  let digits = western.replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) {
    return `+${digits.slice(2)}`;
  }
  if (hadPlus) {
    return `+${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 11) {
    return `+2${digits}`;
  }
  if (digits.length === 10 && digits.startsWith("1")) {
    return `+20${digits}`;
  }
  if (digits.startsWith("20") && digits.length === 12) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host === "169.254.169.254" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith(".local")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function mapMojeebErrorByCode(code: string, details: any, retryAfter?: string | null): string {
  switch (code) {
    case "invalid_request_body":
      return `بيانات الطلب غير مكتملة أو تجاوزت الحد المسموح${details?.param ? ` (الحقل: ${details.param})` : ""}.`;
    case "invalid_phone_number":
      return "رقم هاتف العميل المستلم (to) غير صالح بصيغة E.164 الدولية (مثال: +2010xxxxxxxx).";
    case "recipient_required":
      return "يجب تحديد رقم هاتف المستلم (to) أو اسم المستخدم في واتساب (recipient_username).";
    case "recipient_conflict":
      return "لا يمكن إرسال رقم الهاتف واسم المستخدم معاً — أرسل أحدهما فقط.";
    case "recipient_not_found":
      return "لم يراسل أي عميل بهذا الاسم (recipient_username) أرقام واتساب الوكيل على هذا الحساب من قبل.";
    case "invalid_from_phone":
      return "رقم واتساب الأعمال المُرسِل (from) غير صالح بصيغة E.164 الدولية (مثال: +2010xxxxxxxx).";
    case "from_phone_not_found_for_agent": {
      const phones = Array.isArray(details?.available_phones) && details.available_phones.length > 0
        ? ` الأرقام المتاحة على الوكيل: ${details.available_phones.join(" , ")}`
        : "";
      return `رقم الإرسال (from) لا يطابق أي اتصال واتساب نشط على هذا الوكيل.${phones}`;
    }
    case "media_url_invalid":
      return "رابط الملف (media_url) غير صالح أو غير قابل للقراءة من قِبل موقع مجيب.";
    case "auth_template_needs_phone":
      return "قوالب المصادقة (OTP) لا يمكن إرسالها باسم المستخدم في واتساب — يجب الإرسال برقم الهاتف (to) فقط.";
    case "template_not_found": {
      const templates = Array.isArray(details?.available_templates) && details.available_templates.length > 0
        ? ` القوالب المتاحة على هذا الرقم: ${details.available_templates.join(" , ")}`
        : "";
      return `لا يوجد على هذا الاتصال قالب بهذا الاسم (template.name).${templates}`;
    }
    case "template_not_found_for_language": {
      const langs = Array.isArray(details?.available_languages) && details.available_languages.length > 0
        ? ` اللغات المتاحة لهذا القالب: ${details.available_languages.join(" , ")}`
        : "";
      return `القالب غير موجود برمز اللغة المحدد (template.language).${langs}`;
    }
    case "template_header_media_url_invalid":
      return "رابط وسائط رأس القالب (header_media_url) غير صالح، أو ليس رابط HTTPS كاملاً، أو ملف مرفوع منتهي الصلاحية/لا يطابق صيغة الرأس.";
    case "agent_not_authorized":
      return "مفتاح API غير مصرّح له باستخدام هذا الوكيل (agent_id). راجع صلاحيات المفتاح في مجيب.";
    case "insufficient_scope":
      return "مفتاح API لا يمتلك صلاحية الإرسال المطلوبة (whatsapp:send).";
    case "rate_limit_exceeded":
      return `تم تجاوز حد الإرسال المسموح لمفتاح API.${retryAfter ? ` يرجى المحاولة بعد ${retryAfter} ثانية.` : ""}`;
    case "video_send_rate_limited":
      return `تم بلوغ الحد الأقصى لإرسال الفيديوهات (10 فيديوهات/دقيقة).${retryAfter ? ` أعد المحاولة بعد ${retryAfter} ثانية.` : ""}`;
    case "outside_24h_window":
    case "conversation_window_expired":
    case "window_expired":
    case "re_engagement_required":
    case "customer_service_window_expired":
      return "انتهت نافذة المحادثة الحرة (24 ساعة) مع هذا العميل على واتساب. يرجى التبديل إلى الإرسال عبر «قالب معتمد» لإعادة فتح المحادثة.";
    default: {
      const rawMsg = typeof details?.message === "string" ? details.message : "";
      if (/24\s*hour|window|re-?engage|outside.*window|session.*expired/i.test(rawMsg)) {
        return `انتهت نافذة المحادثة الحرة (24 ساعة) مع هذا العميل. يمكنك التبديل إلى «قالب معتمد» لإرسال الصورة بنجاح. (${rawMsg})`;
      }
      return rawMsg || "تعذر إرسال رسالة الواتساب عبر موقع مجيب (Mojeeb API).";
    }
  }
}

app.post("/api/whatsapp/mojeeb/send", async (req, res) => {
  const apiKey = (process.env.MOJEEB_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(503).json({
      code: "mojeeb_api_key_missing",
      error: "مفتاح ربط موقع مجيب (MOJEEB_API_KEY) غير مضاف بعد في إعدادات الأسرار (Secrets) على الخادم. يرجى إضافته لتفعيل الإرسال عبر Mojeeb API.",
    });
  }

  const db = readDB();
  const {
    to,
    recipientUsername,
    body,
    mediaUrl,
    idempotencyKey,
    correlationId,
    agentId: overrideAgentId,
    from: overrideFrom,
  } = req.body || {};

  const resolvedAgentId = String(
    overrideAgentId || db.settings?.mojeebAgentId || process.env.MOJEEB_AGENT_ID || ""
  ).trim();
  const resolvedFromRaw = String(
    overrideFrom || db.settings?.mojeebFromPhone || process.env.MOJEEB_FROM_PHONE || ""
  ).trim();
  const resolvedFrom = normalizePhoneToE164Server(resolvedFromRaw);

  if (!resolvedAgentId || !UUID_REGEX.test(resolvedAgentId)) {
    return res.status(400).json({
      code: "invalid_request_body",
      error: "يرجى إدخال معرّف الوكيل (Agent ID - UUID) بشكل صحيح في إعدادات النظام (قسم ربط مجيب API).",
    });
  }

  if (!resolvedFrom || !E164_REGEX.test(resolvedFrom)) {
    return res.status(400).json({
      code: "invalid_from_phone",
      error: "يرجى إدخال رقم واتساب الأعمال المُرسِل (From) بصيغة E.164 الدولية (مثل +2010xxxxxxxx) في إعدادات النظام.",
    });
  }

  const rawTo = typeof to === "string" ? to.trim() : "";
  const rawUsername = typeof recipientUsername === "string" ? recipientUsername.trim() : "";

  if (!rawTo && !rawUsername) {
    return res.status(422).json({
      code: "recipient_required",
      error: "يجب توفير رقم هاتف العميل أو اسم مستخدم واتساب للإرسال.",
    });
  }

  if (rawTo && rawUsername) {
    return res.status(422).json({
      code: "recipient_conflict",
      error: "لا يمكن إرسال رقم الهاتف واسم المستخدم معاً — يرجى إرسال أحدهما فقط.",
    });
  }

  let normalizedTo = "";
  if (rawTo) {
    normalizedTo = normalizePhoneToE164Server(rawTo);
    if (!E164_REGEX.test(normalizedTo)) {
      return res.status(422).json({
        code: "invalid_phone_number",
        error: `رقم هاتف العميل (${rawTo}) غير صالح بصيغة E.164 الدولية.`,
      });
    }
    if (normalizedTo === resolvedFrom) {
      return res.status(422).json({
        code: "invalid_phone_number",
        error: "لا يمكن الإرسال من رقم واتساب الأعمال إلى نفس الرقم (ميتا ترفض الإرسال للرقم نفسه).",
      });
    }
  }

  const messageBody = typeof body === "string" ? body.trim() : "";
  const cleanMediaUrl = typeof mediaUrl === "string" ? mediaUrl.trim() : "";

  if (!messageBody && !cleanMediaUrl) {
    return res.status(422).json({
      code: "invalid_request_body",
      error: "يجب كتابة نص الرسالة أو إرفاق رابط ملف صالح (media_url).",
    });
  }

  if (cleanMediaUrl && !isSafePublicHttpsUrl(cleanMediaUrl)) {
    return res.status(422).json({
      code: "media_url_invalid",
      error: "يجب أن يكون رابط الملف (media_url) رابط HTTPS عاماً وصالحاً.",
    });
  }

  const mojeebPayload: Record<string, any> = {
    agent_id: resolvedAgentId,
    from: resolvedFrom,
  };

  if (normalizedTo) {
    mojeebPayload.to = normalizedTo;
  } else {
    mojeebPayload.recipient_username = rawUsername;
  }

  if (messageBody) {
    mojeebPayload.text = { body: messageBody };
  }
  if (cleanMediaUrl) {
    mojeebPayload.media_url = cleanMediaUrl;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  if (typeof idempotencyKey === "string" && idempotencyKey.trim().length > 0 && idempotencyKey.trim().length <= 128) {
    headers["Idempotency-Key"] = idempotencyKey.trim();
  }
  if (typeof correlationId === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(correlationId.trim())) {
    headers["X-Correlation-ID"] = correlationId.trim();
  }

  try {
    const upstreamResponse = await fetchWithTimeout(
      MOJEEB_MESSAGES_URL,
      {
        method: "POST",
        headers,
        body: JSON.stringify(mojeebPayload),
      },
      15000
    );

    const retryAfter = upstreamResponse.headers.get("retry-after");
    const responseCorrelationId = upstreamResponse.headers.get("x-correlation-id") || undefined;
    const rawText = await upstreamResponse.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (upstreamResponse.status === 202 || upstreamResponse.ok) {
      return res.status(upstreamResponse.status).json({
        status: parsed?.status || "queued",
        data: parsed || { id: "", status: "queued" },
        correlationId: responseCorrelationId,
        message: `تم إرسال الرسالة إلى طابور التسليم عبر مجيب API بنجاح ✅${parsed?.id ? ` (رقم الرسالة: ${parsed.id})` : ""}`,
      });
    }

    const errObj = parsed?.error || parsed || {};
    const errCode = typeof errObj.code === "string" ? errObj.code : `http_${upstreamResponse.status}`;
    const friendlyError = mapMojeebErrorByCode(errCode, errObj, retryAfter);

    return res.status(upstreamResponse.status >= 400 && upstreamResponse.status < 600 ? upstreamResponse.status : 502).json({
      code: errCode,
      error: friendlyError,
      retryAfter: retryAfter || undefined,
      availablePhones: Array.isArray(errObj.available_phones) ? errObj.available_phones : undefined,
      correlationId: responseCorrelationId,
    });
  } catch (err: any) {
    return res.status(502).json({
      code: "mojeeb_network_error",
      error: "تعذر الاتصال بخادم موقع مجيب (api.mojeeb.app) حالياً: " + (err?.message || "خطأ في الاتصال"),
    });
  }
});

// ==========================================
// Mojeeb WhatsApp Approved Template Proxy Route
// POST https://api.mojeeb.app/v1/whatsapp/templates
// Sends pre-approved templates anytime (including first contact / outside Meta's 24h window)
// ==========================================
app.post("/api/whatsapp/mojeeb/template", async (req, res) => {
  const apiKey = (process.env.MOJEEB_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(503).json({
      code: "mojeeb_api_key_missing",
      error: "مفتاح ربط موقع مجيب (MOJEEB_API_KEY) غير مضاف بعد في إعدادات الأسرار (Secrets) على الخادم. يرجى إضافته لتفعيل إرسال القوالب عبر Mojeeb API.",
    });
  }

  const db = readDB();
  const {
    to,
    recipientUsername,
    template,
    idempotencyKey,
    correlationId,
    agentId: overrideAgentId,
    from: overrideFrom,
  } = req.body || {};

  const resolvedAgentId = String(
    overrideAgentId || db.settings?.mojeebAgentId || process.env.MOJEEB_AGENT_ID || ""
  ).trim();
  const resolvedFromRaw = String(
    overrideFrom || db.settings?.mojeebFromPhone || process.env.MOJEEB_FROM_PHONE || ""
  ).trim();
  const resolvedFrom = normalizePhoneToE164Server(resolvedFromRaw);

  if (!resolvedAgentId || !UUID_REGEX.test(resolvedAgentId)) {
    return res.status(400).json({
      code: "invalid_request_body",
      error: "يرجى إدخال معرّف الوكيل (Agent ID - UUID) بشكل صحيح في إعدادات النظام (قسم ربط مجيب API).",
    });
  }

  if (!resolvedFrom || !E164_REGEX.test(resolvedFrom)) {
    return res.status(400).json({
      code: "invalid_from_phone",
      error: "يرجى إدخال رقم واتساب الأعمال المُرسِل (From) بصيغة E.164 الدولية (مثل +2010xxxxxxxx) في إعدادات النظام.",
    });
  }

  const rawTo = typeof to === "string" ? to.trim() : "";
  const rawUsername = typeof recipientUsername === "string" ? recipientUsername.trim() : "";

  if (!rawTo && !rawUsername) {
    return res.status(422).json({
      code: "recipient_required",
      error: "يجب توفير رقم هاتف العميل أو اسم مستخدم واتساب لإرسال القالب.",
    });
  }

  if (rawTo && rawUsername) {
    return res.status(422).json({
      code: "recipient_conflict",
      error: "لا يمكن إرسال رقم الهاتف واسم المستخدم معاً — يرجى إرسال أحدهما فقط.",
    });
  }

  let normalizedTo = "";
  if (rawTo) {
    normalizedTo = normalizePhoneToE164Server(rawTo);
    if (!E164_REGEX.test(normalizedTo)) {
      return res.status(422).json({
        code: "invalid_phone_number",
        error: `رقم هاتف العميل (${rawTo}) غير صالح بصيغة E.164 الدولية.`,
      });
    }
    if (normalizedTo === resolvedFrom) {
      return res.status(422).json({
        code: "invalid_phone_number",
        error: "لا يمكن الإرسال من رقم واتساب الأعمال إلى نفس الرقم (ميتا ترفض الإرسال للرقم نفسه).",
      });
    }
  }

  if (!template || typeof template !== "object" || Array.isArray(template)) {
    return res.status(422).json({
      code: "invalid_request_body",
      error: "بيانات القالب (template) مطلوبة لإرسال قالب واتساب.",
    });
  }

  const templateName = typeof template.name === "string" ? template.name.trim() : "";
  const templateLanguage = typeof template.language === "string" ? template.language.trim() : "";

  if (!templateName || templateName.length > 512) {
    return res.status(422).json({
      code: "invalid_request_body",
      error: "يرجى تحديد اسم القالب المعتمد لدى ميتا (template.name).",
    });
  }

  if (!templateLanguage || !META_TEMPLATE_LANG_REGEX.test(templateLanguage)) {
    return res.status(422).json({
      code: "invalid_request_body",
      error: "يرجى تحديد رمز لغة القالب الصحيح لدى ميتا (مثل ar أو ar_EG أو en أو en_US باستخدام شرطة سفلية _ عند وجود رمز دولة).",
    });
  }

  const templateObj: Record<string, any> = {
    name: templateName,
    language: templateLanguage,
  };

  // Optional body parameters (flat key -> string value map; supports both positional "1" and named "customer_name")
  if (template.parameters && typeof template.parameters === "object" && !Array.isArray(template.parameters)) {
    const cleanParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(template.parameters)) {
      const cleanKey = String(k || "").trim();
      if (!cleanKey) continue;
      cleanParams[cleanKey] = v === undefined || v === null ? "" : String(v);
    }
    if (Object.keys(cleanParams).length > 0) {
      templateObj.parameters = cleanParams;
    }
  }

  // Optional text header parameters (max 1 variable per Meta template rules)
  if (template.header_parameters && typeof template.header_parameters === "object" && !Array.isArray(template.header_parameters)) {
    const cleanHeaderParams: Record<string, string> = {};
    const entries = Object.entries(template.header_parameters).filter(([k]) => String(k || "").trim().length > 0);
    if (entries.length > 1) {
      return res.status(422).json({
        code: "invalid_request_body",
        error: "رأس القالب النصي (header_parameters) يسمح بمتغيّر واحد كحد أقصى حسب قواعد ميتا.",
      });
    }
    for (const [k, v] of entries) {
      cleanHeaderParams[String(k).trim()] = v === undefined || v === null ? "" : String(v);
    }
    if (Object.keys(cleanHeaderParams).length > 0) {
      templateObj.header_parameters = cleanHeaderParams;
    }
  }

  // Optional header media URL (IMAGE / VIDEO / DOCUMENT) — strictly public HTTPS URL
  if (typeof template.header_media_url === "string" && template.header_media_url.trim().length > 0) {
    const cleanHeaderUrl = template.header_media_url.trim();
    if (!isSafePublicHttpsUrl(cleanHeaderUrl)) {
      return res.status(422).json({
        code: "template_header_media_url_invalid",
        error: "يجب أن يكون رابط وسائط رأس القالب (header_media_url) رابط https:// عاماً وكاملاً.",
      });
    }
    templateObj.header_media_url = cleanHeaderUrl;
  }

  // Optional dynamic buttons[]
  if (Array.isArray(template.buttons) && template.buttons.length > 0) {
    const cleanButtons: Record<string, any>[] = [];
    for (const btn of template.buttons) {
      if (!btn || typeof btn !== "object") continue;
      const idx = Number(btn.index);
      if (!Number.isInteger(idx) || idx < 0 || idx > 20) {
        return res.status(422).json({
          code: "invalid_request_body",
          error: "فهرس الزر (index) يجب أن يكون رقماً صحيحاً يبدأ من الصفر (0).",
        });
      }
      const entry: Record<string, any> = { index: idx };
      if (typeof btn.url_suffix === "string" && btn.url_suffix.trim().length > 0) {
        entry.url_suffix = btn.url_suffix.trim();
      } else if (typeof btn.otp_code === "string" && btn.otp_code.trim().length > 0) {
        entry.otp_code = btn.otp_code.trim();
      } else if (typeof btn.quick_reply_payload === "string" && btn.quick_reply_payload.trim().length > 0) {
        entry.quick_reply_payload = btn.quick_reply_payload.trim();
      } else if (typeof btn.coupon_code === "string" && btn.coupon_code.trim().length > 0) {
        const code = btn.coupon_code.trim();
        if (code.length > 15) {
          return res.status(422).json({
            code: "invalid_request_body",
            error: "رمز قسيمة النسخ (coupon_code) يجب ألا يتجاوز 15 حرفاً حسب قواعد ميتا.",
          });
        }
        entry.coupon_code = code;
      } else if (btn.action && typeof btn.action === "object" && !Array.isArray(btn.action)) {
        entry.action = btn.action;
      } else {
        continue;
      }
      cleanButtons.push(entry);
    }
    if (cleanButtons.length > 0) {
      templateObj.buttons = cleanButtons;
    }
  }

  const mojeebPayload: Record<string, any> = {
    agent_id: resolvedAgentId,
    from: resolvedFrom,
    template: templateObj,
  };

  if (normalizedTo) {
    mojeebPayload.to = normalizedTo;
  } else {
    mojeebPayload.recipient_username = rawUsername;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  if (typeof idempotencyKey === "string" && idempotencyKey.trim().length > 0 && idempotencyKey.trim().length <= 128) {
    headers["Idempotency-Key"] = idempotencyKey.trim();
  }
  if (typeof correlationId === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(correlationId.trim())) {
    headers["X-Correlation-ID"] = correlationId.trim();
  }

  try {
    const upstreamResponse = await fetchWithTimeout(
      MOJEEB_TEMPLATES_URL,
      {
        method: "POST",
        headers,
        body: JSON.stringify(mojeebPayload),
      },
      15000
    );

    const retryAfter = upstreamResponse.headers.get("retry-after");
    const responseCorrelationId = upstreamResponse.headers.get("x-correlation-id") || undefined;
    const rawText = await upstreamResponse.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (upstreamResponse.status === 202 || upstreamResponse.ok) {
      return res.status(upstreamResponse.status).json({
        status: parsed?.status || "queued",
        data: parsed || { id: "", status: "queued", type: "template" },
        correlationId: responseCorrelationId,
        message: `تم إدراج قالب واتساب "${templateName}" في طابور الإرسال عبر مجيب API بنجاح ✅${parsed?.id ? ` (رقم الرسالة: ${parsed.id})` : ""}`,
      });
    }

    const errObj = parsed?.error || parsed || {};
    const errCode = typeof errObj.code === "string" ? errObj.code : `http_${upstreamResponse.status}`;
    const friendlyError = mapMojeebErrorByCode(errCode, errObj, retryAfter);

    return res.status(upstreamResponse.status >= 400 && upstreamResponse.status < 600 ? upstreamResponse.status : 502).json({
      code: errCode,
      error: friendlyError,
      retryAfter: retryAfter || undefined,
      availablePhones: Array.isArray(errObj.available_phones) ? errObj.available_phones : undefined,
      availableTemplates: Array.isArray(errObj.available_templates) ? errObj.available_templates : undefined,
      availableLanguages: Array.isArray(errObj.available_languages) ? errObj.available_languages : undefined,
      correlationId: responseCorrelationId,
    });
  } catch (err: any) {
    return res.status(502).json({
      code: "mojeeb_network_error",
      error: "تعذر الاتصال بخادم موقع مجيب (api.mojeeb.app) حالياً: " + (err?.message || "خطأ في الاتصال"),
    });
  }
});

// ==========================================
// Public Temporary Photo Hosting + Mojeeb WhatsApp Image Template Sender
// Hosts processed customer studio photos under an unguessable 128-bit token for 24h
// so Mojeeb/Meta can fetch template.header_media_url directly via HTTPS.
// ==========================================
const WHATSAPP_PHOTOS_DIR = path.join(DATA_DIR, "whatsapp-photos");
const WHATSAPP_PHOTO_TTL_MS = 24 * 60 * 60 * 1000;
const WHATSAPP_PHOTO_FILE_RE = /^[a-f0-9]{32}\.(jpg|png)$/;
const hostedWhatsAppPhotos = new Map<string, { buffer: Buffer; mimeType: string; createdAt: number }>();

function cleanupExpiredWhatsAppPhotos() {
  const now = Date.now();
  for (const [key, item] of hostedWhatsAppPhotos.entries()) {
    if (now - item.createdAt > WHATSAPP_PHOTO_TTL_MS) {
      hostedWhatsAppPhotos.delete(key);
    }
  }
  if (hostedWhatsAppPhotos.size > 50) {
    const oldest = Array.from(hostedWhatsAppPhotos.entries()).sort((a, b) => a[1].createdAt - b[1].createdAt);
    for (let i = 0; i < oldest.length - 35; i++) {
      hostedWhatsAppPhotos.delete(oldest[i][0]);
    }
  }
  try {
    if (fs.existsSync(WHATSAPP_PHOTOS_DIR)) {
      const files = fs.readdirSync(WHATSAPP_PHOTOS_DIR);
      for (const f of files) {
        if (!WHATSAPP_PHOTO_FILE_RE.test(f)) continue;
        const full = path.join(WHATSAPP_PHOTOS_DIR, f);
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > WHATSAPP_PHOTO_TTL_MS) {
            fs.unlinkSync(full);
          }
        } catch {}
      }
    }
  } catch {}
}

function resolvePublicHttpsOrigin(req: express.Request): { origin: string; isPrivateDevPreview: boolean } {
  const explicit = [
    process.env.PUBLIC_APP_URL,
    process.env.RENDER_EXTERNAL_URL,
    process.env.SHARED_APP_URL,
    process.env.APP_URL,
  ]
    .map((v) => String(v || "").trim().replace(/\/+$/, ""))
    .find((v) => isSafePublicHttpsUrl(v));

  if (explicit) {
    const host = new URL(explicit).hostname.toLowerCase();
    return { origin: explicit, isPrivateDevPreview: host.startsWith("ais-dev-") };
  }

  const forwardedHost = String(req.headers["x-forwarded-host"] || req.get("host") || "")
    .split(",")[0]
    .trim();
  if (forwardedHost) {
    const candidate = `https://${forwardedHost}`;
    if (isSafePublicHttpsUrl(candidate)) {
      const host = new URL(candidate).hostname.toLowerCase();
      return { origin: candidate, isPrivateDevPreview: host.startsWith("ais-dev-") };
    }
  }

  return { origin: "", isPrivateDevPreview: true };
}

app.get("/api/photo/public-share/:fileName", (req, res) => {
  const fileName = String(req.params.fileName || "").trim().toLowerCase();
  if (!WHATSAPP_PHOTO_FILE_RE.test(fileName)) {
    return res.status(404).end();
  }

  const cached = hostedWhatsAppPhotos.get(fileName);
  if (cached) {
    res.setHeader("Content-Type", cached.mimeType);
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.send(cached.buffer);
  }

  const fullPath = path.join(WHATSAPP_PHOTOS_DIR, fileName);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).end();
  }

  const mimeType = fileName.endsWith(".png") ? "image/png" : "image/jpeg";
  try {
    const buf = fs.readFileSync(fullPath);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.send(buf);
  } catch {
    return res.status(500).end();
  }
});

app.post("/api/whatsapp/mojeeb/send-photo-template", async (req, res) => {
  const apiKey = (process.env.MOJEEB_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(503).json({
      code: "mojeeb_api_key_missing",
      error: "مفتاح ربط موقع مجيب (MOJEEB_API_KEY) غير مضاف بعد في إعدادات الأسرار (Secrets) على الخادم.",
    });
  }

  const db = readDB();
  const {
    image,
    to,
    sendMode: rawSendMode,
    caption: rawCaption,
    templateName: rawTemplateName,
    templateLanguage: rawTemplateLanguage,
    parameters,
    buttons,
    idempotencyKey,
  } = req.body || {};

  const resolvedAgentId = String(db.settings?.mojeebAgentId || process.env.MOJEEB_AGENT_ID || "").trim();
  const resolvedFromRaw = String(db.settings?.mojeebFromPhone || process.env.MOJEEB_FROM_PHONE || "").trim();
  const resolvedFrom = normalizePhoneToE164Server(resolvedFromRaw);

  if (!resolvedAgentId || !UUID_REGEX.test(resolvedAgentId)) {
    return res.status(400).json({
      code: "invalid_request_body",
      error: "يرجى إدخال معرّف الوكيل (Agent ID - UUID) بشكل صحيح في إعدادات النظام (قسم ربط مجيب API).",
    });
  }

  if (!resolvedFrom || !E164_REGEX.test(resolvedFrom)) {
    return res.status(400).json({
      code: "invalid_from_phone",
      error: "يرجى إدخال رقم واتساب الأعمال المُرسِل (From) بصيغة E.164 الدولية (مثل +2010xxxxxxxx) في إعدادات النظام.",
    });
  }

  const rawTo = typeof to === "string" ? to.trim() : "";
  if (!rawTo) {
    return res.status(422).json({
      code: "recipient_required",
      error: "يرجى اختيار العميل أو إدخال رقم واتساب العميل أولاً قبل إرسال الصورة.",
    });
  }

  const normalizedTo = normalizePhoneToE164Server(rawTo);
  if (!E164_REGEX.test(normalizedTo)) {
    return res.status(422).json({
      code: "invalid_phone_number",
      error: `رقم هاتف العميل (${rawTo}) غير صالح. يرجى إدخال رقم صحيح مثل 010xxxxxxxx أو +2010xxxxxxxx.`,
    });
  }
  if (normalizedTo === resolvedFrom) {
    return res.status(422).json({
      code: "invalid_phone_number",
      error: "لا يمكن الإرسال من رقم واتساب الأعمال إلى نفس الرقم.",
    });
  }

  const savedPhotoTpl = db.settings?.mojeebTemplates?.customerPhoto;
  const effectiveSendMode: "free_media" | "template" =
    rawSendMode === "free_media"
      ? "free_media"
      : rawSendMode === "template"
        ? "template"
        : savedPhotoTpl?.photoSendMode === "free_media"
          ? "free_media"
          : "template";

  const templateName = String(rawTemplateName || savedPhotoTpl?.name || "").trim();
  const templateLanguage = String(rawTemplateLanguage || savedPhotoTpl?.language || "ar").trim();

  if (effectiveSendMode === "template") {
    if (!templateName || templateName.length > 512) {
      return res.status(422).json({
        code: "invalid_request_body",
        error: "يرجى كتابة اسم قالب واتساب المعتمد في مجيب (template.name) — أو التبديل إلى «رسالة وسائط حرة» إذا كانت المحادثة نشطة خلال 24 ساعة.",
      });
    }

    if (!META_TEMPLATE_LANG_REGEX.test(templateLanguage)) {
      return res.status(422).json({
        code: "invalid_request_body",
        error: "رمز لغة القالب غير صحيح (مثل ar أو ar_EG أو en_US).",
      });
    }
  }

  const parsedImage = typeof image === "string" ? parseIncomingDataUrl(image) : null;
  if (!parsedImage) {
    return res.status(400).json({
      code: "invalid_image",
      error: "لا توجد صورة جاهزة صالحة للإرسال. يرجى معالجة الصورة أولاً.",
    });
  }

  const { origin, isPrivateDevPreview } = resolvePublicHttpsOrigin(req);
  if (!origin) {
    return res.status(400).json({
      code: "public_url_unavailable",
      error: "تعذر إنشاء رابط HTTPS عام للصورة لأن الخادم يعمل محلياً بدون رابط عام (PUBLIC_APP_URL).",
    });
  }

  cleanupExpiredWhatsAppPhotos();

  const ext = parsedImage.mimeType === "image/png" ? "png" : "jpg";
  const outMime = ext === "png" ? "image/png" : "image/jpeg";
  const photoBuffer = Buffer.from(parsedImage.base64Data, "base64");
  if (photoBuffer.length > 5 * 1024 * 1024) {
    return res.status(413).json({
      code: "image_too_large",
      error: "حجم الصورة يتجاوز الحد الأقصى لواتساب (5 ميجابايت). يرجى المحاولة مرة أخرى.",
    });
  }

  const token = crypto.randomBytes(16).toString("hex");
  const fileName = `${token}.${ext}`;

  hostedWhatsAppPhotos.set(fileName, {
    buffer: photoBuffer,
    mimeType: outMime,
    createdAt: Date.now(),
  });
  try {
    if (!fs.existsSync(WHATSAPP_PHOTOS_DIR)) {
      fs.mkdirSync(WHATSAPP_PHOTOS_DIR, { recursive: true });
    }
    fs.writeFileSync(path.join(WHATSAPP_PHOTOS_DIR, fileName), photoBuffer);
  } catch (diskErr) {
    console.warn("[MojeebPhoto] Could not persist temp photo to disk, serving from RAM:", diskErr);
  }

  const photoUrl = `${origin}/api/photo/public-share/${fileName}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  if (typeof idempotencyKey === "string" && idempotencyKey.trim().length > 0 && idempotencyKey.trim().length <= 128) {
    headers["Idempotency-Key"] = idempotencyKey.trim();
  }

  let upstreamUrl = MOJEEB_TEMPLATES_URL;
  let mojeebPayload: Record<string, any>;

  if (effectiveSendMode === "free_media") {
    upstreamUrl = MOJEEB_MESSAGES_URL;
    mojeebPayload = {
      agent_id: resolvedAgentId,
      from: resolvedFrom,
      to: normalizedTo,
      media_url: photoUrl,
    };
    const cleanCaption = typeof rawCaption === "string" ? rawCaption.trim() : "";
    if (cleanCaption) {
      mojeebPayload.text = { body: cleanCaption };
    }
  } else {
    const templateObj: Record<string, any> = {
      name: templateName,
      language: templateLanguage,
      header_media_url: photoUrl,
    };

    if (parameters && typeof parameters === "object" && !Array.isArray(parameters)) {
      const cleanParams: Record<string, string> = {};
      for (const [k, v] of Object.entries(parameters)) {
        const cleanKey = String(k || "").trim();
        if (!cleanKey) continue;
        cleanParams[cleanKey] = v === undefined || v === null ? "" : String(v).trim() || "-";
      }
      if (Object.keys(cleanParams).length > 0) {
        templateObj.parameters = cleanParams;
      }
    }

    if (Array.isArray(buttons) && buttons.length > 0) {
      const cleanButtons = buttons.filter((b: any) => b && typeof b === "object" && Number.isInteger(Number(b.index)));
      if (cleanButtons.length > 0) {
        templateObj.buttons = cleanButtons;
      }
    }

    mojeebPayload = {
      agent_id: resolvedAgentId,
      from: resolvedFrom,
      to: normalizedTo,
      template: templateObj,
    };
  }

  try {
    const upstreamResponse = await fetchWithTimeout(
      upstreamUrl,
      {
        method: "POST",
        headers,
        body: JSON.stringify(mojeebPayload),
      },
      20000
    );

    const retryAfter = upstreamResponse.headers.get("retry-after");
    const responseCorrelationId = upstreamResponse.headers.get("x-correlation-id") || undefined;
    const rawText = await upstreamResponse.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (upstreamResponse.status === 202 || upstreamResponse.ok) {
      const successMsg =
        effectiveSendMode === "free_media"
          ? `تم إرسال الصورة إلى الرقم ${normalizedTo} كرسالة وسائط حرة عبر مجيب بنجاح ✅${parsed?.id ? ` (رقم الرسالة: ${parsed.id})` : ""}`
          : `تم إرسال الصورة إلى الرقم ${normalizedTo} عبر قالب "${templateName}" في مجيب بنجاح ✅${parsed?.id ? ` (رقم الرسالة: ${parsed.id})` : ""}`;

      return res.status(upstreamResponse.status).json({
        status: parsed?.status || "queued",
        data: parsed || { id: "", status: "queued", type: effectiveSendMode === "free_media" ? "media" : "template" },
        photoUrl,
        sendMode: effectiveSendMode,
        correlationId: responseCorrelationId,
        message: successMsg,
      });
    }

    const errObj = parsed?.error || parsed || {};
    const errCode = typeof errObj.code === "string" ? errObj.code : `http_${upstreamResponse.status}`;
    let friendlyError = mapMojeebErrorByCode(errCode, errObj, retryAfter);
    if ((errCode === "template_header_media_url_invalid" || errCode === "media_url_invalid") && isPrivateDevPreview) {
      friendlyError += " (ملاحظة: رابط المعاينة التطويرية محمي بتسجيل دخول — يرجى الإرسال من الرابط المنشور العام للموقع حتى يتمكن مجيب وميتا من سحب الصورة).";
    }

    return res.status(upstreamResponse.status >= 400 && upstreamResponse.status < 600 ? upstreamResponse.status : 502).json({
      code: errCode,
      error: friendlyError,
      photoUrl,
      sendMode: effectiveSendMode,
      retryAfter: retryAfter || undefined,
      availablePhones: Array.isArray(errObj.available_phones) ? errObj.available_phones : undefined,
      availableTemplates: Array.isArray(errObj.available_templates) ? errObj.available_templates : undefined,
      availableLanguages: Array.isArray(errObj.available_languages) ? errObj.available_languages : undefined,
      correlationId: responseCorrelationId,
    });
  } catch (err: any) {
    return res.status(502).json({
      code: "mojeeb_network_error",
      error: "تعذر الاتصال بخادم موقع مجيب (api.mojeeb.app) حالياً: " + (err?.message || "خطأ في الاتصال"),
    });
  }
});

// Guarantee all unmatched /api/* routes and Express middleware errors return JSON (never SPA HTML)
app.use("/api", (_req, res) => {
  return res.status(404).json({ error: "نقطة النهاية المطلوبة غير موجودة." });
});

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    return next(err);
  }
  if (req.path.startsWith("/api")) {
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 600 ? err.status : 500;
    const isPayloadTooLarge = err?.type === "entity.too.large" || status === 413;
    return res.status(status).json({
      error: isPayloadTooLarge
        ? "حجم البيانات المرسلة أكبر من الحد المسموح."
        : err?.message || "حدث خطأ غير متوقع في الخادم.",
    });
  }
  return next(err);
});

// Vite Middleware Integration for Dev / Static Asset Server for Production
async function startServer() {
  const isProd = process.env.NODE_ENV === "production" || Boolean(process.argv[1]?.endsWith("server.cjs"));
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Mazaya Passports Billing Server running on http://localhost:${PORT}`);
  });
}

startServer();
