import { DictionaryItem } from "../types";

/**
 * Normalizes Arabic text for consistent dictionary matching (strips diacritics, unifies hamzas & taa marbuta).
 */
export function normalizeArabic(str: string): string {
  if (!str) return "";
  return str
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064B-\u065F\u0670]/g, "") // strip tashkeel / diacritics
    .trim();
}

/**
 * Returns all unique uppercase English spellings saved for a dictionary entry (primary first, then alternatives).
 */
export function getAllEnglishVariantsForItem(item?: DictionaryItem | null): string[] {
  if (!item) return [];
  const out: string[] = [];
  const pushClean = (val?: string) => {
    const clean = (val || "").replace(/\s+/g, " ").trim().toUpperCase();
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
  };
  pushClean(item.english);
  if (Array.isArray(item.alternatives)) {
    for (const alt of item.alternatives) {
      pushClean(alt);
    }
  }
  return out;
}

/**
 * Collects all matching English variants across all dictionary entries matching an Arabic word/phrase.
 */
export function findAllEnglishVariantsForArabic(
  arText: string,
  dictionary: DictionaryItem[] = []
): string[] {
  const norm = normalizeArabic(arText);
  if (!norm) return [];
  const variants: string[] = [];
  for (const d of dictionary) {
    if (normalizeArabic(d.arabic) === norm || d.arabic.trim() === arText.trim()) {
      for (const v of getAllEnglishVariantsForItem(d)) {
        if (!variants.includes(v)) {
          variants.push(v);
        }
      }
    }
  }
  return variants;
}

export interface WordTokenMatch {
  word: string;
  english: string;
  variants: string[];
  found: boolean;
}

export interface NameBreakdownResult {
  tokens: WordTokenMatch[];
  allFound: boolean;
  missingWords: string[];
  assembledEnglish: string;
}

/**
 * Breaks down an Arabic name into atomic word tokens and matches each against the dictionary.
 * Does not rely on AI; strictly queries the stored dictionary (including saved alternative spellings).
 */
export function breakdownArabicName(
  arabicName: string,
  dictionary: DictionaryItem[] = []
): NameBreakdownResult {
  if (!arabicName || !arabicName.trim()) {
    return {
      tokens: [],
      allFound: false,
      missingWords: [],
      assembledEnglish: "",
    };
  }

  const rawWords = arabicName.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) {
    return {
      tokens: [],
      allFound: false,
      missingWords: [],
      assembledEnglish: "",
    };
  }

  const tokens: WordTokenMatch[] = [];
  const missingWords: string[] = [];
  const englishParts: string[] = [];

  // Group compound prefixes like "عبد" + "الرحمن" or "عبد" + "الله" if the user has compound entries
  let i = 0;
  while (i < rawWords.length) {
    const word = rawWords[i];
    const nextWord = rawWords[i + 1];

    // Check if word + nextWord exists as a 2-word phrase in dictionary (e.g., "عبد الرحمن")
    if (nextWord) {
      const combinedArabic = `${word} ${nextWord}`;
      const combinedVariants = findAllEnglishVariantsForArabic(combinedArabic, dictionary);

      if (combinedVariants.length > 0) {
        const en = combinedVariants[0];
        tokens.push({ word: combinedArabic, english: en, variants: combinedVariants, found: true });
        englishParts.push(en);
        i += 2;
        continue;
      }
    }

    // Single word lookup
    const wordVariants = findAllEnglishVariantsForArabic(word, dictionary);

    if (wordVariants.length > 0) {
      const en = wordVariants[0];
      tokens.push({ word, english: en, variants: wordVariants, found: true });
      englishParts.push(en);
    } else {
      tokens.push({ word, english: "", variants: [], found: false });
      if (!missingWords.includes(word)) {
        missingWords.push(word);
      }
    }
    i++;
  }

  const allFound = tokens.length > 0 && tokens.every((t) => t.found && t.english.length > 0);

  return {
    tokens,
    allFound,
    missingWords,
    assembledEnglish: englishParts.join(" "),
  };
}

/**
 * Splits customer Arabic and English full names into individual atomic word tokens
 * for storing in the dictionary and Google Sheets without saving whole compound sentences.
 */
export function extractAtomicWordTokens(
  arabicName: string,
  englishName: string
): Array<{ arabic: string; english: string }> {
  if (!arabicName || !englishName) return [];
  const cleanAr = arabicName.trim();
  const cleanEn = englishName.trim().toUpperCase();

  if (cleanEn === "نفس ترجمة الجواز السابق" || cleanEn.includes("N/A") || cleanEn.length < 2) {
    return [];
  }

  const arWords = cleanAr.split(/\s+/).filter(Boolean);
  const enWords = cleanEn.split(/\s+/).filter(Boolean);

  const results: Array<{ arabic: string; english: string }> = [];

  // When word counts match 1-to-1
  if (arWords.length === enWords.length && arWords.length > 0) {
    for (let i = 0; i < arWords.length; i++) {
      const arW = arWords[i].trim();
      const enW = enWords[i].replace(/[^A-Z]/g, "").trim();
      if (arW.length >= 2 && enW.length >= 2) {
        results.push({ arabic: arW, english: enW });
      }
    }
  }

  return results;
}

