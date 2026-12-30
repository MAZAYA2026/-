import React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Globe2,
  GraduationCap,
  Plane,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import {
  CustomerInput,
  PassportCustomerReview,
  PassportEducationProof,
  PassportMilitaryProof,
  PassportMilitaryStatus,
  PassportReviewRulesConfig,
} from "../types";
import {
  ABROAD_BIRTH_PROOF_OPTIONS,
  EDUCATION_QUALIFIED_OPTIONS,
  MILITARY_IN_AGE_PROOFS,
  MILITARY_NOT_REQUIRED_PROOFS,
  evaluatePassportRequirements,
  formatPassportReviewLabels,
  getAutoProfessionForAge,
  getMilitaryYouthRules,
  isQualifiedEducationProof,
  syncPassportReviewForDemographics,
} from "../lib/passportReviewRules";

interface PassportReviewSelectorProps {
  customer: Pick<CustomerInput, "nationalId" | "birthDate" | "profession" | "passportReview">;
  rules: PassportReviewRulesConfig;
  errors?: string[];
  compact?: boolean;
  requireNationalId?: boolean;
  onChange: (
    nextReview: PassportCustomerReview,
    suggestedProfession?: string
  ) => void;
}

export default function PassportReviewSelector({
  customer,
  rules,
  errors = [],
  compact = false,
  requireNationalId = false,
  onChange,
}: PassportReviewSelectorProps) {
  const review: PassportCustomerReview = customer.passportReview || {};
  const evalRes = evaluatePassportRequirements(customer, rules);
  const { demographics } = evalRes;
  const labels = formatPassportReviewLabels(customer, rules);
  const youthRulesList = getMilitaryYouthRules(rules);
  const maxYouthYear =
    youthRulesList[youthRulesList.length - 1]?.birthYear ?? rules.militaryYouthBirthYearTo;
  const currentYear = new Date().getFullYear();
  const cleanNidLen = (customer.nationalId || "").replace(/\D/g, "").length;
  const waitingForNationalId = requireNationalId && !demographics.fromNationalId;

  const emitUpdate = (
    patch: Partial<PassportCustomerReview>,
    ageChanged = false
  ) => {
    const merged: PassportCustomerReview = {
      ...review,
      ...patch,
    };

    const synced = syncPassportReviewForDemographics(
      {
        nationalId: customer.nationalId,
        birthDate: customer.birthDate,
        passportReview: merged,
      },
      rules
    );

    let suggestedProfession: string | undefined = undefined;
    if (ageChanged) {
      const nextEval = evaluatePassportRequirements(
        {
          nationalId: customer.nationalId,
          birthDate: customer.birthDate,
          passportReview: synced,
        },
        rules
      );
      const nextAge = nextEval.demographics.age;
      const autoProf = getAutoProfessionForAge(nextAge, rules);
      if (autoProf) {
        suggestedProfession = autoProf;
      } else if (nextAge !== null && nextAge > rules.studentMaxAge) {
        const curProf = (customer.profession || "").trim();
        if (curProf === "طفل" || curProf === "طالب") {
          suggestedProfession = "";
        }
      }
    }

    onChange(synced, suggestedProfession);
  };

  const handleAgeInputChange = (rawVal: string) => {
    const clean = rawVal.replace(/[^\d]/g, "");
    if (!clean) {
      emitUpdate({ approxAge: null, birthYear: null }, true);
      return;
    }
    const parsedAge = Math.min(120, Math.max(0, parseInt(clean, 10)));
    emitUpdate(
      {
        approxAge: parsedAge,
        birthYear: currentYear - parsedAge,
      },
      true
    );
  };

  const handleBirthYearInputChange = (rawVal: string) => {
    const clean = rawVal.replace(/[^\d]/g, "").slice(0, 4);
    if (!clean) {
      emitUpdate({ birthYear: null, approxAge: null }, true);
      return;
    }
    const num = parseInt(clean, 10);
    if (clean.length === 4 && num >= 1900 && num <= currentYear) {
      const calcAge = Math.max(0, currentYear - num);
      emitUpdate(
        {
          birthYear: num,
          approxAge: calcAge,
        },
        true
      );
    } else {
      // Allow partial typing without jumping approxAge until 4 valid digits are entered
      onChange({
        ...review,
        birthYear: num,
      });
    }
  };

  const handleSelectEducation = (val: PassportEducationProof) => {
    if (isQualifiedEducationProof(val)) {
      emitUpdate({
        educationProof: val,
        travelValidity: "all_countries",
      });
    } else if (!evalRes.isSeniorGuaranteeAge) {
      // Under 50: no choice for Saudi/Jordan only; mandatory 450 EGP guarantee for all countries
      emitUpdate({
        educationProof: "no_qualification",
        travelValidity: "all_countries_guarantee",
      });
    } else {
      emitUpdate({
        educationProof: "no_qualification",
        travelValidity:
          review.travelValidity === "saudi_jordan_only" ||
          review.travelValidity === "all_countries_guarantee"
            ? review.travelValidity
            : "",
      });
    }
  };

  const handleSelectMilitaryStatus = (status: PassportMilitaryStatus) => {
    let nextProof: PassportMilitaryProof = "";
    if (status === review.militaryStatus) {
      nextProof = review.militaryProof || "";
    }
    emitUpdate({
      militaryStatus: status,
      militaryProof: status === "youth_travel_permit" ? "" : nextProof,
    });
  };

  const ageDisplayValue =
    review.approxAge !== null && review.approxAge !== undefined
      ? String(review.approxAge)
      : demographics.age !== null
        ? String(demographics.age)
        : "";

  const birthYearDisplayValue =
    review.birthYear !== null && review.birthYear !== undefined
      ? String(review.birthYear)
      : demographics.birthYear !== null
        ? String(demographics.birthYear)
        : "";

  const hasError = errors.length > 0;

  return (
    <div
      dir="rtl"
      className={`rounded-2xl border-2 transition-colors ${
        hasError
          ? "border-rose-400 bg-rose-50/35"
          : labels.isComplete
            ? "border-emerald-300 bg-emerald-50/20"
            : "border-amber-300 bg-amber-50/25"
      } ${compact ? "p-3.5 space-y-3" : "p-4 sm:p-5 space-y-4"}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
        <div className="flex items-center gap-2">
          <ShieldCheck
            className={`w-5 h-5 shrink-0 ${
              labels.isComplete ? "text-emerald-600" : "text-amber-600"
            }`}
          />
          <div>
            <h4 className="text-sm sm:text-base font-black text-slate-950 leading-tight">
              مراجعة مستندات الجواز والموقف القانوني للعميل (إلزامي)
            </h4>
            <p className="text-[11px] font-bold text-slate-600">
              لتأكيد استيفاء أوراق التعليم، صلاحية السفر، مواليد الخارج ({rules.abroadGovCode})، وموقف التجنيد حسب السن والنوع
            </p>
          </div>
        </div>

        <span
          className={`px-2.5 py-1 rounded-lg text-xs font-black border whitespace-nowrap ${
            waitingForNationalId
              ? "bg-indigo-100 text-indigo-950 border-indigo-300"
              : labels.isComplete
                ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                : "bg-amber-100 text-amber-950 border-amber-300"
          }`}
        >
          {waitingForNationalId
            ? cleanNidLen === 14
              ? "الرقم القومي غير صحيح"
              : cleanNidLen > 0
                ? `متبقي ${14 - cleanNidLen} أرقام من الرقم القومي`
                : "بانتظار كتابة الرقم القومي (14 رقماً)"
            : labels.isComplete
              ? "✓ مكتملة ومراجعة"
              : "يرجى استكمال الاختيارات"}
        </span>
      </div>

      {/* Demographics Strip: Wait for mandatory NID, Auto from 14-digit NID, OR manual fallback (legacy A5) */}
      {waitingForNationalId ? (
        <div className="bg-white border-2 border-dashed border-indigo-300 rounded-xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm font-bold text-slate-800">
            <UserCheck className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-black text-slate-950">
                اكتب الرقم القومي (14 رقماً) بالأعلى لعرض نتيجة مراجعة المستندات تلقائياً
              </div>
              <div className="text-xs text-slate-600">
                سيتم استخراج السن والنوع وسنة الميلاد وكود المحافظة ({rules.abroadGovCode}) وضبط المهنة التلقائية وعرض الأسئلة المطلوبة فقط لهذا العميل.
              </div>
            </div>
          </div>
          {cleanNidLen === 14 && (
            <span className="px-2.5 py-1 rounded-lg bg-rose-100 border border-rose-300 text-rose-800 text-xs font-black whitespace-nowrap">
              تحقق من صحة أول 7 أرقام بالرقم القومي
            </span>
          )}
        </div>
      ) : demographics.fromNationalId ? (
        <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-600 flex items-center gap-1">
              <UserCheck className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>مستخرج تلقائياً من الرقم القومي:</span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-950 font-black">
              النوع: {demographics.gender === "male" ? "ذكر" : "أنثى"}
            </span>
            {demographics.age !== null && (
              <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-black">
                السن: {demographics.age === 0 ? "أقل من سنة (طفل)" : `${demographics.age} سنة`}
              </span>
            )}
            {demographics.birthYear !== null && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-300 text-slate-900 font-mono font-black">
                مواليد {demographics.birthYear}
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded-md border font-black ${
                demographics.isBornAbroad
                  ? "bg-amber-100 border-amber-400 text-amber-950"
                  : "bg-slate-50 border-slate-200 text-slate-700"
              }`}
            >
              كود المحافظة: {demographics.govCode}
              {demographics.isBornAbroad ? " (مواليد الخارج)" : " (داخل مصر)"}
            </span>
          </div>

          {evalRes.autoProfession && (
            <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 font-black">
              المهنة التلقائية: {evalRes.autoProfession}
            </span>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          {/* Gender */}
          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-900 block">
              النوع <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "male", label: "ذكر" },
                  { id: "female", label: "أنثى" },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => emitUpdate({ gender: g.id })}
                  className={`py-2 px-2 rounded-lg text-xs font-black border-2 transition-all cursor-pointer ${
                    demographics.gender === g.id
                      ? g.id === "male"
                        ? "bg-blue-600 text-white border-blue-600 shadow-2xs"
                        : "bg-pink-600 text-white border-pink-600 shadow-2xs"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {/* Age in years */}
          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-900 flex items-center justify-between gap-1">
              <span>
                السن (بالسنوات) <span className="text-rose-500">*</span>
              </span>
              <span className="text-[10px] font-bold text-slate-500">0 = رضيع</span>
            </label>
            <input
              type="number"
              min={0}
              max={120}
              value={ageDisplayValue}
              onChange={(e) => handleAgeInputChange(e.target.value)}
              placeholder="مثال: 25 أو 0"
              className="w-full bg-slate-50 focus:bg-white border-2 border-slate-300 focus:border-indigo-500 rounded-lg px-3 py-1.5 text-sm font-mono font-black text-slate-950 outline-hidden"
            />
          </div>

          {/* Or Birth Year */}
          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-900 flex items-center justify-between gap-1">
              <span>أو سنة الميلاد</span>
              <span className="text-[10px] font-bold text-slate-500">مثال: 2009</span>
            </label>
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              maxLength={4}
              value={birthYearDisplayValue}
              onChange={(e) => handleBirthYearInputChange(e.target.value)}
              placeholder="YYYY"
              className="w-full bg-slate-50 focus:bg-white border-2 border-slate-300 focus:border-indigo-500 rounded-lg px-3 py-1.5 text-sm font-mono font-black text-slate-950 text-center outline-hidden"
            />
          </div>

          {/* Born Abroad 88 */}
          <div className="space-y-1">
            <label className="text-xs font-extrabold text-slate-900 block">
              مواليد الخارج (كود {rules.abroadGovCode})؟
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => emitUpdate({ bornAbroad: false })}
                className={`py-2 px-2 rounded-lg text-xs font-black border-2 transition-all cursor-pointer ${
                  !demographics.isBornAbroad
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                لا (داخل مصر)
              </button>
              <button
                type="button"
                onClick={() => emitUpdate({ bornAbroad: true })}
                className={`py-2 px-2 rounded-lg text-xs font-black border-2 transition-all cursor-pointer ${
                  demographics.isBornAbroad
                    ? "bg-amber-600 text-white border-amber-600 shadow-2xs"
                    : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-amber-50"
                }`}
              >
                نعم ({rules.abroadGovCode})
              </button>
            </div>
          </div>

          {/* Live Auto-Profession Notice */}
          {demographics.age !== null && (
            <div className="sm:col-span-2 lg:col-span-4 text-[11px] font-bold flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
              {demographics.age <= rules.childMaxAge ? (
                <span className="text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md">
                  سن طفل (من يوم إلى {rules.childMaxAge} سنوات) ← تم ضبط المهنة تلقائياً: «طفل»
                </span>
              ) : demographics.age >= rules.studentMinAge &&
                demographics.age <= rules.studentMaxAge ? (
                <span className="text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-md">
                  سن طالب (من {rules.studentMinAge} إلى {rules.studentMaxAge} سنة) ← تم ضبط المهنة تلقائياً: «طالب»
                </span>
              ) : (
                <span className="text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded-md">
                  أكبر من {rules.studentMaxAge} سنة ← تُكتب المهنة يدوياً بخانة المهنة + يلزم اختيار إثبات التعليم أدناه
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* SECTION 1 & 2: Education Proof & Travel Validity */}
      {!waitingForNationalId && (
        <>
      {demographics.age !== null && !evalRes.needsEducationCheck && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-extrabold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <GraduationCap className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              إثبات التعليم: غير مطلوب للسن أقل من {rules.educationMinAge} سنة (
              {demographics.age <= rules.childMaxAge ? "طفل" : "طالب"})
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-300 text-emerald-900">
            صلاحية السفر: صالح لجميع الدول ✓
          </span>
        </div>
      )}

      {evalRes.needsEducationCheck && (
        <div className="bg-white border border-indigo-200 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs sm:text-sm font-black text-slate-950 flex items-center gap-1.5">
              <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>
                1. إثبات التعليم والمؤهل (للذكور والإناث من سن {rules.educationMinAge} سنة فأكثر){" "}
                <span className="text-rose-500">*</span>
              </span>
            </div>
            {isQualifiedEducationProof(review.educationProof) && (
              <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-black flex items-center gap-1">
                <Plane className="w-3.5 h-3.5" />
                <span>صالح لجميع الدول ✓</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {EDUCATION_QUALIFIED_OPTIONS.map((opt) => {
              const active = review.educationProof === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectEducation(opt.value)}
                  className={`px-3 py-2.5 rounded-xl text-xs font-extrabold border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    active
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                      : "bg-slate-50 text-slate-800 border-slate-200 hover:bg-indigo-50/70 hover:border-indigo-300"
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => handleSelectEducation("no_qualification")}
              className={`px-3 py-2.5 rounded-xl text-xs font-extrabold border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                review.educationProof === "no_qualification"
                  ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                  : "bg-amber-50/60 text-amber-950 border-amber-300 hover:bg-amber-100/70"
              }`}
            >
              <span>
                {evalRes.isSeniorGuaranteeAge
                  ? `بدون مؤهل (السعودية والأردن أو ضمان ${rules.guaranteeAmountEgp} ج.م)`
                  : `بدون مؤهل (دفع ضمان مالي ${rules.guaranteeAmountEgp} ج.م)`}
              </span>
              {review.educationProof === "no_qualification" && (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
            </button>
          </div>

          {/* 2. Travel Validity Choice when No Qualification */}
          {review.educationProof === "no_qualification" &&
            (evalRes.isSeniorGuaranteeAge ? (
              <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
                    <Plane className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      2. إثبات صلاحية السفر (تخيير العميل — سن {rules.seniorGuaranteeMinAge} سنة فأكثر){" "}
                      <span className="text-rose-600">*</span>
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-amber-200 text-amber-950 text-[11px] font-black">
                    السن {rules.seniorGuaranteeMinAge} سنة فأكثر — خيّر العميل قبل الإصدار
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => emitUpdate({ travelValidity: "saudi_jordan_only" })}
                    className={`p-3 rounded-xl border-2 text-right transition-all cursor-pointer ${
                      review.travelValidity === "saudi_jordan_only"
                        ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                        : "bg-white text-slate-900 border-amber-300 hover:bg-amber-100/60"
                    }`}
                  >
                    <div className="text-xs sm:text-sm font-black flex items-center justify-between gap-2">
                      <span>السماح بالسفر للسعودية والأردن فقط</span>
                      {review.travelValidity === "saudi_jordan_only" && (
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-amber-400" />
                      )}
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 font-bold ${
                        review.travelValidity === "saudi_jordan_only"
                          ? "text-slate-300"
                          : "text-slate-600"
                      }`}
                    >
                      بدون دفع ضمان مالي (جواز مقيد للسعودية والأردن)
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => emitUpdate({ travelValidity: "all_countries_guarantee" })}
                    className={`p-3 rounded-xl border-2 text-right transition-all cursor-pointer ${
                      review.travelValidity === "all_countries_guarantee"
                        ? "bg-emerald-700 text-white border-emerald-700 shadow-xs"
                        : "bg-white text-slate-900 border-emerald-300 hover:bg-emerald-50"
                    }`}
                  >
                    <div className="text-xs sm:text-sm font-black flex items-center justify-between gap-2">
                      <span>
                        دفع ضمان مالي {rules.guaranteeAmountEgp} ج.م — صالح لجميع الدول
                      </span>
                      {review.travelValidity === "all_countries_guarantee" && (
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-200" />
                      )}
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 font-bold ${
                        review.travelValidity === "all_countries_guarantee"
                          ? "text-emerald-100"
                          : "text-emerald-800"
                      }`}
                    >
                      يُرفق إيصال الضمان المالي ({rules.guaranteeAmountEgp} ج.م) لفتح جميع الدول
                    </div>
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50/75 p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-black text-emerald-950 flex items-center gap-1.5">
                    <Plane className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      دفع ضمان مالي / غرامة {rules.guaranteeAmountEgp} ج.م — صالح لجميع الدول ✓
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-300 text-emerald-900 text-[11px] font-black">
                    السن أقل من {rules.seniorGuaranteeMinAge} سنة (إلزامي)
                  </span>
                </div>
                <p className="text-[11px] font-bold text-emerald-900 leading-relaxed">
                  خيار «السعودية والأردن فقط» متاح فقط بداية من سن {rules.seniorGuaranteeMinAge} سنة فأكثر؛ وللسن الأقل لا يُخيَّر العميل ويلزم إرفاق أحد بدائل إثبات التعليم أعلاه أو دفع ضمان مالي {rules.guaranteeAmountEgp} ج.م.
                </p>
              </div>
            ))}
        </div>
      )}

      {/* SECTION 3: Born Abroad (88) Proof — ALL AGES, Males & Females */}
      {evalRes.needsAbroadBirthProof && (
        <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-3.5 space-y-2.5">
          <div className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
            <Globe2 className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              إثبات دولة الميلاد لمواليد الخارج (كود {rules.abroadGovCode} — لجميع الأعمار){" "}
              <span className="text-rose-600">*</span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {ABROAD_BIRTH_PROOF_OPTIONS.map((opt) => {
              const active = review.abroadBirthProof === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => emitUpdate({ abroadBirthProof: opt.value })}
                  className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    active
                      ? "bg-amber-700 text-white border-amber-700 shadow-xs"
                      : "bg-white text-amber-950 border-amber-300 hover:bg-amber-100/70"
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 4: Military Conscription Proof — MALES ONLY (19..84 or 2008..2014; younger has no military status) */}
      {evalRes.isBelowMilitaryCohort && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-extrabold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              الموقف من التجنيد: لا يوجد موقف تجنيد (العميل أصغر سناً من مواليد {maxYouthYear})
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-300 text-emerald-900">
            لا يلزم مستند تجنيد ✓
          </span>
        </div>
      )}

      {evalRes.needsMilitaryCheck && (
        <div className="bg-white border-2 border-sky-300 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs sm:text-sm font-black text-sky-950 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
              <span>
                إثبات الموقف من التجنيد (للذكور من {rules.militaryMinAge} إلى{" "}
                {rules.militaryMaxAge} سنة أو مواليد جدول السفر){" "}
                <span className="text-rose-600">*</span>
              </span>
            </div>
            {evalRes.isYouthMilitaryCohort && evalRes.matchedYouthRule && (
              <span className="px-2.5 py-0.5 rounded-md bg-indigo-100 border border-indigo-300 text-indigo-950 text-[11px] font-black">
                مواليد {evalRes.matchedYouthRule.birthYear} ← يسمح له بالسفر حتى{" "}
                {evalRes.matchedYouthRule.travelUntilDate}
              </span>
            )}
          </div>

          {/* Main Military Status Options */}
          <div
            className={`grid grid-cols-1 ${
              evalRes.isYouthMilitaryCohort && evalRes.matchedYouthRule
                ? "md:grid-cols-3"
                : "md:grid-cols-2"
            } gap-2`}
          >
            <button
              type="button"
              onClick={() => handleSelectMilitaryStatus("in_conscription_age")}
              className={`px-3 py-2.5 rounded-xl text-xs font-black border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                review.militaryStatus === "in_conscription_age"
                  ? "bg-sky-700 text-white border-sky-700 shadow-xs"
                  : "bg-slate-50 text-slate-900 border-slate-200 hover:bg-sky-50 hover:border-sky-300"
              }`}
            >
              <span>في سن التجنيد</span>
              {review.militaryStatus === "in_conscription_age" && (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSelectMilitaryStatus("not_required")}
              className={`px-3 py-2.5 rounded-xl text-xs font-black border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                review.militaryStatus === "not_required"
                  ? "bg-emerald-700 text-white border-emerald-700 shadow-xs"
                  : "bg-slate-50 text-slate-900 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300"
              }`}
            >
              <span>غير مطلوب للتجنيد</span>
              {review.militaryStatus === "not_required" && (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
            </button>

            {evalRes.isYouthMilitaryCohort && evalRes.matchedYouthRule && (
              <button
                type="button"
                onClick={() => handleSelectMilitaryStatus("youth_travel_permit")}
                className={`px-3 py-2.5 rounded-xl text-xs font-black border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                  review.militaryStatus === "youth_travel_permit"
                    ? "bg-indigo-700 text-white border-indigo-700 shadow-xs"
                    : "bg-indigo-50 text-indigo-950 border-indigo-400 hover:bg-indigo-100"
                }`}
              >
                <span className="leading-snug">
                  مواليد {evalRes.matchedYouthRule.birthYear}: يسمح له بالسفر حتى{" "}
                  {evalRes.matchedYouthRule.travelUntilDate}
                </span>
                {review.militaryStatus === "youth_travel_permit" && (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
              </button>
            )}
          </div>

          {/* Sub-proof options when "في سن التجنيد" */}
          {review.militaryStatus === "in_conscription_age" && (
            <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-black text-sky-950">
                بموجب أي مستند (في سن التجنيد)؟ <span className="text-rose-600">*</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {MILITARY_IN_AGE_PROOFS.map((p) => {
                  const active = review.militaryProof === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => emitUpdate({ militaryProof: p.value })}
                      className={`px-3 py-2 rounded-xl text-xs font-extrabold border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                        active
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-800 border-sky-200 hover:bg-sky-100/60"
                      }`}
                    >
                      <span>{p.label}</span>
                      {active && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-sky-300" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sub-proof options when "غير مطلوب للتجنيد" */}
          {review.militaryStatus === "not_required" && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-black text-emerald-950">
                بموجب أي مستند (غير مطلوب للتجنيد)؟ <span className="text-rose-600">*</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {MILITARY_NOT_REQUIRED_PROOFS.map((p) => {
                  const active = review.militaryProof === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => emitUpdate({ militaryProof: p.value })}
                      className={`px-3 py-2 rounded-xl text-xs font-extrabold border-2 text-right transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                        active
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-slate-800 border-emerald-200 hover:bg-emerald-100/60"
                      }`}
                    >
                      <span>{p.label}</span>
                      {active && (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {review.militaryStatus === "youth_travel_permit" && evalRes.matchedYouthRule && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-3.5 py-2 text-xs font-black text-indigo-950">
              العبارة المعتمدة للموقف التجنيدي: «يسمح له بالسفر حتى{" "}
              {evalRes.matchedYouthRule.travelUntilDate}» (مواليد{" "}
              {evalRes.matchedYouthRule.birthYear})
            </div>
          )}
        </div>
      )}
        </>
      )}

      {/* Compact Live Review Summary Strip */}
      {!waitingForNationalId && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] font-bold">
          <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500 font-bold">إثبات التعليم</div>
            <div className="text-slate-950 font-black truncate" title={labels.educationLabel}>
              {labels.educationLabel}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500 font-bold">صلاحية السفر</div>
            <div className="text-slate-950 font-black truncate" title={labels.travelValidityLabel}>
              {labels.travelValidityLabel}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500 font-bold">
              مواليد الخارج ({rules.abroadGovCode})
            </div>
            <div className="text-slate-950 font-black truncate" title={labels.abroadBirthLabel}>
              {labels.abroadBirthLabel}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
            <div className="text-[10px] text-slate-500 font-bold">الموقف من التجنيد</div>
            <div className="text-slate-950 font-black truncate" title={labels.militaryLabel}>
              {labels.militaryLabel}
            </div>
          </div>
        </div>
      )}

      {/* Validation Errors */}
      {errors.length > 0 && (
        <div className="bg-rose-50 border border-rose-300 rounded-xl p-3 space-y-1">
          {errors.map((err, i) => (
            <p key={i} className="text-xs font-extrabold text-rose-700 flex items-start gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{err}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
