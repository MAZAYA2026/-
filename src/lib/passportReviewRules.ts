import {
  AppSettings,
  CustomerInput,
  MilitaryYouthTravelRule,
  PassportAbroadBirthProof,
  PassportCustomerReview,
  PassportEducationProof,
  PassportMilitaryProof,
  PassportMilitaryStatus,
  PassportReviewRulesConfig,
  PassportTravelValidity,
} from "../types";
import { normalizeDigits } from "./fastCustomerParser";

export const DEFAULT_MILITARY_YOUTH_RULES: MilitaryYouthTravelRule[] = [
  { birthYear: 2008, travelUntilDate: "1/9/2027" },
  { birthYear: 2009, travelUntilDate: "1/9/2028" },
  { birthYear: 2010, travelUntilDate: "1/9/2029" },
  { birthYear: 2011, travelUntilDate: "1/9/2030" },
  { birthYear: 2012, travelUntilDate: "1/9/2031" },
  { birthYear: 2013, travelUntilDate: "1/9/2032" },
  { birthYear: 2014, travelUntilDate: "1/9/2033" },
];

export const DEFAULT_PASSPORT_REVIEW_RULES: PassportReviewRulesConfig = {
  childMaxAge: 5,
  studentMinAge: 6,
  studentMaxAge: 15,
  educationMinAge: 16,
  seniorGuaranteeMinAge: 50,
  guaranteeAmountEgp: 450,
  abroadGovCode: "88",
  militaryMinAge: 19,
  militaryMaxAge: 84,
  militaryYouthBirthYearFrom: 2008,
  militaryYouthBirthYearTo: 2014,
  militaryYouthTravelUntilDate: "1/9/2027",
  militaryYouthRules: DEFAULT_MILITARY_YOUTH_RULES.map((r) => ({ ...r })),
};

export function normalizeMilitaryYouthRules(
  rawRules?: MilitaryYouthTravelRule[]
): MilitaryYouthTravelRule[] {
  if (!Array.isArray(rawRules) || rawRules.length === 0) {
    return DEFAULT_MILITARY_YOUTH_RULES.map((r) => ({ ...r }));
  }
  const byYear = new Map<number, string>();
  for (const item of rawRules) {
    const year = Number(item?.birthYear);
    const dateStr = typeof item?.travelUntilDate === "string" ? item.travelUntilDate.trim() : "";
    if (Number.isInteger(year) && year >= 1980 && year <= 2100 && dateStr) {
      byYear.set(year, dateStr);
    }
  }
  if (byYear.size === 0) {
    return DEFAULT_MILITARY_YOUTH_RULES.map((r) => ({ ...r }));
  }
  return Array.from(byYear.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([birthYear, travelUntilDate]) => ({ birthYear, travelUntilDate }));
}

export function getMilitaryYouthRules(
  rules: PassportReviewRulesConfig
): MilitaryYouthTravelRule[] {
  return normalizeMilitaryYouthRules(rules.militaryYouthRules);
}

export function findMilitaryYouthRuleForBirthYear(
  birthYear: number | null,
  rules: PassportReviewRulesConfig
): MilitaryYouthTravelRule | null {
  if (birthYear === null) return null;
  const list = getMilitaryYouthRules(rules);
  return list.find((r) => r.birthYear === birthYear) || null;
}

