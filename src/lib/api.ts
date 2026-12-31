import { Invoice, Service, DictionaryItem, CollectionClosing, Employee, AppSettings, GovernmentFine, AmanPostponedItem, PotentialCustomer } from "../types";

export interface DBPayload {
  services: Service[];
  dictionary: DictionaryItem[];
  invoices: Invoice[];
  collectionClosings: CollectionClosing[];
  employees: Employee[];
  settings: AppSettings;
  governmentFines?: GovernmentFine[];
  potentialCustomers?: PotentialCustomer[];
}

async function safeReadJson<T = any>(response: Response, fallbackError: string): Promise<T> {
  const rawText = await response.text();
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.startsWith("<")) {
    throw new Error(fallbackError);
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(fallbackError);
  }
}

async function safeReadErrorJson(response: Response): Promise<Record<string, any>> {
  try {
    const rawText = await response.text();
    const trimmed = rawText.trim();
    if (!trimmed || trimmed.startsWith("<")) return {};
    return JSON.parse(trimmed);
  } catch {
    return {};
  }
}

export async function fetchDB(options?: { signal?: AbortSignal; retries?: number }): Promise<DBPayload> {
  const maxRetries = options?.retries ?? 3;
  const retryDelays = [500, 1200, 2200];
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    try {
      const response = await fetch("/api/db", {
        cache: "no-store",
        signal: options?.signal,
      });

      if (!response.ok) {
        const isTransientStatus = response.status === 502 || response.status === 503 || response.status === 504;
        const errData = await safeReadErrorJson(response);
        const err = new Error(errData.error || "تعذر تحميل قاعدة البيانات من الخادم حالياً");
        if (isTransientStatus && attempt < maxRetries) {
          lastError = err;
          await new Promise((r) => setTimeout(r, retryDelays[attempt] ?? 1500));
          continue;
        }
        throw err;
      }

      return await safeReadJson<DBPayload>(response, "تعذر قراءة استجابة الخادم، يرجى إعادة المحاولة");
    } catch (err: any) {
      if (err?.name === "AbortError" || options?.signal?.aborted) {
        throw err;
      }
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt] ?? 1500));
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("تعذر الاتصال بخادم التطبيق حالياً، يرجى إعادة المحاولة");
}

export async function saveDB(data: DBPayload): Promise<void> {
  const response = await fetch("/api/db/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const errData = await safeReadErrorJson(response);
    throw new Error(errData.error || "تعذر حفظ قاعدة البيانات على الخادم");
  }
}

export async function translateWithGemini(text: string): Promise<{ arabic: string; english: string; dictionary?: DictionaryItem[]; fromDictionary?: boolean }> {
  const response = await fetch("/api/gemini/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) {
    const errData = await safeReadErrorJson(response);
    throw new Error(errData.error || "تعذر ترجمة الاسم حالياً");
  }
  return safeReadJson(response, "تعذر قراءة نتيجة الترجمة من الخادم");
}

export async function createInvoiceOnServer(invoiceData: Partial<Invoice>): Promise<Invoice & { potentialCustomers?: PotentialCustomer[] }> {
  const response = await fetch("/api/db/invoices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(invoiceData),
  });
  if (!response.ok) {
    const errData = await safeReadErrorJson(response);
    throw new Error(errData.error || "تعذر حفظ الفاتورة على الخادم");
  }
  const result = await safeReadJson<any>(response, "تعذر قراءة استجابة حفظ الفاتورة من الخادم");
  const inv = result.invoice;
  if (result.potentialCustomers) {
    inv.potentialCustomers = result.potentialCustomers;
  }
  return inv;
}

export async function updateInvoiceOnServer(id: number, invoiceData: Partial<Invoice>): Promise<Invoice> {
  const response = await fetch(`/api/db/invoices/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(invoiceData),
  });
  if (!response.ok) {
    const errData = await safeReadErrorJson(response);
    throw new Error(errData.error || "تعذر تحديث الفاتورة على الخادم");
  }
  const result = await safeReadJson<any>(response, "تعذر قراءة استجابة تحديث الفاتورة من الخادم");
  return result.invoice;
}

export async function deleteInvoiceOnServer(id: number): Promise<void> {
  const response = await fetch(`/api/db/invoices/${id}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error("Failed to delete invoice");
  }
}

export async function createServiceOnServer(service: Partial<Service>): Promise<Service> {
  const response = await fetch("/api/db/services", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(service),
  });
  if (!response.ok) {
    throw new Error("Failed to create service");
  }
  const result = await response.json();
  return result.service;
}

export async function updateServiceOnServer(id: string, service: Partial<Service>): Promise<Service> {
  const response = await fetch(`/api/db/services/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(service),
  });
  if (!response.ok) {
    throw new Error("Failed to update service");
  }
  const result = await response.json();
  return result.service;
}

export async function deleteServiceOnServer(id: string): Promise<void> {
  const response = await fetch(`/api/db/services/${id}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error("Failed to delete service");
  }
}

export async function reorderServicesOnServer(services: Service[]): Promise<Service[]> {
  const response = await fetch("/api/db/services/reorder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ services }),
  });
  if (!response.ok) {
    throw new Error("Failed to reorder services");
  }
  const result = await response.json();
  return result.services;
}

export async function createClosingOnServer(closing: Partial<CollectionClosing>): Promise<CollectionClosing> {
  const response = await fetch("/api/db/closings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(closing),
  });
  if (!response.ok) {
    throw new Error("Failed to create closing record");
  }
  const result = await response.json();
  return result.closing;
}