export interface TokenSuggestionInfo {
  word: string;
  english: string;
  variants: string[]; // Primary + all saved alternative spellings for this Arabic token
  found: boolean;
  relatedSuggestions: string[];
}

/**
 * Analyzes an Arabic full name into atomic/compound tokens for interactive translation,
 * returning exact dictionary matches (primary + saved alternative spellings) plus Al-prefix suggestions.
 */
export function analyzeArabicNameForTranslation(
  arabicName: string,
  dictionary: DictionaryItem[] = []
): TokenSuggestionInfo[] {
  if (!arabicName || !arabicName.trim()) return [];
  const rawWords = arabicName.trim().split(/\s+/).filter(Boolean);
  if (rawWords.length === 0) return [];

  const tokens: TokenSuggestionInfo[] = [];

  const findRelatedAlSuggestions = (word: string, exclude: string[] = []): string[] => {
    const normW = normalizeArabic(word);
    const suggestions: string[] = [];

    if (normW.startsWith("ال") && normW.length > 3) {
      const stripped = normW.slice(2);
      const variants = findAllEnglishVariantsForArabic(stripped, dictionary);
      for (const baseEn of variants) {
        if (!baseEn.startsWith("EL") && !baseEn.startsWith("AL")) {
          suggestions.push(`EL${baseEn}`);
        }
        suggestions.push(baseEn);
      }
    } else if (!normW.startsWith("ال") && normW.length >= 2) {
      const prefixed = `ال${normW}`;
      const variants = findAllEnglishVariantsForArabic(prefixed, dictionary);
      for (const fullEn of variants) {
        const withoutPrefix = fullEn.replace(/^(EL|AL)/, "");
        if (withoutPrefix.length >= 2 && withoutPrefix !== fullEn) {
          suggestions.push(withoutPrefix);
        }
        suggestions.push(fullEn);
      }
    }

    return Array.from(new Set(suggestions)).filter((s) => !exclude.includes(s));
  };

  let i = 0;
  while (i < rawWords.length) {
    const word = rawWords[i];
    const nextWord = rawWords[i + 1];

    // 1. Check 2-word compound entry already in dictionary (e.g., "عبد الرحمن")
    if (nextWord) {
      const combined = `${word} ${nextWord}`;
      const combinedVariants = findAllEnglishVariantsForArabic(combined, dictionary);
      if (combinedVariants.length > 0) {
        tokens.push({
          word: combined,
          english: combinedVariants[0],
          variants: combinedVariants,
          found: true,
          relatedSuggestions: [],
        });
        i += 2;
        continue;
      }
    }

    // 2. Single word exact lookup (primary + all saved alternative spellings)
    const exactVariants = findAllEnglishVariantsForArabic(word, dictionary);
    if (exactVariants.length > 0) {
      tokens.push({
        word,
        english: exactVariants[0],
        variants: exactVariants,
        found: true,
        relatedSuggestions: findRelatedAlSuggestions(word, exactVariants),
      });
      i += 1;
      continue;
    }

    // 3. Compound prefix ("عبد" + nextWord) when not found separately in dictionary
    if (nextWord && normalizeArabic(word) === "عبد") {
      const combined = `${word} ${nextWord}`;
      const nextVariants = findAllEnglishVariantsForArabic(nextWord, dictionary);
      const related: string[] = [];
      for (const nextEn of nextVariants) {
        related.push(`ABDEL${nextEn.replace(/^(EL|AL)/, "")}`);
        related.push(`ABDUL${nextEn.replace(/^(EL|AL)/, "")}`);
      }
      tokens.push({
        word: combined,
        english: "",
        variants: [],
        found: false,
        relatedSuggestions: Array.from(new Set(related)),
      });
      i += 2;
      continue;
    }

    // 4. Single word not found in dictionary
    tokens.push({
      word,
      english: "",
      variants: [],
      found: false,
      relatedSuggestions: findRelatedAlSuggestions(word),
    });
    i += 1;
  }

  return tokens;
}

/**
 * Distributes a full English name string across a fixed number of Arabic name token slots.
 */
export function splitEnglishAcrossTokens(englishText: string, tokenCount: number): string[] {
  if (tokenCount <= 0) return [];
  const words = englishText.trim().split(/\s+/).filter(Boolean);
  const slots = Array.from({ length: tokenCount }, () => "");
  if (words.length === 0) return slots;

  for (let i = 0; i < tokenCount; i++) {
    if (i === tokenCount - 1) {
      slots[i] = words.slice(i).join(" ");
    } else if (i < words.length) {
      slots[i] = words[i];
    }
  }
  return slots;
}