export function resolvePassportReviewRules(settings?: AppSettings | null): PassportReviewRulesConfig {
  const custom = settings?.passportReviewRules;
  if (!custom) {
    return {
      ...DEFAULT_PASSPORT_REVIEW_RULES,
      militaryYouthRules: DEFAULT_MILITARY_YOUTH_RULES.map((r) => ({ ...r })),
    };
  }
  const normalizedYouthRules = normalizeMilitaryYouthRules(custom.militaryYouthRules);
  const minYouthYear = normalizedYouthRules[0]?.birthYear ?? DEFAULT_PASSPORT_REVIEW_RULES.militaryYouthBirthYearFrom;
  const maxYouthYear =
    normalizedYouthRules[normalizedYouthRules.length - 1]?.birthYear ??
    DEFAULT_PASSPORT_REVIEW_RULES.militaryYouthBirthYearTo;

  return {
    childMaxAge:
      typeof custom.childMaxAge === "number" && !Number.isNaN(custom.childMaxAge)
        ? custom.childMaxAge
        : DEFAULT_PASSPORT_REVIEW_RULES.childMaxAge,
    studentMinAge:
      typeof custom.studentMinAge === "number" && !Number.isNaN(custom.studentMinAge)
        ? custom.studentMinAge
        : DEFAULT_PASSPORT_REVIEW_RULES.studentMinAge,
    studentMaxAge:
      typeof custom.studentMaxAge === "number" && !Number.isNaN(custom.studentMaxAge)
        ? custom.studentMaxAge
        : DEFAULT_PASSPORT_REVIEW_RULES.studentMaxAge,
    educationMinAge:
      typeof custom.educationMinAge === "number" && !Number.isNaN(custom.educationMinAge)
        ? custom.educationMinAge
        : DEFAULT_PASSPORT_REVIEW_RULES.educationMinAge,
    seniorGuaranteeMinAge:
      typeof custom.seniorGuaranteeMinAge === "number" && !Number.isNaN(custom.seniorGuaranteeMinAge)
        ? custom.seniorGuaranteeMinAge
        : DEFAULT_PASSPORT_REVIEW_RULES.seniorGuaranteeMinAge,
    guaranteeAmountEgp:
      typeof custom.guaranteeAmountEgp === "number" && !Number.isNaN(custom.guaranteeAmountEgp)
        ? custom.guaranteeAmountEgp
        : DEFAULT_PASSPORT_REVIEW_RULES.guaranteeAmountEgp,
    abroadGovCode:
      typeof custom.abroadGovCode === "string" && custom.abroadGovCode.trim()
        ? custom.abroadGovCode.trim()
        : DEFAULT_PASSPORT_REVIEW_RULES.abroadGovCode,
    militaryMinAge:
      typeof custom.militaryMinAge === "number" && !Number.isNaN(custom.militaryMinAge)
        ? custom.militaryMinAge
        : DEFAULT_PASSPORT_REVIEW_RULES.militaryMinAge,
    militaryMaxAge:
      typeof custom.militaryMaxAge === "number" && !Number.isNaN(custom.militaryMaxAge)
        ? custom.militaryMaxAge
        : DEFAULT_PASSPORT_REVIEW_RULES.militaryMaxAge,
    militaryYouthBirthYearFrom: minYouthYear,
    militaryYouthBirthYearTo: maxYouthYear,
    militaryYouthTravelUntilDate:
      normalizedYouthRules[0]?.travelUntilDate ||
      (typeof custom.militaryYouthTravelUntilDate === "string" &&
      custom.militaryYouthTravelUntilDate.trim()
        ? custom.militaryYouthTravelUntilDate.trim()
        : DEFAULT_PASSPORT_REVIEW_RULES.militaryYouthTravelUntilDate),
    militaryYouthRules: normalizedYouthRules,
  };
}

export interface ParsedEgyptianNationalId {
  valid: boolean;
  digits: string;
  birthDate: string; // YYYY-MM-DD
  birthYear: number | null;
  age: number | null;
  ageMonths: number | null;
  govCode: string; // e.g., "88" for born abroad
  isBornAbroad: boolean;
  gender: "" | "male" | "female";
}