export async function saveDictionaryWord(
  arabic: string,
  english: string,
  mode: "suggest" | "replace" = "replace"
): Promise<DictionaryItem[]> {
  const response = await fetch("/api/db/dictionary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ arabic, english: english.toUpperCase(), mode }),
  });
  if (!response.ok) {
    throw new Error("Failed to save dictionary word");
  }
  const result = await response.json();
  return result.dictionary;
}

export async function updateDictionaryWord(originalArabic: string, newArabic: string, newEnglish: string): Promise<DictionaryItem[]> {
  const response = await fetch("/api/db/dictionary", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ 
      originalArabic, 
      arabic: newArabic.trim(), 
      english: newEnglish.trim().toUpperCase() 
    }),
  });
  if (!response.ok) {
    throw new Error("Failed to update dictionary word");
  }
  const result = await response.json();
  return result.dictionary;
}

export async function saveDictionaryBatch(
  items: { arabic: string; english: string; mode?: "suggest" | "replace" }[],
  defaultMode: "suggest" | "replace" = "suggest"
): Promise<DictionaryItem[]> {
  const response = await fetch("/api/db/dictionary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items, mode: defaultMode }),
  });
  if (!response.ok) {
    throw new Error("Failed to save dictionary batch");
  }
  const result = await response.json();
  return result.dictionary;
}

export async function deleteDictionaryWord(arabic: string): Promise<DictionaryItem[]> {
  const response = await fetch("/api/db/dictionary", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ arabic }),
  });
  if (!response.ok) {
    throw new Error("Failed to delete dictionary word");
  }
  const result = await response.json();
  return result.dictionary;
}

export async function updateSettingsOnServer(settings: AppSettings): Promise<AppSettings> {
  const response = await fetch("/api/db/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!response.ok) {
    throw new Error("Failed to update settings");
  }
  const result = await response.json();
  return result.settings;
}

export async function updateGoogleSheetsConfig(sheetUrl: string, sheetId: string): Promise<any> {
  const response = await fetch("/api/sheets/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetUrl, sheetId }),
  });
  if (!response.ok) {
    throw new Error("Failed to sync Google Sheets");
  }
  return response.json();
}

export async function connectGoogleSheetsOnServer(accessToken: string): Promise<any> {
  const response = await fetch("/api/sheets/connect", {
    method: "POST",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${accessToken}`
    }
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "Failed to connect Google Sheets");
  }
  return response.json();
}

export async function pushDataToGoogleSheets(accessToken: string): Promise<any> {
  const response = await fetch("/api/sheets/push", {
    method: "POST",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${accessToken}`
    }
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "Failed to push to Google Sheets");
  }
  return response.json();
}

export async function pullDataFromGoogleSheets(accessToken: string): Promise<any> {
  const response = await fetch("/api/sheets/pull", {
    method: "POST",
    headers: { 
      "Content-Type": "application/json",
      "Authorization": `Bearer ${accessToken}`
    }
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "Failed to pull from Google Sheets");
  }
  return response.json();
}

// Direct Webhook (Google Apps Script Web App URL) API Helpers
export async function testGoogleWebhook(webhookUrl: string): Promise<any> {
  const response = await fetch("/api/sheets/webhook/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل اختبار الاتصال بالرابط");
  }
  return response.json();
}

export async function pushDataToGoogleWebhook(webhookUrl?: string): Promise<any> {
  const response = await fetch("/api/sheets/webhook/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل تصدير البيانات إلى رابط السكربت");
  }
  return response.json();
}

export async function pullDataFromGoogleWebhook(webhookUrl?: string): Promise<any> {
  const response = await fetch("/api/sheets/webhook/pull", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل استيراد البيانات من رابط السكربت");
  }
  return response.json();
}

export async function syncDictionaryToGoogleWebhook(webhookUrl?: string): Promise<any> {
  const response = await fetch("/api/sheets/webhook/sync-dictionary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل تسجيل ومزامنة القاموس إلى جوجل شيت");
  }
  return response.json();
}

export async function syncSettingsToGoogleWebhook(webhookUrl?: string): Promise<any> {
  const response = await fetch("/api/sheets/webhook/sync-settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل تسجيل وحفظ الإعدادات في جوجل شيت");
  }
  return response.json();
}

export async function importInvoicesFromGoogleSheet(webhookUrl?: string): Promise<{
  status: string;
  message: string;
  count: number;
  newCount: number;
  updatedCount: number;
  totalInvoices: number;
  invoices: Invoice[];
}> {
  const response = await fetch("/api/sheets/webhook/import-invoices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل استيراد الفواتير من جوجل شيت");
  }
  return response.json();
}

