import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
  formatArabicAgeYearsMonths,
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

type ReviewSectionKey = "education" | "abroad" | "military";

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
  const waitingForNationalId = requireNationalId && !demographics.fromNationalId;

  // Track which already-answered section the employee manually re-opened for editing
  const [manuallyOpenSection, setManuallyOpenSection] = useState<ReviewSectionKey | null>(null);
  const abroadSectionRef = useRef<HTMLDivElement | null>(null);
  const militarySectionRef = useRef<HTMLDivElement | null>(null);

  // Reset manual section toggle when switching to a different National ID
  useEffect(() => {
    setManuallyOpenSection(null);
  }, [customer.nationalId]);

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

  // Completion flags per section — every answered row auto-collapses to reduce employee distraction
  const isEducationAnswered =
    !evalRes.needsEducationCheck ||
    isQualifiedEducationProof(review.educationProof) ||
    (review.educationProof === "no_qualification" &&
      (!evalRes.isSeniorGuaranteeAge ||
        review.travelValidity === "saudi_jordan_only" ||
        review.travelValidity === "all_countries_guarantee"));

  const isAbroadAnswered =
    !evalRes.needsAbroadBirthProof ||
    review.abroadBirthProof === "birth_certificate" ||
    review.abroadBirthProof === "previous_passport";

  const isMilitaryAnswered =
    !evalRes.needsMilitaryCheck ||
    (evalRes.isYouthMilitaryCohort && review.militaryStatus === "youth_travel_permit") ||
    (review.militaryStatus === "in_conscription_age" &&
      (review.militaryProof === "interior_cert" ||
        review.militaryProof === "defense_cert" ||
        review.militaryProof === "student_enrollment")) ||
    (review.militaryStatus === "not_required" &&
      (review.militaryProof === "interior_cert" ||
        review.militaryProof === "defense_cert" ||
        review.militaryProof === "egyptian_passport"));

  // Sequential focus flow: after finishing Financial Guarantee (education), auto-collapse it and smoothly advance to Born Abroad (88) or Military if applicable
  const focusNextPendingReviewSection = (afterSection: ReviewSectionKey) => {
    setManuallyOpenSection(null);
    window.setTimeout(() => {
      if (afterSection === "education") {
        if (evalRes.needsAbroadBirthProof && !isAbroadAnswered) {
          abroadSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
          return;
        }
        if (evalRes.needsMilitaryCheck) {
          // If youth cohort auto-filled, keep it visible or scroll straight to military section
          militarySectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      } else if (afterSection === "abroad") {
        if (evalRes.needsMilitaryCheck) {
          militarySectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      }
    }, 60);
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
      focusNextPendingReviewSection("education");
    } else if (!evalRes.isSeniorGuaranteeAge) {
      // Under 50: no choice for Saudi/Jordan only; mandatory 450 EGP guarantee for all countries
      emitUpdate({
        educationProof: "no_qualification",
        travelValidity: "all_countries_guarantee",
      });
      focusNextPendingReviewSection("education");
    } else {
      const nextTravelValidity =
        review.travelValidity === "saudi_jordan_only" ||
        review.travelValidity === "all_countries_guarantee"
          ? review.travelValidity
          : "";
      emitUpdate({
        educationProof: "no_qualification",
        travelValidity: nextTravelValidity,
      });
      // Stay open until travelValidity choice is picked for 50+
      setManuallyOpenSection("education");
    }
  };

  const handleSelectSeniorTravelValidity = (val: "saudi_jordan_only" | "all_countries_guarantee") => {
    emitUpdate({ travelValidity: val });
    focusNextPendingReviewSection("education");
  };

  const handleSelectAbroadProof = (val: "birth_certificate" | "previous_passport") => {
    emitUpdate({ abroadBirthProof: val });
    focusNextPendingReviewSection("abroad");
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
    if (status === "youth_travel_permit") {
      setManuallyOpenSection(null);
    } else {
      // Keep open until sub-proof is chosen
      setManuallyOpenSection("military");
    }
  };

  const handleSelectMilitaryProof = (proof: PassportMilitaryProof) => {
    emitUpdate({ militaryProof: proof });
    setManuallyOpenSection(null);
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

  // Progressive disclosure on invoice creation: stay completely hidden until a valid 14-digit National ID is entered
  if (waitingForNationalId) {
    return null;
  }

  // On invoice creation, if no review choices apply for this customer's age/gender/governorate and there are no errors, keep screen uncluttered
  const hasAnyActionableSection =
    evalRes.needsEducationCheck ||
    evalRes.needsAbroadBirthProof ||
    evalRes.needsMilitaryCheck;

  if (requireNationalId && !hasAnyActionableSection && !hasError) {
    return null;
  }

  const isEducationExpanded = !isEducationAnswered || manuallyOpenSection === "education";
  const isAbroadExpanded = !isAbroadAnswered || manuallyOpenSection === "abroad";
  // In progressive invoice creation mode, keep Military tucked away until Financial Guarantee is answered (unless user explicitly expands it or there is an error)
  const shouldGateMilitaryBehindEducation =
    requireNationalId && evalRes.needsEducationCheck && !isEducationAnswered && !hasError;
  const isMilitaryExpanded = !isMilitaryAnswered || manuallyOpenSection === "military";

  return (
    <div
      dir="rtl"
      className={`rounded-2xl border-2 transition-colors ${
        hasError
          ? "border-rose-400 bg-rose-50/35"
          : labels.isComplete
            ? "border-emerald-300 bg-emerald-50/20"
            : "border-amber-300 bg-amber-50/25"
      } ${compact ? "p-3.5 space-y-2.5" : "p-3.5 sm:p-4 space-y-2.5"}`}
    >
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
        <div className="flex items-center gap-2">
          <ShieldCheck
            className={`w-4 h-4 sm:w-5 sm:h-5 shrink-0 ${
              labels.isComplete ? "text-emerald-600" : "text-amber-600"
            }`}
          />
          <h4 className="text-sm font-black text-slate-950 leading-tight">
            مراجعة مستندات الجواز حسب السن والنوع
          </h4>
        </div>

        <span
          className={`px-2.5 py-0.5 rounded-lg text-xs font-black border whitespace-nowrap ${
            labels.isComplete
              ? "bg-emerald-100 text-emerald-900 border-emerald-300"
              : "bg-amber-100 text-amber-950 border-amber-300"
          }`}
        >
          {labels.isComplete ? "✓ مكتملة" : "يرجى استكمال الاختيارات"}
        </span>
      </div>

      {/* Demographics Strip: shown only in standalone/A5 mode (!requireNationalId) to avoid duplicating NID chips in InvoiceCreator */}
      {!requireNationalId &&
        (demographics.fromNationalId ? (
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
                  السن: {formatArabicAgeYearsMonths(demographics.age, demographics.ageMonths)}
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
          </div>
        ))}

      {/* SECTION 1 & 2: Financial Guarantee Document (مستند الضمان المالي) & Travel Validity */}
      {!requireNationalId && demographics.age !== null && !evalRes.needsEducationCheck && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-extrabold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <GraduationCap className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              مستند الضمان المالي: غير مطلوب للسن أقل من {rules.educationMinAge} سنة (
              {demographics.age <= rules.childMaxAge ? "طفل" : "طالب"})
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-300 text-emerald-900">
            صلاحية السفر: صالح لجميع الدول ✓
          </span>
        </div>
      )}

      {evalRes.needsEducationCheck && (
        !isEducationExpanded ? (
          /* Collapsed 1-line Summary Row when answered */
          <div
            onClick={() => setManuallyOpenSection("education")}
            className="bg-emerald-50/90 hover:bg-emerald-100/70 border border-emerald-300 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-emerald-950">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="text-emerald-800">مستند الضمان المالي:</span>
              <span className="px-2.5 py-0.5 rounded-lg bg-white border border-emerald-300 text-slate-950">
                {labels.educationLabel}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] flex items-center gap-1">
                <Plane className="w-3 h-3 shrink-0" />
                <span>{labels.travelValidityLabel}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setManuallyOpenSection("education");
              }}
              className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-900 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>تعديل</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div
            onBlur={(e) => {
              // If answered and focus leaves this block completely, auto-collapse
              if (
                isEducationAnswered &&
                !e.currentTarget.contains(e.relatedTarget as Node | null)
              ) {
                setManuallyOpenSection((cur) => (cur === "education" ? null : cur));
              }
            }}
            className="bg-white border border-indigo-200 rounded-xl p-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs sm:text-sm font-black text-slate-950 flex items-center gap-1.5">
                <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>
                  مستند الضمان المالي <span className="text-rose-500">*</span>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {isQualifiedEducationProof(review.educationProof) && (
                  <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-black flex items-center gap-1">
                    <Plane className="w-3.5 h-3.5" />
                    <span>صالح لجميع الدول ✓</span>
                  </span>
                )}
                {isEducationAnswered && (
                  <button
                    type="button"
                    onClick={() => focusNextPendingReviewSection("education")}
                    className="px-2.5 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>طي</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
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
                    : `بدون مؤهل (+ غرامة المؤهل ${rules.guaranteeAmountEgp} ج.م)`}
                </span>
                {review.educationProof === "no_qualification" && (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
              </button>
            </div>

            {/* Travel Validity Choice when No Qualification */}
            {review.educationProof === "no_qualification" &&
              (evalRes.isSeniorGuaranteeAge ? (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3 space-y-2">
                  <div className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
                    <Plane className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      صلاحية السفر (سن {rules.seniorGuaranteeMinAge} سنة فأكثر){" "}
                      <span className="text-rose-600">*</span>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectSeniorTravelValidity("saudi_jordan_only")}
                      className={`p-2.5 rounded-xl border-2 text-right transition-all cursor-pointer ${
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
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectSeniorTravelValidity("all_countries_guarantee")}
                      className={`p-2.5 rounded-xl border-2 text-right transition-all cursor-pointer ${
                        review.travelValidity === "all_countries_guarantee"
                          ? "bg-emerald-700 text-white border-emerald-700 shadow-xs"
                          : "bg-white text-slate-900 border-emerald-300 hover:bg-emerald-50"
                      }`}
                    >
                      <div className="text-xs sm:text-sm font-black flex items-center justify-between gap-2">
                        <span>
                          دفع غرامة المؤهل ({rules.guaranteeAmountEgp} ج.م) — جميع الدول
                        </span>
                        {review.travelValidity === "all_countries_guarantee" && (
                          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-200" />
                        )}
                      </div>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-400 bg-emerald-50/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-black text-emerald-950">
                  <span className="flex items-center gap-1.5">
                    <Plane className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      تمت إضافة بند غرامة المؤهل ({rules.guaranteeAmountEgp} ج.م) للتكلفة تلقائياً — صالح لجميع الدول ✓
                    </span>
                  </span>
                </div>
              ))}
          </div>
        )
      )}

      {/* SECTION 3: Born Abroad (88) Proof — ALL AGES, Males & Females */}
      {evalRes.needsAbroadBirthProof && (
        <div ref={abroadSectionRef}>
          {!isAbroadExpanded ? (
            <div
              onClick={() => setManuallyOpenSection("abroad")}
              className="bg-emerald-50/90 hover:bg-emerald-100/70 border border-emerald-300 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-emerald-950">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-emerald-800">
                  مواليد الخارج (كود {rules.abroadGovCode}):
                </span>
                <span className="px-2.5 py-0.5 rounded-lg bg-white border border-emerald-300 text-slate-950">
                  {labels.abroadBirthLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setManuallyOpenSection("abroad");
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-900 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>تعديل</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="bg-amber-50 border-2 border-amber-400 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
                  <Globe2 className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    إثبات دولة الميلاد لمواليد الخارج (كود {rules.abroadGovCode}){" "}
                    <span className="text-rose-600">*</span>
                  </span>
                </div>
                {isAbroadAnswered && (
                  <button
                    type="button"
                    onClick={() => setManuallyOpenSection(null)}
                    className="px-2.5 py-0.5 rounded-lg bg-white border border-amber-300 text-amber-950 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>طي</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ABROAD_BIRTH_PROOF_OPTIONS.map((opt) => {
                  const active = review.abroadBirthProof === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSelectAbroadProof(opt.value)}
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
        </div>
      )}

      {/* SECTION 4: Military Conscription Proof — MALES ONLY */}
      {!requireNationalId && evalRes.isBelowMilitaryCohort && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs font-extrabold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              الموقف من التجنيد: لا يوجد موقف تجنيد (أصغر من مواليد {maxYouthYear})
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-300 text-emerald-900">
            لا يلزم مستند تجنيد ✓
          </span>
        </div>
      )}

      {evalRes.needsMilitaryCheck && !shouldGateMilitaryBehindEducation && (
        <div ref={militarySectionRef}>
          {!isMilitaryExpanded ? (
            /* Collapsed 1-line Summary Row when Military is answered */
            <div
              onClick={() => setManuallyOpenSection("military")}
              className="bg-emerald-50/90 hover:bg-emerald-100/70 border border-emerald-300 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-emerald-950">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="text-emerald-800">الموقف من التجنيد:</span>
                <span className="px-2.5 py-0.5 rounded-lg bg-white border border-emerald-300 text-slate-950">
                  {labels.militaryLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setManuallyOpenSection("military");
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-900 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>تعديل</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="bg-white border-2 border-sky-300 rounded-xl p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs sm:text-sm font-black text-sky-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
                  <span>
                    الموقف من التجنيد <span className="text-rose-600">*</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {evalRes.isYouthMilitaryCohort && evalRes.matchedYouthRule && (
                    <span className="px-2.5 py-0.5 rounded-md bg-indigo-100 border border-indigo-300 text-indigo-950 text-[11px] font-black">
                      مواليد {evalRes.matchedYouthRule.birthYear} ← يسمح له بالسفر حتى{" "}
                      {evalRes.matchedYouthRule.travelUntilDate}
                    </span>
                  )}
                  {isMilitaryAnswered && (
                    <button
                      type="button"
                      onClick={() => setManuallyOpenSection(null)}
                      className="px-2.5 py-0.5 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>طي</span>
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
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
                <div className="bg-sky-50/70 border border-sky-200 rounded-xl p-2.5 space-y-2">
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
                          onClick={() => handleSelectMilitaryProof(p.value)}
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
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-2.5 space-y-2">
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
                          onClick={() => handleSelectMilitaryProof(p.value)}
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