export function formatArabicAgeYearsMonths(
  years: number | null | undefined,
  months?: number | null
): string {
  if (years === null || years === undefined || Number.isNaN(years)) return "";

  const formatYears = (y: number): string => {
    if (y === 0) return "";
    if (y === 1) return "سنة";
    if (y === 2) return "سنتان";
    if (y >= 3 && y <= 10) return `${y} سنوات`;
    return `${y} سنة`;
  };

  const formatMonths = (m: number): string => {
    if (m <= 0) return "0 شهر";
    if (m === 1) return "شهر";
    if (m === 2) return "شهران";
    if (m >= 3 && m <= 10) return `${m} شهور`;
    return `${m} شهراً`;
  };

  const hasMonths = months !== null && months !== undefined && !Number.isNaN(months);
  const safeMonths = hasMonths ? Math.max(0, Math.min(11, Math.floor(months!))) : null;

  if (years === 0) {
    if (safeMonths === null) return "أقل من سنة";
    if (safeMonths === 0) return "أقل من شهر";
    return safeMonths === 1 ? "شهر واحد" : formatMonths(safeMonths);
  }

  const yearsLabel = formatYears(years);
  if (safeMonths === null) return yearsLabel;
  if (safeMonths === 1) return `${yearsLabel} وشهر`;
  if (safeMonths === 2) return `${yearsLabel} وشهران`;
  return `${yearsLabel} و ${formatMonths(safeMonths)}`;
}