export async function syncDeferredToGoogleSheets(webhookUrl?: string): Promise<{
  status: string;
  sheetSynced: boolean;
  dedicatedSheetSynced?: boolean;
  needsScriptUpdate?: boolean;
  count: number;
  unpaidCount: number;
  totalRemaining: number;
  message: string;
  sheetError?: string;
}> {
  const response = await fetch("/api/sheets/webhook/sync-deferred", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  const data = await safeReadJson<any>(response, "فشل حفظ بنود الآجل على جوجل شيت");
  if (!response.ok) {
    throw new Error(data.error || data.message || "فشل حفظ بنود الآجل على جوجل شيت");
  }
  return data;
}

export async function pullDeferredFromGoogleSheets(webhookUrl?: string): Promise<{
  status: string;
  invoices: Invoice[];
  deferredCount: number;
  unpaidCount: number;
  restoredCount: number;
  message: string;
}> {
  const response = await fetch("/api/sheets/webhook/pull-deferred", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  const data = await safeReadJson<any>(response, "فشل استرجاع بنود الآجل من جوجل شيت");
  if (!response.ok) {
    throw new Error(data.error || data.message || "فشل استرجاع بنود الآجل من جوجل شيت");
  }
  return data;
}

export async function fetchGovernmentFines(): Promise<GovernmentFine[]> {
  const response = await fetch("/api/db/government-fines");
  if (!response.ok) {
    throw new Error("فشل استرجاع بنود الغرامات الحكومية من الخادم");
  }
  return response.json();
}

export async function saveGovernmentFines(fines: GovernmentFine[]): Promise<GovernmentFine[]> {
  const response = await fetch("/api/db/government-fines", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(fines),
  });
  if (!response.ok) {
    throw new Error("فشل حفظ بنود الغرامات الحكومية بالخادم");
  }
  const result = await response.json();
  return result.governmentFines;
}

export async function syncGovernmentFinesWithSheets(webhookUrl?: string): Promise<{
  status: string;
  savedInSheet: boolean;
  count: number;
  message: string;
}> {
  const response = await fetch("/api/sheets/webhook/sync-fines", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل مزامنة بنود الغرامات الحكومية مع جوجل شيت");
  }
  return response.json();
}

export async function syncAmanReportToGoogleSheets(payload: {
  dateFrom: string;
  dateTo: string;
  amanRows: Array<{
    id?: string;
    index?: number;
    arabicName: string;
    birthDate: string;
    notes: string;
    invoiceId?: number;
    date?: string;
    passportSerial?: string;
    isReviewed?: boolean;
  }>;
  webhookUrl?: string;
}): Promise<{
  status: string;
  message: string;
}> {
  const response = await fetch("/api/sheets/webhook/sync-aman", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل تسجيل كشف حركة مواطنين في جوجل شيت");
  }
  return response.json();
}

export async function fetchAmanReportFromGoogleSheets(params?: {
  dateFrom?: string;
  dateTo?: string;
  webhookUrl?: string;
}): Promise<{
  status: string;
  rows: Array<{
    id?: string;
    arabicName: string;
    birthDate: string;
    notes: string;
    invoiceId?: number;
    date?: string;
    passportSerial?: string;
    isReviewed?: boolean;
  }>;
  totalRows: number;
  message: string;
}> {
  const response = await fetch("/api/sheets/webhook/pull-aman", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params || {}),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل جلب بيانات كشف حركة مواطنين من جوجل شيت");
  }
  return response.json();
}

export async function fetchLocalAmanReport(): Promise<any[]> {
  const response = await fetch("/api/db/aman");
  if (!response.ok) {
    throw new Error("فشل جلب بيانات كشف حركة مواطنين من الخادم");
  }
  const result = await response.json();
  return result.rows || [];
}

export async function saveLocalAmanReport(
  rows: any[], 
  syncWithSheets: boolean = true,
  postponedRows?: any[]
): Promise<{ status: string; message: string; rows: any[]; postponedRows?: any[] }> {
  const response = await fetch("/api/db/aman", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rows, syncWithSheets, postponedRows }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل حفظ بيانات كشف حركة مواطنين");
  }
  return response.json();
}

export async function fetchPostponedAmanNames(): Promise<AmanPostponedItem[]> {
  const response = await fetch("/api/db/aman-postponed");
  if (!response.ok) {
    throw new Error("فشل جلب قائمة الأسماء المرحلة من الخادم");
  }
  const result = await response.json();
  return result.postponedRows || [];
}

export async function savePostponedAmanNames(
  postponedRows: AmanPostponedItem[], 
  syncWithSheets: boolean = true
): Promise<AmanPostponedItem[]> {
  const response = await fetch("/api/db/aman-postponed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postponedRows, syncWithSheets }),
  });
  if (!response.ok) {
    throw new Error("فشل حفظ الأسماء المرحلة");
  }
  const result = await response.json();
  return result.postponedRows || [];
}

export async function deletePostponedAmanName(id: string): Promise<AmanPostponedItem[]> {
  const response = await fetch(`/api/db/aman-postponed/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error("فشل حذف الاسم المرحل");
  }
  const result = await response.json();
  return result.postponedRows || [];
}

export async function syncPostponedAmanToGoogleSheets(
  postponedRows: AmanPostponedItem[], 
  webhookUrl?: string
): Promise<{ status: string; message: string }> {
  const response = await fetch("/api/sheets/webhook/sync-postponed-aman", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ postponedRows, webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل تسجيل الأسماء المرحلة في جوجل شيت");
  }
  return response.json();
}

export async function pullPostponedAmanFromGoogleSheets(webhookUrl?: string): Promise<{
  status: string;
  postponedRows: AmanPostponedItem[];
  totalRows: number;
  message: string;
}> {
  const response = await fetch("/api/sheets/webhook/pull-postponed-aman", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل جلب الأسماء المرحلة من جوجل شيت");
  }
  return response.json();
}





export async function cutAndPostponeAmanRow(params: {
  activeRows: any[];
  postponedRows: any[];
}): Promise<{ status: string; sheetSynced: boolean; message: string; activeRows: any[]; postponedRows: any[] }> {
  const response = await fetch("/api/db/aman-cut-and-postpone", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل ترحيل الاسم في قاعدة البيانات");
  }
  return response.json();
}

export async function insertPostponedAmanRow(params: {
  activeRows: any[];
  postponedRows: any[];
}): Promise<{ status: string; sheetSynced: boolean; message: string; activeRows: any[]; postponedRows: any[] }> {
  const response = await fetch("/api/db/aman-insert-postponed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل إدراج الاسم في كشف حركة مواطنين");
  }
  return response.json();
}

// ========================================================
// 🎯 Potential Customers & AI OCR Client Methods
// ========================================================

export async function fetchPotentialCustomers(): Promise<PotentialCustomer[]> {
  const response = await fetch("/api/db/potential-customers");
  if (!response.ok) {
    throw new Error("فشل جلب قائمة العملاء المحتملين");
  }
  const result = await response.json();
  return result.potentialCustomers || [];
}

export async function savePotentialCustomers(customers: Partial<PotentialCustomer>[]): Promise<PotentialCustomer[]> {
  const response = await fetch("/api/db/potential-customers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customers, syncWithSheets: true }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل حفظ بيانات العملاء المحتملين");
  }
  const result = await response.json();
  return result.potentialCustomers || [];
}

export async function updatePotentialCustomerOnServer(id: string, updateData: Partial<PotentialCustomer>): Promise<PotentialCustomer> {
  const response = await fetch(`/api/db/potential-customers/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updateData),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل تحديث بيانات العميل المحتمل");
  }
  const result = await response.json();
  return result.potentialCustomer;
}

