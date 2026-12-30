import React, { useState, useEffect, useMemo } from "react";
import {
  X,
  MessageCircle,
  Send,
  Phone,
  User,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileText,
  Settings,
  Sparkles,
  Copy,
  Check,
} from "lucide-react";
import { AppSettings, Employee } from "../types";
import {
  normalizePhoneToE164,
  generateFirstContactWhatsAppMessage,
  buildFirstContactTemplateVariables,
  resolveMojeebTemplatePayload,
  dispatchWhatsAppViaMojeebSmart,
} from "../lib/whatsapp";

export interface FirstContactPreset {
  customerName?: string;
  phone?: string;
  topic?: string;
}

interface FirstContactWhatsAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  activeEmployee?: Employee | null;
  preset?: FirstContactPreset | null;
  onOpenSettings?: () => void;
}

const QUICK_TOPICS: string[] = [
  "متابعة طلبكم ومعاملاتكم بالمكتب",
  "استكمال الأوراق المطلوبة للمعاملة",
  "متابعة استخراج جواز السفر",
  "تأكيد بيانات وموعد الاستلام",
  "الرد على استفساركم بخصوص خدماتنا",
];

export default function FirstContactWhatsAppModal({
  isOpen,
  onClose,
  settings,
  activeEmployee,
  preset,
  onOpenSettings,
}: FirstContactWhatsAppModalProps) {
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [topic, setTopic] = useState(QUICK_TOPICS[0]);
  const [customMessage, setCustomMessage] = useState("");
  const [isMessageEdited, setIsMessageEdited] = useState(false);
  const [sending, setSending] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCustomerName(preset?.customerName || "");
      setPhone(preset?.phone || "");
      setTopic(preset?.topic || QUICK_TOPICS[0]);
      setIsMessageEdited(false);
      setFeedback(null);
      setCopiedText(false);
    }
  }, [isOpen, preset]);

  const generatedMessage = useMemo(
    () =>
      generateFirstContactWhatsAppMessage({
        customerName,
        topic,
        employeeName: activeEmployee?.name,
        settings,
      }),
    [customerName, topic, activeEmployee?.name, settings]
  );

  useEffect(() => {
    if (!isMessageEdited) {
      setCustomMessage(generatedMessage);
    }
  }, [generatedMessage, isMessageEdited]);

  const normalizedPhone = useMemo(() => normalizePhoneToE164(phone), [phone]);

  const firstContactTemplateCfg = settings.mojeebTemplates?.firstContact;
  const isApprovedTemplateActive = Boolean(
    firstContactTemplateCfg?.enabled &&
      firstContactTemplateCfg?.name?.trim() &&
      firstContactTemplateCfg?.language?.trim()
  );

  const templateVariables = useMemo(
    () =>
      buildFirstContactTemplateVariables({
        customerName,
        topic,
        employeeName: activeEmployee?.name,
        settings,
        fullMessage: customMessage || generatedMessage,
      }),
    [customerName, topic, activeEmployee?.name, settings, customMessage, generatedMessage]
  );

  const resolvedTemplatePreview = useMemo(() => {
    if (!isApprovedTemplateActive || !firstContactTemplateCfg) return null;
    return resolveMojeebTemplatePayload(firstContactTemplateCfg, templateVariables);
  }, [isApprovedTemplateActive, firstContactTemplateCfg, templateVariables]);

  if (!isOpen) return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;

    const cleanPhone = phone.trim();
    if (!cleanPhone || !normalizedPhone) {
      setFeedback({
        type: "error",
        text: "يرجى إدخال رقم هاتف العميل بشكل صحيح (مثال: 01012345678 أو +201012345678).",
      });
      return;
    }

    const bodyToSend = (customMessage || generatedMessage).trim();
    if (!isApprovedTemplateActive && !bodyToSend) {
      setFeedback({
        type: "error",
        text: "يرجى كتابة نص الرسالة قبل الإرسال.",
      });
      return;
    }

    setSending(true);
    setFeedback(null);
    try {
      const result = await dispatchWhatsAppViaMojeebSmart({
        scenario: "firstContact",
        settings,
        to: cleanPhone,
        freeTextBody: bodyToSend,
        variables: templateVariables,
        idempotencyKey: `first-contact-${normalizedPhone.replace(/\D/g, "")}-${Math.floor(Date.now() / 5000)}`,
      });

      if (!result.success) {
        setFeedback({
          type: "error",
          text:
            result.error ||
            "تعذر إرسال رسالة بدء المحادثة عبر مجيب API. تأكد من تفعيل قالب أول مرة أو صلاحية الاتصال.",
        });
        return;
      }

      const msgIdText = result.data?.id ? ` (مرجع: ${result.data.id})` : "";
      const modeLabel =
        result.dispatchMode === "template"
          ? `قالب ميتا المعتمد «${result.templateName}»`
          : "رسالة نصية عبر مجيب";

      setFeedback({
        type: "success",
        text: `تم إرسال رسالة بدء المحادثة للعميل ${customerName.trim() || normalizedPhone} بنجاح عبر ${modeLabel}${msgIdText}.`,
      });
    } catch (err: any) {
      setFeedback({
        type: "error",
        text: err?.message || "حدث خطأ غير متوقع أثناء الإرسال.",
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs font-cairo"
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-linear-to-r from-emerald-900 via-teal-900 to-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-emerald-500/20 rounded-xl border border-emerald-400/30 text-emerald-300 shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold flex flex-wrap items-center gap-2">
                <span>مراسلة العميل لأول مرة (بدء محادثة)</span>
              </h2>
              <p className="text-xs text-slate-200/90">
                أرسل رسالة ترحيب أولى لفتح محادثة واتساب مع العميل حتى لو لم يراسلك من قبل
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSend} className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Active Dispatch Mode Banner */}
          {isApprovedTemplateActive && firstContactTemplateCfg ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-xs text-emerald-950 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold flex items-center gap-1.5 text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>قالب ميتا المعتمد لأول مرة مفعّل وجاهز للإرسال</span>
                </span>
                <span className="font-mono text-[11px] font-bold bg-white border border-emerald-200 text-emerald-800 px-2 py-0.5 rounded-lg" dir="ltr">
                  {firstContactTemplateCfg.name} ({firstContactTemplateCfg.language})
                </span>
              </div>
              <p className="text-[11px] text-emerald-800 leading-relaxed">
                سيتم الإرسال عبر <strong>قالب واتساب المعتمد</strong> (يصل للعميل لأول مرة وخارج نافذة الـ 24 ساعة ليبدأ المحادثة معك فوراً).
              </p>
            </div>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="font-extrabold flex items-center gap-1.5 text-amber-900">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>لم يتم ربط اسم قالب ميتا المعتمد لـ «مراسلة أول مرة» بعد</span>
                </div>
                <p className="text-[11px] text-amber-800 leading-relaxed">
                  سيتم الإرسال حالياً بالنص المجهّز أدناه. لضمان وصول الرسالة للعملاء الجدد خارج نافذة الـ 24 ساعة، فعّل قالب <strong>«مراسلة أول مرة (بدء محادثة)»</strong> من إعدادات النظام.
                </p>
              </div>
              {onOpenSettings && activeEmployee?.role === "admin" && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                  className="px-3 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>ضبط القالب الآن</span>
                </button>
              )}
            </div>
          )}

          {/* Customer Name & Phone */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-emerald-600" />
                <span>رقم هاتف العميل (واتساب) *</span>
              </label>
              <input
                type="tel"
                required
                dir="ltr"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setFeedback(null);
                }}
                placeholder="01012345678 أو +201012345678"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
              {normalizedPhone && (
                <div className="text-[10px] text-emerald-700 font-mono font-bold" dir="ltr">
                  E.164: {normalizedPhone}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-indigo-600" />
                <span>اسم العميل (اختياري)</span>
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setFeedback(null);
                }}
                placeholder="مثال: أحمد محمد علي"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Topic / Reason for starting conversation */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>موضوع بدء المحادثة (يُدرج تلقائياً في القالب):</span>
            </label>
            <input
              type="text"
              value={topic}
              onChange={(e) => {
                setTopic(e.target.value);
                setFeedback(null);
              }}
              placeholder="مثال: استكمال الأوراق المطلوبة لجواز السفر..."
              className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
            />
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TOPICS.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setTopic(item);
                    setIsMessageEdited(false);
                  }}
                  className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                    topic === item
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-200"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          {/* Resolved Meta Template Variables Preview (when approved template is enabled) */}
          {resolvedTemplatePreview && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2">
              <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-emerald-600" />
                <span>معاينة المتغيّرات التي ستُرسل في القالب المعتمد:</span>
              </div>
              {resolvedTemplatePreview.parameters &&
              Object.keys(resolvedTemplatePreview.parameters).length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {Object.entries(resolvedTemplatePreview.parameters).map(([k, v]) => (
                    <div
                      key={k}
                      className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs flex items-start gap-2"
                    >
                      <span className="font-mono font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded shrink-0">
                        {`{{${k}}}`}
                      </span>
                      <span className="font-bold text-slate-800 break-words">{v}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  هذا القالب لا يحتوي على متغيّرات ديناميكية — سيُرسل بنصه المعتمد مباشرة.
                </p>
              )}
            </div>
          )}

          {/* Message Preview / Editable Fallback Text */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">
                {isApprovedTemplateActive
                  ? "نص المعاينة المرجعي (يُستخدم أيضاً كمتغيّر {الرسالة_الكاملة}):"
                  : "نص رسالة بدء المحادثة (قابل للتعديل قبل الإرسال):"}
              </label>
              <div className="flex items-center gap-1.5">
                {isMessageEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMessageEdited(false);
                      setCustomMessage(generatedMessage);
                    }}
                    className="text-[11px] font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-lg cursor-pointer"
                  >
                    استعادة القالب
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(customMessage || generatedMessage);
                    setCopiedText(true);
                    setTimeout(() => setCopiedText(false), 2000);
                  }}
                  className="text-[11px] font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  {copiedText ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span>تم النسخ</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>نسخ النص</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <textarea
              rows={5}
              value={customMessage}
              onChange={(e) => {
                setCustomMessage(e.target.value);
                setIsMessageEdited(true);
              }}
              className="w-full bg-slate-50 border border-slate-300 rounded-2xl p-3.5 text-xs font-bold text-slate-800 leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Feedback Message */}
          {feedback && (
            <div
              className={`rounded-2xl p-3.5 border text-xs font-bold flex items-start gap-2 ${
                feedback.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-rose-50 border-rose-200 text-rose-900"
              }`}
            >
              {feedback.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{feedback.text}</span>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold cursor-pointer"
            >
              إغلاق
            </button>

            <button
              type="submit"
              disabled={sending || !phone.trim()}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-md cursor-pointer transition-all"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري إرسال رسالة بدء المحادثة...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>
                    {isApprovedTemplateActive
                      ? "إرسال قالب بدء المحادثة (أول مرة)"
                      : "إرسال رسالة بدء المحادثة الآن"}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