export function parseEgyptianNationalId(
  rawNid?: string,
  abroadGovCode = "88"
): ParsedEgyptianNationalId {
  const digits = normalizeDigits(rawNid || "").replace(/\D/g, "");
  if (digits.length !== 14) {
    return {
      valid: false,
      digits,
      birthDate: "",
      birthYear: null,
      age: null,
      ageMonths: null,
      govCode: "",
      isBornAbroad: false,
      gender: "",
    };
  }

  const centuryCode = digits[0];
  const century = centuryCode === "2" ? 1900 : centuryCode === "3" ? 2000 : 0;
  if (!century) {
    return {
      valid: false,
      digits,
      birthDate: "",
      birthYear: null,
      age: null,
      ageMonths: null,
      govCode: "",
      isBornAbroad: false,
      gender: "",
    };
  }

  const yy = Number(digits.slice(1, 3));
  const mm = Number(digits.slice(3, 5));
  const dd = Number(digits.slice(5, 7));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return {
      valid: false,
      digits,
      birthDate: "",
      birthYear: null,
      age: null,
      ageMonths: null,
      govCode: "",
      isBornAbroad: false,
      gender: "",
    };
  }

  const birthYear = century + yy;
  const birthDate = `${birthYear}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;

  const now = new Date();
  let age = now.getFullYear() - birthYear;
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();
  let ageMonths = currentMonth - mm;
  if (currentDay < dd) {
    ageMonths -= 1;
  }
  if (ageMonths < 0) {
    age -= 1;
    ageMonths += 12;
  }
  const safeAge = age >= 0 && age <= 130 ? age : null;
  const safeAgeMonths = safeAge !== null ? Math.max(0, Math.min(11, ageMonths)) : null;

  const govCode = digits.slice(7, 9);
  const isBornAbroad = govCode === (abroadGovCode || "88");
  const genderDigit = Number(digits[12]); // 13th digit: odd = male, even = female
  const gender: "male" | "female" = genderDigit % 2 === 1 ? "male" : "female";

  return {
    valid: true,
    digits,
    birthDate,
    birthYear,
    age: safeAge,
    ageMonths: safeAgeMonths,
    govCode,
    isBornAbroad,
    gender,
  };
}

export function calculateAgeAndYearFromBirthDate(birthDate?: string): {
  age: number | null;
  ageMonths: number | null;
  birthYear: number | null;
} {
  if (!birthDate) return { age: null, ageMonths: null, birthYear: null };
  const clean = birthDate.trim();
  const iso = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!iso) return { age: null, ageMonths: null, birthYear: null };
  const year = Number(iso[1]);
  const month = Number(iso[2]);
  const day = Number(iso[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) {
    return { age: null, ageMonths: null, birthYear: null };
  }
  const now = new Date();
  let age = now.getFullYear() - year;
  let ageMonths = now.getMonth() + 1 - month;
  if (now.getDate() < day) {
    ageMonths -= 1;
  }
  if (ageMonths < 0) {
    age -= 1;
    ageMonths += 12;
  }
  const safeAge = age >= 0 && age <= 130 ? age : null;
  return {
    age: safeAge,
    ageMonths: safeAge !== null ? Math.max(0, Math.min(11, ageMonths)) : null,
    birthYear: year,
  };
}

export interface CustomerDemographics {
  age: number | null;
  ageMonths: number | null;
  birthYear: number | null;
  gender: "" | "male" | "female";
  isBornAbroad: boolean;
  fromNationalId: boolean;
  govCode: string;
}

export function resolveCustomerDemographics(
  customer: Pick<CustomerInput, "nationalId" | "birthDate" | "passportReview">,
  rules: PassportReviewRulesConfig
): CustomerDemographics {
  const parsedNid = parseEgyptianNationalId(customer.nationalId, rules.abroadGovCode);
  const review = customer.passportReview || {};

  if (parsedNid.valid) {
    return {
      age: parsedNid.age,
      ageMonths: parsedNid.ageMonths,
      birthYear: parsedNid.birthYear,
      gender: parsedNid.gender,
      isBornAbroad: parsedNid.isBornAbroad,
      fromNationalId: true,
      govCode: parsedNid.govCode,
    };
  }

  const fromBd = calculateAgeAndYearFromBirthDate(customer.birthDate);
  const currentYear = new Date().getFullYear();

  const birthYear =
    fromBd.birthYear ??
    (typeof review.birthYear === "number" && review.birthYear >= 1900 && review.birthYear <= currentYear
      ? review.birthYear
      : typeof review.approxAge === "number" && review.approxAge >= 0 && review.approxAge <= 130
        ? currentYear - review.approxAge
        : null);

  const age =
    fromBd.age ??
    (typeof review.approxAge === "number" && review.approxAge >= 0 && review.approxAge <= 130
      ? review.approxAge
      : birthYear !== null
        ? Math.max(0, currentYear - birthYear)
        : null);

  return {
    age,
    ageMonths: fromBd.ageMonths,
    birthYear,
    gender: review.gender || "",
    isBornAbroad: Boolean(review.bornAbroad),
    fromNationalId: false,
    govCode: review.bornAbroad ? rules.abroadGovCode : "",
  };
}

/**
 * Returns automatic profession based on customer age:
 * - 0 .. childMaxAge (default 5): "طفل"
 * - studentMinAge (default 6) .. studentMaxAge (default 15): "طالب"
 * - > studentMaxAge (default 16+): null (empty / manual entry by employee)
 */
export function getAutoProfessionForAge(
  age: number | null,
  rules: PassportReviewRulesConfig
): "طفل" | "طالب" | null {
  if (age === null || age < 0) return null;
  if (age <= rules.childMaxAge) return "طفل";
  if (age >= rules.studentMinAge && age <= rules.studentMaxAge) return "طالب";
  return null;
}

export interface PassportRequirementsEvaluation {
  demographics: CustomerDemographics;
  needsEducationCheck: boolean; // age >= educationMinAge (default 16+)
  isSeniorGuaranteeAge: boolean; // age >= seniorGuaranteeMinAge (default 50+)
  needsAbroadBirthProof: boolean; // govCode === 88 or bornAbroad
  needsMilitaryCheck: boolean; // male && (militaryMinAge..militaryMaxAge OR matched youth birth year)
  isYouthMilitaryCohort: boolean; // male && birthYear matches one of militaryYouthRules (2008..2014)
  matchedYouthRule: MilitaryYouthTravelRule | null; // exact { birthYear, travelUntilDate }
  isBelowMilitaryCohort: boolean; // male younger than latest youth birth year (e.g., 2015+) => لا يوجد موقف تجنيد
  autoProfession: "طفل" | "طالب" | null;
}

export function evaluatePassportRequirements(
  customer: Pick<CustomerInput, "nationalId" | "birthDate" | "passportReview">,
  rules: PassportReviewRulesConfig
): PassportRequirementsEvaluation {
  const demographics = resolveCustomerDemographics(customer, rules);
  const { age, birthYear, gender, isBornAbroad } = demographics;

  const needsEducationCheck = age !== null && age >= rules.educationMinAge;
  const isSeniorGuaranteeAge = age !== null && age >= rules.seniorGuaranteeMinAge;
  const needsAbroadBirthProof = isBornAbroad;

  const youthRulesList = getMilitaryYouthRules(rules);
  const maxYouthBirthYear =
    youthRulesList[youthRulesList.length - 1]?.birthYear ?? rules.militaryYouthBirthYearTo;

  const matchedYouthRule =
    gender === "male" ? findMilitaryYouthRuleForBirthYear(birthYear, rules) : null;
  const isYouthMilitaryCohort = Boolean(matchedYouthRule);

  const isInMilitaryAgeRange =
    gender === "male" &&
    age !== null &&
    age >= rules.militaryMinAge &&
    age <= rules.militaryMaxAge;

  const needsMilitaryCheck = isInMilitaryAgeRange || isYouthMilitaryCohort;
  const isBelowMilitaryCohort =
    gender === "male" &&
    !needsMilitaryCheck &&
    ((birthYear !== null && birthYear > maxYouthBirthYear) ||
      (age !== null && age < rules.militaryMinAge));

  const autoProfession = getAutoProfessionForAge(age, rules);

  return {
    demographics,
    needsEducationCheck,
    isSeniorGuaranteeAge,
    needsAbroadBirthProof,
    needsMilitaryCheck,
    isYouthMilitaryCohort,
    matchedYouthRule,
    isBelowMilitaryCohort,
    autoProfession,
  };
}

export const EDUCATION_QUALIFIED_OPTIONS: {
  value: Exclude<PassportEducationProof, "" | "no_qualification" | "not_required_minor">;
  label: string;
}[] = [
  { value: "student", label: "مثبت بالبطاقة طالب مع إقرار بالاستمارة" },
  { value: "recent_enrollment", label: "قيد دراسي حديث" },
  { value: "id_card", label: "المؤهل مثبت بالبطاقة" },
  { value: "previous_passport", label: "المؤهل مثبت بجواز سفر سابق" },
  { value: "attached_certificate", label: "مرفق شهادة المؤهل" },
  { value: "commercial_register", label: "سجل تجاري فردي" },
  { value: "dual_nationality", label: "مزدوج الجنسية" },
  { value: "five_trips", label: "خمس سفريات" },
  { value: "valid_residency", label: "إقامة سارية" },
  { value: "employee_or_retired", label: "موظف أو بالمعاش" },
  { value: "son_gov_employee", label: "الابن موظف حكومي" },
  { value: "husband_gov_employee", label: "الزوج موظف حكومي" },
  { value: "husband_retired", label: "الزوج بالمعاش" },
  { value: "husband_qualified", label: "الزوج حاصل على مؤهل" },
];

export const ABROAD_BIRTH_PROOF_OPTIONS: {
  value: "birth_certificate" | "previous_passport";
  label: string;
}[] = [
  { value: "birth_certificate", label: "مرفق شهادة الميلاد لإثبات دولة الميلاد" },
  { value: "previous_passport", label: "مرفق جواز سفر سابق لإثبات دولة الميلاد" },
];

export const MILITARY_IN_AGE_PROOFS: {
  value: "interior_cert" | "defense_cert" | "student_enrollment";
  label: string;
}[] = [
  { value: "interior_cert", label: "مثبت من خلال شهادة داخلية" },
  { value: "defense_cert", label: "مثبت من خلال شهادة دفاع (حربية)" },
  { value: "student_enrollment", label: "إثبات قيد للطلاب" },
];

export const MILITARY_NOT_REQUIRED_PROOFS: {
  value: "interior_cert" | "defense_cert" | "egyptian_passport";
  label: string;
}[] = [
  { value: "interior_cert", label: "مثبت من خلال شهادة داخلية" },
  { value: "defense_cert", label: "مثبت من خلال شهادة دفاع (حربية)" },
  { value: "egyptian_passport", label: "مثبت بجواز سابق صادر من مصر" },
];

export function isQualifiedEducationProof(proof?: PassportEducationProof): boolean {
  return (
    proof === "student" ||
    proof === "recent_enrollment" ||
    proof === "id_card" ||
    proof === "previous_passport" ||
    proof === "attached_certificate" ||
    proof === "commercial_register" ||
    proof === "dual_nationality" ||
    proof === "five_trips" ||
    proof === "valid_residency" ||
    proof === "employee_or_retired" ||
    proof === "son_gov_employee" ||
    proof === "husband_gov_employee" ||
    proof === "husband_retired" ||
    proof === "husband_qualified"
  );
}

/**
 * Synchronizes derived review defaults whenever National ID / age / gender / bornAbroad changes.
 */
export function syncPassportReviewForDemographics(
  customer: Pick<CustomerInput, "nationalId" | "birthDate" | "passportReview">,
  rules: PassportReviewRulesConfig
): PassportCustomerReview {
  const prev = customer.passportReview || {};
  const evalRes = evaluatePassportRequirements(customer, rules);
  const next: PassportCustomerReview = {
    ...prev,
    gender: evalRes.demographics.gender,
    bornAbroad: evalRes.demographics.isBornAbroad,
  };

  if (evalRes.demographics.fromNationalId) {
    next.approxAge = evalRes.demographics.age;
    next.birthYear = evalRes.demographics.birthYear;
  }

  // 1. Education & Travel Validity
  if (evalRes.demographics.age !== null && !evalRes.needsEducationCheck) {
    next.educationProof = "not_required_minor";
    next.travelValidity = "all_countries";
  } else if (evalRes.needsEducationCheck) {
    if (next.educationProof === "not_required_minor") {
      next.educationProof = "";
      next.travelValidity = "";
    } else if (isQualifiedEducationProof(next.educationProof)) {
      next.travelValidity = "all_countries";
    } else if (next.educationProof === "no_qualification") {
      if (!evalRes.isSeniorGuaranteeAge) {
        // Under 50: Saudi/Jordan-only is NOT allowed; must pay the 450 EGP guarantee for all countries
        next.travelValidity = "all_countries_guarantee";
      } else if (
        next.travelValidity !== "saudi_jordan_only" &&
        next.travelValidity !== "all_countries_guarantee"
      ) {
        next.travelValidity = "";
      }
    }
  }

  // 2. Born Abroad (88)
  if (!evalRes.needsAbroadBirthProof) {
    next.abroadBirthProof = "not_abroad";
  } else if (next.abroadBirthProof === "not_abroad") {
    next.abroadBirthProof = "";
  }

  // 3. Military Status
  if (!evalRes.needsMilitaryCheck) {
    next.militaryStatus = evalRes.demographics.gender ? "not_applicable" : "";
    next.militaryProof = "";
  } else if (evalRes.isYouthMilitaryCohort) {
    if (!next.militaryStatus || next.militaryStatus === "not_applicable") {
      next.militaryStatus = "youth_travel_permit";
      next.militaryProof = "";
    }
  } else {
    if (
      next.militaryStatus === "not_applicable" ||
      next.militaryStatus === "youth_travel_permit"
    ) {
      next.militaryStatus = "";
      next.militaryProof = "";
    }
  }

  return next;
}

/**
 * Validates that all mandatory passport review questions have been answered for this customer.
 */
export function validatePassportCustomerReview(
  customer: Pick<CustomerInput, "nationalId" | "birthDate" | "passportReview">,
  rules: PassportReviewRulesConfig
): string[] {
  const errors: string[] = [];
  const review = customer.passportReview || {};
  const evalRes = evaluatePassportRequirements(customer, rules);

  if (!evalRes.demographics.gender) {
    errors.push("يرجى تحديد النوع (ذكر / أنثى) لتحديد متطلبات التجنيد والمستندات.");
  }
  if (evalRes.demographics.age === null) {
    errors.push("يرجى إدخال السن أو سنة الميلاد (أو الرقم القومي) لتحديد المستندات المطلوبة والمهنة.");
  }

  if (evalRes.needsEducationCheck) {
    if (!review.educationProof || review.educationProof === "not_required_minor") {
      errors.push("إلزامي: اختر مستند الضمان المالي للعميل (فوق 15 سنة).");
    } else if (review.educationProof === "no_qualification") {
      if (evalRes.isSeniorGuaranteeAge) {
        if (
          review.travelValidity !== "saudi_jordan_only" &&
          review.travelValidity !== "all_countries_guarantee"
        ) {
          errors.push(
            `إلزامي (سن ${rules.seniorGuaranteeMinAge} سنة فأكثر): حدد صلاحية السفر (السعودية والأردن فقط، أو دفع ضمان مالي ${rules.guaranteeAmountEgp} ج.م لجميع الدول).`
          );
        }
      } else if (review.travelValidity !== "all_countries_guarantee") {
        errors.push(
          `للأعمار أقل من ${rules.seniorGuaranteeMinAge} سنة لا يتاح خيار السعودية والأردن فقط؛ يلزم اختيار أحد بدائل مستند الضمان المالي أو دفع ضمان مالي ${rules.guaranteeAmountEgp} ج.م.`
        );
      }
    }
  }

  if (evalRes.needsAbroadBirthProof) {
    if (
      review.abroadBirthProof !== "birth_certificate" &&
      review.abroadBirthProof !== "previous_passport"
    ) {
      errors.push(
        `إلزامي لمواليد الخارج (${rules.abroadGovCode}): حدد هل تم إرفاق شهادة الميلاد أم جواز سفر لإثبات دولة الميلاد.`
      );
    }
  }

  if (evalRes.needsMilitaryCheck) {
    const youthRulesList = getMilitaryYouthRules(rules);
    const minYouthYear = youthRulesList[0]?.birthYear ?? rules.militaryYouthBirthYearFrom;
    const maxYouthYear =
      youthRulesList[youthRulesList.length - 1]?.birthYear ?? rules.militaryYouthBirthYearTo;

    if (
      review.militaryStatus !== "in_conscription_age" &&
      review.militaryStatus !== "not_required" &&
      !(evalRes.isYouthMilitaryCohort && review.militaryStatus === "youth_travel_permit")
    ) {
      errors.push(
        `إلزامي للذكور (${rules.militaryMinAge}–${rules.militaryMaxAge} سنة أو مواليد ${minYouthYear}–${maxYouthYear}): حدد الموقف من التجنيد.`
      );
    } else if (review.militaryStatus === "in_conscription_age") {
      if (
        review.militaryProof !== "interior_cert" &&
        review.militaryProof !== "defense_cert" &&
        review.militaryProof !== "student_enrollment"
      ) {
        errors.push("إلزامي: حدد مستند إثبات التجنيد (شهادة داخلية / شهادة دفاع حربية / إثبات قيد للطلاب).");
      }
    } else if (review.militaryStatus === "not_required") {
      if (
        review.militaryProof !== "interior_cert" &&
        review.militaryProof !== "defense_cert" &&
        review.militaryProof !== "egyptian_passport"
      ) {
        errors.push("إلزامي: حدد مستند «غير مطلوب للتجنيد» (شهادة داخلية / شهادة دفاع حربية / جواز سابق صادر من مصر).");
      }
    }
  }

  return errors;
}

export interface FormattedPassportReviewLabels {
  educationLabel: string;
  travelValidityLabel: string;
  abroadBirthLabel: string;
  militaryLabel: string;
  isComplete: boolean;
}

export function formatPassportReviewLabels(
  customer: Pick<CustomerInput, "nationalId" | "birthDate" | "passportReview">,
  rules: PassportReviewRulesConfig
): FormattedPassportReviewLabels {
  const review = customer.passportReview || {};
  const evalRes = evaluatePassportRequirements(customer, rules);

  // 1. Education Proof Label
  let educationLabel = "غير محدد";
  if (evalRes.demographics.age !== null && !evalRes.needsEducationCheck) {
    educationLabel =
      evalRes.demographics.age <= rules.childMaxAge
        ? `غير مطلوب (طفل — ${evalRes.demographics.age} سنوات)`
        : `طالب (حتى ${rules.studentMaxAge} سنة)`;
  } else {
    const matchedEdu = EDUCATION_QUALIFIED_OPTIONS.find((o) => o.value === review.educationProof);
    if (matchedEdu) {
      educationLabel = matchedEdu.label;
    } else if (review.educationProof === "no_qualification") {
      educationLabel = "بدون مؤهل (لا يوجد مستند ضمان مالي)";
    }
  }

  // 2. Travel Validity Label
  let travelValidityLabel = "غير محدد";
  if (evalRes.demographics.age !== null && !evalRes.needsEducationCheck) {
    travelValidityLabel = "صالح لجميع الدول";
  } else if (isQualifiedEducationProof(review.educationProof) || review.travelValidity === "all_countries") {
    travelValidityLabel = "صالح لجميع الدول";
  } else if (review.educationProof === "no_qualification" && !evalRes.isSeniorGuaranteeAge) {
    travelValidityLabel = `صالح لجميع الدول (ضمان مالي ${rules.guaranteeAmountEgp} ج.م)`;
  } else if (review.travelValidity === "all_countries_guarantee") {
    travelValidityLabel = `صالح لجميع الدول (ضمان مالي ${rules.guaranteeAmountEgp} ج.م)`;
  } else if (review.travelValidity === "saudi_jordan_only" && evalRes.isSeniorGuaranteeAge) {
    travelValidityLabel = "السعودية والأردن فقط";
  }

  // 3. Born Abroad (88) Label
  let abroadBirthLabel = `داخل مصر (ليس كود ${rules.abroadGovCode})`;
  if (evalRes.needsAbroadBirthProof) {
    if (review.abroadBirthProof === "birth_certificate") {
      abroadBirthLabel = `مواليد الخارج (${rules.abroadGovCode}) — مرفق شهادة الميلاد`;
    } else if (review.abroadBirthProof === "previous_passport") {
      abroadBirthLabel = `مواليد الخارج (${rules.abroadGovCode}) — مرفق جواز سفر سابق`;
    } else {
      abroadBirthLabel = `مواليد الخارج (${rules.abroadGovCode}) — مطلوب إثبات دولة الميلاد!`;
    }
  }

  // 4. Military Label
  let militaryLabel = "لا ينطبق";
  const youthRulesList = getMilitaryYouthRules(rules);
  const maxYouthYear =
    youthRulesList[youthRulesList.length - 1]?.birthYear ?? rules.militaryYouthBirthYearTo;

  if (evalRes.demographics.gender === "female") {
    militaryLabel = "لا ينطبق (أنثى)";
  } else if (evalRes.needsMilitaryCheck) {
    if (review.militaryStatus === "youth_travel_permit") {
      if (evalRes.matchedYouthRule) {
        militaryLabel = `يسمح له بالسفر حتى ${evalRes.matchedYouthRule.travelUntilDate} (مواليد ${evalRes.matchedYouthRule.birthYear})`;
      } else {
        militaryLabel = `يسمح له بالسفر حتى ${rules.militaryYouthTravelUntilDate}`;
      }
    } else if (review.militaryStatus === "in_conscription_age") {
      const p = MILITARY_IN_AGE_PROOFS.find((o) => o.value === review.militaryProof)?.label;
      militaryLabel = p ? `في سن التجنيد — ${p}` : "في سن التجنيد (يرجى تحديد المستند)";
    } else if (review.militaryStatus === "not_required") {
      const p = MILITARY_NOT_REQUIRED_PROOFS.find((o) => o.value === review.militaryProof)?.label;
      militaryLabel = p ? `غير مطلوب للتجنيد — ${p}` : "غير مطلوب للتجنيد (يرجى تحديد المستند)";
    } else {
      militaryLabel = "مطلوب تحديد موقف التجنيد!";
    }
  } else if (evalRes.isBelowMilitaryCohort) {
    militaryLabel = `لا يوجد موقف تجنيد (أصغر من مواليد ${maxYouthYear})`;
  } else if (evalRes.demographics.gender === "male" && evalRes.demographics.age !== null) {
    militaryLabel = `لا يوجد موقف تجنيد (السن ${evalRes.demographics.age} سنة — فوق ${rules.militaryMaxAge})`;
  } else {
    militaryLabel = "غير محدد";
  }

  const isComplete = validatePassportCustomerReview(customer, rules).length === 0;

  return {
    educationLabel,
    travelValidityLabel,
    abroadBirthLabel,
    militaryLabel,
    isComplete,
  };
}