export async function deletePotentialCustomerOnServer(id: string): Promise<void> {
  const response = await fetch(`/api/db/potential-customers/${id}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل حذف العميل المحتمل");
  }
}

export type OpenAiOcrModelOption = "auto_best" | "gpt-5.4" | "o3" | "gpt-4.1" | "gpt-4o";

export async function scanDocumentWithAI(params: {
  image?: string;
  frontImage?: string;
  backImage?: string;
  documentType: "national_id_both" | "national_id_front" | "national_id_back";
  preferredProvider?: "openai";
  preferredModel?: OpenAiOcrModelOption;
}): Promise<{
  status: string;
  provider?: "openai";
  model?: string;
  pipeline?: string;
  rawText?: {
    front?: string;
    back?: string;
  };
  extracted: {
    arabicName?: string;
    nationalId?: string;
    nationalIdFromBack?: string;
    nationalIdVerifiedBothSides?: boolean;
    birthDate?: string;
    profession?: string;
    gender?: string;
    calculatedAge?: number;
  };
  documentType: string;
  message?: string;
}> {
  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetch("/api/ocr/scan-document", {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify(params),
      });
    } catch {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      throw new Error("تعذر الاتصال بخادم مسح البطاقة حالياً، يرجى التحقق من الاتصال وإعادة المحاولة.");
    }

    const rawText = await response.text();
    const trimmed = rawText.trim();
    const looksLikeHtml = trimmed.startsWith("<");

    let parsed: any = null;
    if (trimmed && !looksLikeHtml) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      if (parsed && typeof parsed.error === "string" && parsed.error.trim()) {
        throw new Error(parsed.error);
      }
      const isTransientGateway = response.status === 502 || response.status === 503 || response.status === 504;
      if ((isTransientGateway || looksLikeHtml) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 900));
        continue;
      }
      if (looksLikeHtml) {
        throw new Error(
          "أعاد الخادم صفحة HTML بدلاً من استجابة مسح البطاقة (قد يكون الخادم يعيد التشغيل أو انتهت جلسة المعاينة). يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
        );
      }
      throw new Error(`فشل مسح وقراءة بيانات البطاقة من الخادم (رمز الحالة ${response.status})، يرجى إعادة المحاولة.`);
    }

    if (parsed && typeof parsed === "object") {
      return parsed;
    }

    // HTTP 200 returned HTML or empty/truncated body (common during server restart, proxy redirect, or static-only hosting)
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 900));
      continue;
    }

    if (looksLikeHtml) {
      throw new Error(
        "أعاد الخادم صفحة ويب (HTML) بدلاً من بيانات مسح البطاقة — يحدث ذلك عند إعادة تشغيل الخادم أو انتهاء جلسة المعاينة أو تشغيل الواجهة بدون الخادم الخلفي. يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
      );
    }

    throw new Error("تعذر قراءة استجابة مسح البطاقة من الخادم (استجابة فارغة أو غير مكتملة)، يرجى إعادة المحاولة.");
  }

  throw new Error("تعذر قراءة استجابة مسح البطاقة من الخادم، يرجى إعادة المحاولة.");
}

export async function parseExtractedIdTextWithAI(params: {
  frontText?: string;
  backText?: string;
  preferredModel?: OpenAiOcrModelOption;
}): Promise<{
  status: string;
  provider?: "openai";
  model?: string;
  extracted: {
    arabicName?: string;
    nationalId?: string;
    nationalIdFromBack?: string;
    birthDate?: string;
    profession?: string;
    gender?: string;
    calculatedAge?: number;
  };
}> {
  const response = await fetch("/api/ocr/parse-text", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify(params),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "تعذر تحليل النص المستخرج عبر OpenAI، يرجى إعادة المحاولة.");
  }
  return data;
}

export type PassportPhotoSuitStyle = "mens_suit_tie" | "mens_suit_open" | "womens_blazer" | "keep_original";

export interface DetectedPortraitGeometry {
  faceCenterX: number; // 0..1000
  eyesY: number;       // 0..1000
  headTopY: number;    // 0..1000
  faceTopY: number;    // 0..1000
  chinY: number;       // 0..1000
  faceLeftX: number;   // 0..1000
  faceRightX: number;  // 0..1000
  neckBottomY: number; // 0..1000
  hasHijab: boolean;
}

export async function detectPortraitFace(params: {
  image: string;
  preferredProvider?: "openai";
}): Promise<{ status: string; geometry: DetectedPortraitGeometry }> {
  const defaultGeometry: DetectedPortraitGeometry = {
    faceCenterX: 500,
    eyesY: 420,
    headTopY: 130,
    faceTopY: 220,
    chinY: 580,
    faceLeftX: 340,
    faceRightX: 660,
    neckBottomY: 675,
    hasHijab: false,
  };
  try {
    const response = await fetch("/api/photo/detect-face", {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify(params),
    });
    const text = await response.text();
    if (!response.ok || !text || text.trim().startsWith("<")) {
      return { status: "fallback", geometry: defaultGeometry };
    }
    const parsed = JSON.parse(text);
    if (parsed?.geometry) {
      return parsed;
    }
  } catch {
    // Graceful fallback to standard centered passport geometry
  }
  return { status: "fallback", geometry: defaultGeometry };
}

export type PassportPhotoProvider = "artguru" | "openai";
export type ArtguruEnhanceMode = "enhance" | "unblur" | "upscale";
export type ArtguruStage = "full" | "remove_bg_only" | "enhance_only";

export async function enhancePassportPhotoWithArtguru(params: {
  image: string;
  artguruMode?: ArtguruEnhanceMode;
  artguruStage?: ArtguruStage;
  whiteBackground?: boolean;
  enhanceLighting?: boolean;
  skinRetouch?: boolean;
  detailSharpening?: boolean;
  progressPrefix?: string;
  onProgress?: (label: string) => void;
}): Promise<{
  status: string;
  provider: "artguru";
  model: string;
  image: string;
}> {
  const postJsonSafe = async (url: string, body: Record<string, any>) => {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json",
          },
          body: JSON.stringify(body),
        });
      } catch {
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        throw new Error("تعذر الاتصال بخادم معالجة الصور حالياً، يرجى التحقق من الاتصال وإعادة المحاولة.");
      }

      const ct = (response.headers.get("content-type") || "").toLowerCase();
      const rawText = await response.text().catch(() => "");
      const trimmed = rawText.trim();
      const looksLikeHtml = trimmed.startsWith("<") || ct.includes("text/html");

      let parsed: any = null;
      if (trimmed && !looksLikeHtml) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
      }

      if (!response.ok) {
        if (parsed && typeof parsed.error === "string" && parsed.error.trim()) {
          const err: any = new Error(parsed.error);
          if (parsed.missingKey) err.missingKey = true;
          throw err;
        }
        const isTransient = response.status === 502 || response.status === 503 || response.status === 504;
        if ((isTransient || looksLikeHtml) && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 1400));
          continue;
        }
        if (looksLikeHtml) {
          throw new Error(
            "أعاد الخادم صفحة ويب مؤقتاً أثناء استيقاظ الخادم أو انتهاء جلسة المعاينة. يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
          );
        }
        throw new Error(`فشل الاتصال بمحرك Artguru (رمز الحالة ${response.status})، يرجى إعادة المحاولة.`);
      }

      if (parsed && typeof parsed === "object") {
        return parsed;
      }

      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1400));
        continue;
      }

      throw new Error(
        looksLikeHtml
          ? "أعاد الخادم صفحة ويب مؤقتاً أثناء استيقاظ الخادم أو انتهاء جلسة المعاينة. يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
          : "تعذر قراءة استجابة خادم Artguru، يرجى إعادة المحاولة."
      );
    }
    throw new Error("تعذر الاتصال بمحرك Artguru، يرجى إعادة المحاولة.");
  };

  const stepPrefix = params.progressPrefix || "2/3";
  params.onProgress?.(`${stepPrefix} جاري رفع الصورة وإرسالها إلى Artguru...`);
  const startData = await postJsonSafe("/api/photo/artguru/start", {
    image: params.image,
    artguruMode: params.artguruMode || "enhance",
    artguruStage: params.artguruStage || "full",
    whiteBackground: params.whiteBackground ?? true,
    enhanceLighting: params.enhanceLighting ?? true,
    skinRetouch: params.skinRetouch ?? true,
    detailSharpening: params.detailSharpening ?? true,
  });

  if (startData.status === "success" && typeof startData.image === "string" && startData.image.trim()) {
    return {
      status: "success",
      provider: "artguru",
      model: startData.model || "artguru",
      image: startData.image,
    };
  }

  let currentTaskId = String(startData.taskId || "");
  let currentBusinessType = String(startData.businessType || "");
  let currentNextRemoveBg = Boolean(startData.nextRemoveBg);
  let currentSteps: string[] = Array.isArray(startData.executedSteps) ? startData.executedSteps : [];
  let currentStepLabel = String(startData.stepLabel || "تحسين الصورة");

  if (!currentTaskId || !currentBusinessType) {
    throw new Error("تعذر استلام رقم مهمة المعالجة من Artguru، يرجى إعادة المحاولة.");
  }

  const deadline = Date.now() + 95000;
  let pollCount = 0;

  while (Date.now() < deadline) {
    pollCount++;
    params.onProgress?.(
      `${stepPrefix} جاري ${currentStepLabel} عبر Artguru (بدون تغيير الملامح)...`
    );

    await new Promise((r) => setTimeout(r, pollCount === 1 ? 1400 : 1800));

    const pollData = await postJsonSafe("/api/photo/artguru/poll", {
      taskId: currentTaskId,
      businessType: currentBusinessType,
      nextRemoveBg: currentNextRemoveBg,
      executedSteps: currentSteps,
    });

    if (pollData.status === "success" && typeof pollData.image === "string" && pollData.image.trim()) {
      return {
        status: "success",
        provider: "artguru",
        model: pollData.model || "artguru",
        image: pollData.image,
      };
    }

    if (pollData.status === "next_step" && pollData.taskId && pollData.businessType) {
      currentTaskId = String(pollData.taskId);
      currentBusinessType = String(pollData.businessType);
      currentNextRemoveBg = Boolean(pollData.nextRemoveBg);
      currentSteps = Array.isArray(pollData.executedSteps) ? pollData.executedSteps : currentSteps;
      currentStepLabel = String(pollData.stepLabel || "عزل الخلفية البيضاء");
      pollCount = 0;
      continue;
    }
  }

  throw new Error("استغرقت معالجة الصورة عبر Artguru وقتاً أطول من المعتاد، يرجى إعادة المحاولة.");
}

export async function fetchAvailableOpenAiImageModels(): Promise<string[]> {
  try {
    const response = await fetch("/api/photo/openai-models", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return [];
    const data = await response.json().catch(() => ({}));
    return Array.isArray(data?.models) ? data.models.filter((m: any) => typeof m === "string" && m.trim()) : [];
  } catch {
    return [];
  }
}

export async function enhancePassportPhotoWithAI(params: {
  image: string;
  mask?: string;
  preferredProvider: PassportPhotoProvider;
  openAiModel?: string;
  artguruMode?: ArtguruEnhanceMode;
  whiteBackground?: boolean;
  enhanceQuality?: boolean;
  enhanceLighting?: boolean;
  skinRetouch?: boolean;
  detailSharpening?: boolean;
  centerFraming?: boolean;
  suitStyle?: PassportPhotoSuitStyle;
  customClothingNote?: string;
  customOpenAiPrompt?: string;
  allowFallback?: boolean;
  faceLockMode?: boolean;
  attireOnlyMode?: boolean;
  onProgress?: (stageLabel: string) => void;
}): Promise<{
  status: string;
  provider: PassportPhotoProvider;
  model: string;
  usedMask?: boolean;
  image: string;
  fallbackNotice?: string;
}> {
  const { onProgress, ...requestPayload } = params;

  const parseJsonResponse = async (response: Response) => {
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const rawText = await response.text().catch(() => "");
    const trimmed = rawText.trim();
    const looksLikeHtml = trimmed.startsWith("<") || contentType.includes("text/html");
    let parsed: any = null;
    if (trimmed && !looksLikeHtml) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = null;
      }
    }
    return { parsed, looksLikeHtml, trimmed };
  };

  // Step 1: Start background job (returns HTTP 202 + jobId in <100ms — never trips proxy timeouts!)
  let jobId = "";
  const maxStartAttempts = 3;
  for (let attempt = 1; attempt <= maxStartAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetch("/api/photo/enhance-passport/start", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
        },
        body: JSON.stringify(requestPayload),
      });
    } catch {
      if (attempt < maxStartAttempts) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      throw new Error("تعذر الاتصال بخادم معالجة الصور حالياً، يرجى التحقق من الاتصال وإعادة المحاولة.");
    }

    const { parsed, looksLikeHtml } = await parseJsonResponse(response);

    if (!response.ok) {
      if (parsed && typeof parsed.error === "string" && parsed.error.trim()) {
        throw new Error(parsed.error);
      }
      const isTransient = response.status === 502 || response.status === 503 || response.status === 504;
      if ((isTransient || looksLikeHtml) && attempt < maxStartAttempts) {
        await new Promise((r) => setTimeout(r, 1400));
        continue;
      }
      if (looksLikeHtml) {
        throw new Error(
          "أعاد الخادم صفحة ويب (HTML) أثناء بدء المعالجة — قد تكون جلسة المعاينة انتهت. يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
        );
      }
      throw new Error(`فشل بدء معالجة الصورة (رمز الحالة ${response.status})، يرجى إعادة المحاولة.`);
    }

    if (parsed && typeof parsed.jobId === "string" && parsed.jobId.trim()) {
      jobId = parsed.jobId.trim();
      if (typeof parsed.stage === "string" && parsed.stage.trim()) {
        onProgress?.(parsed.stage.trim());
      }
      break;
    }

    if (attempt < maxStartAttempts) {
      await new Promise((r) => setTimeout(r, 1400));
      continue;
    }

    throw new Error(
      looksLikeHtml
        ? "أعاد الخادم صفحة ويب (HTML) أثناء بدء المعالجة — يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
        : "تعذر بدء جلسة معالجة الصورة على الخادم، يرجى إعادة المحاولة."
    );
  }

  if (!jobId) {
    throw new Error("تعذر استلام رقم مهمة معالجة الصورة من الخادم.");
  }

  // Step 2: Poll ultra-lightweight status endpoint every 1.5s until ready (tolerates transient network/proxy hiccups)
  const pollDeadline = Date.now() + 165_000;
  let consecutivePollFailures = 0;
  let readyMeta: {
    provider: PassportPhotoProvider;
    model: string;
    usedMask?: boolean;
    fallbackNotice?: string;
  } | null = null;

  while (Date.now() < pollDeadline) {
    await new Promise((r) => setTimeout(r, 1500));

    let pollResp: Response;
    try {
      pollResp = await fetch(`/api/photo/enhance-passport/status/${encodeURIComponent(jobId)}`, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "Accept": "application/json" },
      });
    } catch {
      consecutivePollFailures++;
      if (consecutivePollFailures >= 6) {
        throw new Error("انقطع الاتصال بالخادم أثناء انتظار نتيجة المعالجة، يرجى إعادة المحاولة.");
      }
      continue;
    }

    const { parsed, looksLikeHtml } = await parseJsonResponse(pollResp);

    if (looksLikeHtml || !parsed) {
      consecutivePollFailures++;
      if (consecutivePollFailures >= 5) {
        throw new Error(
          "أعاد الخادم صفحة ويب مؤقتة أثناء متابعة المعالجة — يرجى تحديث الصفحة (F5) ثم إعادة المحاولة."
        );
      }
      continue;
    }

    consecutivePollFailures = 0;

    if (parsed.status === "error" || !pollResp.ok) {
      throw new Error(
        (typeof parsed.error === "string" && parsed.error.trim()) ||
          "تعذر إتمام معالجة الصورة حالياً، يرجى إعادة المحاولة."
      );
    }

    if (parsed.status === "pending") {
      if (typeof parsed.stage === "string" && parsed.stage.trim()) {
        onProgress?.(parsed.stage.trim());
      }
      continue;
    }

    if (parsed.status === "ready") {
      readyMeta = {
        provider: (parsed.provider as PassportPhotoProvider) || params.preferredProvider,
        model: String(parsed.model || "openai"),
        usedMask: Boolean(parsed.usedMask),
        fallbackNotice: typeof parsed.fallbackNotice === "string" ? parsed.fallbackNotice : undefined,
      };
      break;
    }
  }

  if (!readyMeta) {
    throw new Error("استغرقت معالجة الصورة وقتاً أطول من المعتاد، يرجى إعادة المحاولة.");
  }

  // Step 3: Download processed image directly as binary Blob (33% smaller than base64 JSON, zero truncation)
  onProgress?.("جاري تنزيل الصورة المعالجة عالية الدقة...");
  const blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("تعذر قراءة بيانات الصورة الناتجة."));
      reader.readAsDataURL(blob);
    });

  for (let dlAttempt = 1; dlAttempt <= 3; dlAttempt++) {
    try {
      const resImg = await fetch(`/api/photo/enhance-passport/result/${encodeURIComponent(jobId)}`, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
      });
      const ct = (resImg.headers.get("content-type") || "").toLowerCase();
      if (resImg.ok && ct.startsWith("image/")) {
        const blob = await resImg.blob();
        if (blob.size > 0) {
          const dataUrl = await blobToDataUrl(blob);
          return {
            status: "success",
            provider: readyMeta.provider,
            model: readyMeta.model,
            usedMask: readyMeta.usedMask,
            image: dataUrl,
            fallbackNotice: readyMeta.fallbackNotice,
          };
        }
      }
    } catch {
      // retry cleanly below
    }
    if (dlAttempt < 3) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  throw new Error("تعذر تنزيل الصورة المعالجة من الخادم، يرجى إعادة المحاولة.");
}

export interface VoiceExtractedCustomer {
  arabicName?: string;
  nationalId?: string;
  birthDate?: string;
  phone?: string;
  profession?: string;
  applicantCapacity?: string;
}

export async function parseVoiceCustomerWithAI(params: {
  audio: string; // base64 or data URL
  mimeType: string;
  applicantCapacities?: string[];
  allowMultiple?: boolean;
}): Promise<{
  status: string;
  transcript: string;
  extracted: VoiceExtractedCustomer;
  customers?: VoiceExtractedCustomer[];
}> {
  const response = await fetch("/api/voice/parse-customer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    const errData = await safeReadErrorJson(response);
    throw new Error(errData.error || "تعذر تفريغ التسجيل الصوتي بالذكاء الاصطناعي");
  }
  return safeReadJson(response, "تعذر قراءة استجابة التفريغ الصوتي من الخادم، يرجى إعادة المحاولة");
}

export async function syncPotentialCustomersToGoogleSheets(webhookUrl?: string): Promise<{ status: string; message: string }> {
  const response = await fetch("/api/sheets/webhook/sync-potential-customers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل مزامنة العملاء المحتملين مع جوجل شيت");
  }
  return response.json();
}

export async function importPotentialCustomersFromGoogleSheet(params: {
  sheetUrl?: string;
  sheetName?: string;
  saveUrlToSettings?: boolean;
}): Promise<{
  status: string;
  potentialCustomers: PotentialCustomer[];
  addedCount: number;
  updatedCount: number;
  totalParsed: number;
  skippedConvertedCount: number;
  settings?: AppSettings;
  message: string;
}> {
  const response = await fetch("/api/potential-customers/import-google-sheet", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify(params),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "فشل جلب العملاء المحتملين من جوجل شيت، تأكد من الرابط وصلاحية المشاركة.");
  }
  return data;
}

// Export Potential Customers to Excel-compatible CSV with UTF-8 BOM
export function exportPotentialCustomersToExcel(customers: PotentialCustomer[]) {
  const headers = [
    "م",
    "الاسم بالكامل (عربي)",
    "الاسم بالإنجليزي",
    "الرقم القومي (14 رقم)",
    "تاريخ الميلاد",
    "المهنة / الوظيفة",
    "نوع المستند",
    "رقم الهاتف",
    "صفة مقدم الطلب",
    "تاريخ التسجيل",
    "الحالة",
    "رقم الفاتورة إن وجد",
    "ملاحظات"
  ];

  const rows = customers.map((c, idx) => [
    idx + 1,
    `"${(c.arabicName || "").replace(/"/g, '""')}"`,
    `"${(c.englishName || "").replace(/"/g, '""')}"`,
    `'${c.nationalId || ""}`, // Prefix with single quote so Excel preserves full 14 digits
    `"${c.birthDate || ""}"`,
    `"${(c.profession || "").replace(/"/g, '""')}"`,
    `"${c.documentType === "بطاقة_رقم_قومي" ? "بطاقة رقم قومي" : c.documentType === "شهادة_ميلاد" ? "شهادة ميلاد" : (c.documentType || "يدوي")}"`,
    `"${c.phone || ""}"`,
    `"${c.applicantCapacity || ""}"`,
    `"${c.createdAt || ""}"`,
    `"${c.status || "جديد"}"`,
    `"${c.invoiceId || ""}"`,
    `"${(c.notes || "").replace(/"/g, '""')}"`
  ]);

  const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.join(","))].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const dateStr = new Date().toISOString().split("T")[0];
  link.setAttribute("href", url);
  link.setAttribute("download", `العملاء_المحتملين_مكتب_مزايا_${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// 7. Sync Employees & Access Permissions to Google Sheets Webhook
export async function syncEmployeesToGoogleSheets(webhookUrl?: string): Promise<{
  status: string;
  message: string;
  count?: number;
  savedInSheet?: boolean;
  needsScriptUpdate?: boolean;
  sheetError?: string;
}> {
  const response = await fetch("/api/sheets/webhook/sync-employees", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل مزامنة بيانات الموظفين مع شيت جوجل درايف");
  }
  return response.json();
}

// Pull Employees from Google Sheets Webhook
export async function pullEmployeesFromGoogleSheets(webhookUrl?: string): Promise<{
  status: string;
  message: string;
  employees: Employee[];
  count: number;
}> {
  const response = await fetch("/api/sheets/webhook/pull-employees", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhookUrl }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل استيراد بيانات الموظفين من شيت جوجل درايف");
  }
  return response.json();
}

export interface EmployeesSaveResponse {
  status: string;
  message: string;
  employees: Employee[];
  sheetSynced?: boolean;
  needsScriptUpdate?: boolean;
  sheetError?: string;
}

// Save Employees directly on server with auto-sync to Google Sheets
export async function updateEmployeesOnServer(employees: Employee[]): Promise<EmployeesSaveResponse> {
  const response = await fetch("/api/db/employees", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ employees }),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || "فشل حفظ بيانات الموظفين على الخادم");
  }
  return response.json();
}

export interface MojeebSendPayload {
  to?: string;
  recipientUsername?: string;
  body?: string;
  mediaUrl?: string;
  idempotencyKey?: string;
  correlationId?: string;
  agentId?: string;
  from?: string;
}

export interface MojeebMessageData {
  id: string;
  status: string;
  agent_id?: string;
  to?: string | null;
  recipient_username?: string;
  type?: string;
  created_at?: string;
}

export interface MojeebSendResponse {
  success: boolean;
  status?: string;
  message?: string;
  error?: string;
  code?: string;
  retryAfter?: string | number;
  availablePhones?: string[];
  availableTemplates?: string[];
  availableLanguages?: string[];
  httpStatus?: number;
  data?: MojeebMessageData;
  correlationId?: string;
}

export interface MojeebTemplateButtonInput {
  index: number;
  url_suffix?: string;
  otp_code?: string;
  quick_reply_payload?: string;
  coupon_code?: string;
  action?: Record<string, any>;
}

export interface MojeebTemplateSendPayload {
  to?: string;
  recipientUsername?: string;
  template: {
    name: string;
    language: string;
    parameters?: Record<string, string>;
    header_parameters?: Record<string, string>;
    header_media_url?: string;
    buttons?: MojeebTemplateButtonInput[];
  };
  idempotencyKey?: string;
  correlationId?: string;
  agentId?: string;
  from?: string;
}

export async function sendWhatsAppViaMojeeb(payload: MojeebSendPayload): Promise<MojeebSendResponse> {
  try {
    const response = await fetch("/api/whatsapp/mojeeb/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        success: false,
        error: data.error || "فشل إرسال رسالة الواتساب عبر موقع مجيب (Mojeeb API)",
        code: data.code,
        retryAfter: data.retryAfter,
        availablePhones: data.availablePhones,
        httpStatus: response.status,
        correlationId: data.correlationId,
      };
    }
    return {
      success: true,
      status: data.status,
      message: data.message,
      data: data.data,
      correlationId: data.correlationId,
      httpStatus: response.status,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "تعذر الاتصال بخادم التطبيق لإرسال رسالة الواتساب عبر مجيب.",
      code: "network_error",
    };
  }
}

export async function sendWhatsAppTemplateViaMojeeb(payload: MojeebTemplateSendPayload): Promise<MojeebSendResponse> {
  try {
    const response = await fetch("/api/whatsapp/mojeeb/template", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        success: false,
        error: data.error || "فشل إرسال قالب الواتساب عبر موقع مجيب (Mojeeb API)",
        code: data.code,
        retryAfter: data.retryAfter,
        availablePhones: data.availablePhones,
        availableTemplates: data.availableTemplates,
        availableLanguages: data.availableLanguages,
        httpStatus: response.status,
        correlationId: data.correlationId,
      };
    }
    return {
      success: true,
      status: data.status,
      message: data.message,
      data: data.data,
      correlationId: data.correlationId,
      httpStatus: response.status,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "تعذر الاتصال بخادم التطبيق لإرسال قالب الواتساب عبر مجيب.",
      code: "network_error",
    };
  }
}

export interface MojeebPhotoTemplateSendPayload {
  image: string;
  to: string;
  sendMode?: "template" | "free_media";
  caption?: string;
  templateName?: string;
  templateLanguage?: string;
  parameters?: Record<string, string>;
  buttons?: MojeebTemplateButtonInput[];
  idempotencyKey?: string;
}

export async function sendCustomerPhotoViaMojeebTemplate(
  payload: MojeebPhotoTemplateSendPayload
): Promise<MojeebSendResponse & { photoUrl?: string; sendMode?: "template" | "free_media" }> {
  try {
    const response = await fetch("/api/whatsapp/mojeeb/send-photo-template", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        success: false,
        error: data.error || "فشل إرسال الصورة عبر قالب واتساب مجيب (Mojeeb API).",
        code: data.code,
        retryAfter: data.retryAfter,
        availablePhones: data.availablePhones,
        availableTemplates: data.availableTemplates,
        availableLanguages: data.availableLanguages,
        httpStatus: response.status,
        correlationId: data.correlationId,
        photoUrl: data.photoUrl,
      };
    }
    return {
      success: true,
      status: data.status,
      message: data.message,
      data: data.data,
      correlationId: data.correlationId,
      httpStatus: response.status,
      photoUrl: data.photoUrl,
      sendMode: data.sendMode,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "تعذر الاتصال بخادم التطبيق لإرسال الصورة عبر مجيب.",
      code: "network_error",
    };
  }
}

