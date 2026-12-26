import { Recipe } from "../types";

const PROTECTED_SINGULARS = new Set([
  "hummus",
  "couscous",
  "asparagus",
  "citrus",
  "hibiscus",
  "lemongrass",
  "watercress",
  "tapas",
  "texas",
  "christmas",
  "swiss",
  "bass",
  "glass",
  "grass",
  "baba",
]);

/**
 * Strips combining diacritics and normalizes text for fast, accent-insensitive matching
 * (e.g. "jalapeno" matches "Jalapeño", "creme" matches "Crème").
 */
export function normalizeSearchText(text: string): string {
  return (text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Normalizes punctuation and hyphens for word-level token matching
 * (e.g. "za'atar" -> "zaatar", "stir-fry" -> "stir fry").
 */
export function normalizeTokenText(text: string): string {
  return normalizeSearchText(text)
    .replace(/['’`]/g, "")
    .replace(/[-_/.,!?;:()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const IRREGULAR_VES_STEMS: Record<string, string> = {
  leaves: "leaf",
  loaves: "loaf",
  halves: "half",
  calves: "calf",
  sheaves: "sheaf",
  knives: "knife",
  wives: "wife",
  shelves: "shelf",
  wolves: "wolf",
};

function stemNormalizedToken(token: string): string {
  if (token.length <= 3) return token;
  if (PROTECTED_SINGULARS.has(token)) return token;
  if (token in IRREGULAR_VES_STEMS) return IRREGULAR_VES_STEMS[token];
  if (/(?:ss|us|is)$/i.test(token)) return token;

  if (/(?:cookie|brownie|smoothie|veggie|calorie|calzone|pie)s$/i.test(token)) {
    return token.slice(0, -1);
  }
  if (/ies$/i.test(token) && token.length >= 5) {
    return `${token.slice(0, -3)}y`;
  }
  if (/[bcdfghjklmnpqrstvwxyz]oes$/i.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/(?:sh|ch|x|z)es$/i.test(token) && token.length >= 5) {
    return token.slice(0, -2);
  }
  if (/s$/i.test(token) && token.length >= 4) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Lightweight culinary plural/singular stemmer that preserves words naturally
 * ending in -ss, -us, -is (e.g. hummus, couscous, asparagus, lemongrass) and
 * avoids mangling -ves words like olives, cloves, and chives.
 */
export function stemCulinaryToken(rawToken: string): string {
  const token = normalizeTokenText(rawToken).split(" ")[0] || "";
  return stemNormalizedToken(token);
}

function isWithinEditDistanceOneNormalized(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a.length < 5 || b.length < 5) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return true;

  const sameStart = a[0] === b[0];
  const leadingTranspose = a[0] === b[1] && a[1] === b[0];
  if (!sameStart && !leadingTranspose) {
    return false;
  }

  if (a.length === b.length) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (i === a.length) return true;
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    if (
      i + 1 < a.length &&
      a[i] === b[i + 1] &&
      a[i + 1] === b[i] &&
      a.slice(i + 2) === b.slice(i + 2)
    ) {
      return true;
    }
    return false;
  }

  const shorter = a.length < b.length ? a : b;
  const longer = a.length < b.length ? b : a;
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i++;
  return shorter.slice(i) === longer.slice(i + 1);
}

/**
 * Checks whether two words (both length >= 5) are within Damerau-Levenshtein distance 1
 * (single insertion, deletion, substitution, or adjacent transposition).
 * Enforces leading-character guardrails so short unrelated words never false-match.
 */
export function isWithinEditDistanceOne(rawA: string, rawB: string): boolean {
  return isWithinEditDistanceOneNormalized(
    normalizeTokenText(rawA),
    normalizeTokenText(rawB)
  );
}

function collectWordsAndStems(alreadyNormalizedText: string): {
  words: Set<string>;
  stems: Set<string>;
  longWords: string[];
} {
  const words = new Set<string>();
  const stems = new Set<string>();
  const longWords: string[] = [];
  if (!alreadyNormalizedText) return { words, stems, longWords };

  const tokens = alreadyNormalizedText.split(/\s+/);
  for (const token of tokens) {
    if (!token) continue;
    if (!words.has(token)) {
      words.add(token);
      if (token.length >= 5) {
        longWords.push(token);
      }
      const stem = stemNormalizedToken(token);
      if (stem) {
        stems.add(stem);
      }
    }
  }
  return { words, stems, longWords };
}

function hasWordOrPrefixMatch(
  words: Set<string>,
  stems: Set<string>,
  paddedNorm: string,
  token: string,
  stem: string,
  spacedToken: string
): boolean {
  if (words.has(token) || stems.has(stem)) return true;
  return token.length >= 2 && paddedNorm.includes(spacedToken);
}

/**
 * Builds a precomputed search haystack per Recipe keyed by object reference.
 * Keying by Recipe identity guarantees zero collisions even for unsaved/generated recipes without an id.
 */
export function buildRecipeSearchIndex(recipes: Recipe[]): Map<Recipe, string> {
  const index = new Map<Recipe, string>();

  for (const recipe of recipes) {
    const parts: string[] = [];
    if (typeof recipe.title === "string" && recipe.title) parts.push(recipe.title);
    if (typeof recipe.description === "string" && recipe.description) parts.push(recipe.description);
    if (typeof recipe.cuisine === "string" && recipe.cuisine) parts.push(recipe.cuisine);
    if (typeof recipe.mealType === "string" && recipe.mealType) parts.push(recipe.mealType);
    if (typeof recipe.notes === "string" && recipe.notes) parts.push(recipe.notes);

    if (Array.isArray(recipe.ingredients)) {
      for (const ing of recipe.ingredients) {
        if (ing && typeof ing.name === "string" && ing.name) {
          parts.push(ing.name);
        }
        if (ing && typeof ing.group === "string" && ing.group) {
          parts.push(ing.group);
        }
      }
    }

    if (Array.isArray(recipe.instructions)) {
      for (const step of recipe.instructions) {
        if (typeof step === "string" && step) {
          parts.push(step);
        }
      }
    }

    index.set(recipe, normalizeSearchText(parts.join(" ")));
  }

  return index;
}

/**
 * Splits a search query into whitespace-separated tokens and checks whether EVERY token
 * appears in the precomputed haystack (supporting accent-folding, hyphen/apostrophe folding,
 * culinary plural stemming, and edit-distance-1 typo tolerance for tokens >= 5 chars).
 */
const APOSTROPHE_RE = /['’`]/g;
const PUNCT_TO_SPACE_RE = /[-_/.,!?;:()[\]{}]+/g;
const ANY_PUNCT_RE = /['’`\-_/.,!?;:()[\]{}]/;

export function matchesSearchQuery(haystack: string, rawQuery: string): boolean {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) return true;

  const tokens = normalizedQuery.split(/\s+/);
  let punctuationFoldedHaystack: string | null = null;
  let cachedWords: string[] | null = null;

  for (const token of tokens) {
    if (!token) continue;
    if (haystack.includes(token)) continue;

    if (punctuationFoldedHaystack === null) {
      punctuationFoldedHaystack = ANY_PUNCT_RE.test(haystack)
        ? haystack.replace(APOSTROPHE_RE, "").replace(PUNCT_TO_SPACE_RE, " ")
        : haystack;
    }

    const cleanToken = ANY_PUNCT_RE.test(token)
      ? token.replace(APOSTROPHE_RE, "").replace(PUNCT_TO_SPACE_RE, " ").trim()
      : token;
    if (!cleanToken) continue;
    if (
      (punctuationFoldedHaystack !== haystack || cleanToken !== token) &&
      punctuationFoldedHaystack.includes(cleanToken)
    ) {
      continue;
    }

    const qStem = stemNormalizedToken(cleanToken);
    if (qStem && qStem !== cleanToken && punctuationFoldedHaystack.includes(qStem)) {
      continue;
    }

    if (cachedWords === null) {
      cachedWords = punctuationFoldedHaystack.split(/\s+/);
    }

    const firstChar = cleanToken[0];
    const secondChar = cleanToken[1];
    const checkFuzzy = cleanToken.length >= 5;
    let tokenMatched = false;

    for (let idx = 0; idx < cachedWords.length; idx++) {
      const word = cachedWords[idx];
      if (!word) continue;
      const w0 = word[0];
      const couldMatchStem = w0 === firstChar;
      const couldMatchTranspose = checkFuzzy && w0 === secondChar && word[1] === firstChar;
      if (!couldMatchStem && !couldMatchTranspose) continue;

      if (couldMatchStem && qStem && stemNormalizedToken(word) === qStem) {
        tokenMatched = true;
        break;
      }
      if (
        checkFuzzy &&
        word.length >= 5 &&
        Math.abs(word.length - cleanToken.length) <= 1 &&
        isWithinEditDistanceOneNormalized(cleanToken, word)
      ) {
        tokenMatched = true;
        break;
      }
    }
    if (!tokenMatched) return false;
  }

  return true;
}

export interface WeightedRecipeSearchEntry {
  titleNorm: string;
  titlePadded: string;
  titleWords: Set<string>;
  titleStems: Set<string>;
  metaNorm: string;
  metaPadded: string;
  metaWords: Set<string>;
  metaStems: Set<string>;
  ingredientNorm: string;
  ingredientPadded: string;
  ingredientWords: Set<string>;
  ingredientStems: Set<string>;
  bodyNorm: string;
  bodyPadded: string;
  bodyWords: Set<string>;
  bodyStems: Set<string>;
  stepsNorm: string;
  stepsPadded: string;
  stepsWords: Set<string>;
  stepsStems: Set<string>;
  allRaw: string;
  salientLongTokens: string[];
}

export function buildWeightedRecipeSearchIndex(
  recipes: Recipe[]
): Map<Recipe, WeightedRecipeSearchEntry> {
  const index = new Map<Recipe, WeightedRecipeSearchEntry>();

  for (const recipe of recipes) {
    const titleNorm = normalizeTokenText(recipe.title || "");
    const metaNorm = normalizeTokenText(
      [recipe.cuisine || "", recipe.mealType || ""].filter(Boolean).join(" ")
    );

    const ingParts: string[] = [];
    if (Array.isArray(recipe.ingredients)) {
      for (const ing of recipe.ingredients) {
        if (ing && typeof ing.name === "string" && ing.name) {
          ingParts.push(ing.name);
        }
        if (ing && typeof ing.group === "string" && ing.group) {
          ingParts.push(ing.group);
        }
      }
    }
    const ingredientNorm = normalizeTokenText(ingParts.join(" "));
    const bodyNorm = normalizeTokenText(
      [recipe.description || "", recipe.notes || ""].filter(Boolean).join(" ")
    );
    const stepParts: string[] = Array.isArray(recipe.instructions)
      ? recipe.instructions.filter((s): s is string => typeof s === "string" && s.length > 0)
      : [];
    const stepsNorm = normalizeTokenText(stepParts.join(" "));

    const titleData = collectWordsAndStems(titleNorm);
    const metaData = collectWordsAndStems(metaNorm);
    const ingData = collectWordsAndStems(ingredientNorm);
    const bodyData = collectWordsAndStems(bodyNorm);
    const stepsData = collectWordsAndStems(stepsNorm);

    const salientSet = new Set<string>();
    const salientLongTokens: string[] = [];
    for (const w of [...titleData.longWords, ...metaData.longWords, ...ingData.longWords]) {
      if (!salientSet.has(w)) {
        salientSet.add(w);
        salientLongTokens.push(w);
      }
    }

    const allRaw = normalizeSearchText(
      [
        recipe.title || "",
        recipe.description || "",
        recipe.cuisine || "",
        recipe.mealType || "",
        recipe.notes || "",
        ...ingParts,
        ...stepParts,
      ]
        .filter(Boolean)
        .join(" ")
    );

    index.set(recipe, {
      titleNorm,
      titlePadded: titleNorm ? ` ${titleNorm} ` : "",
      titleWords: titleData.words,
      titleStems: titleData.stems,
      metaNorm,
      metaPadded: metaNorm ? ` ${metaNorm} ` : "",
      metaWords: metaData.words,
      metaStems: metaData.stems,
      ingredientNorm,
      ingredientPadded: ingredientNorm ? ` ${ingredientNorm} ` : "",
      ingredientWords: ingData.words,
      ingredientStems: ingData.stems,
      bodyNorm,
      bodyPadded: bodyNorm ? ` ${bodyNorm} ` : "",
      bodyWords: bodyData.words,
      bodyStems: bodyData.stems,
      stepsNorm,
      stepsPadded: stepsNorm ? ` ${stepsNorm} ` : "",
      stepsWords: stepsData.words,
      stepsStems: stepsData.stems,
      allRaw,
      salientLongTokens,
    });
  }

  return index;
}

interface ParsedWeightedQuery {
  raw: string;
  cleanQuery: string;
  spacedPhrase: string;
  tokens: Array<{ token: string; stem: string; spacedToken: string }>;
}

let cachedWeightedQuery: ParsedWeightedQuery | null = null;

function getParsedWeightedQuery(rawQuery: string): ParsedWeightedQuery {
  if (cachedWeightedQuery && cachedWeightedQuery.raw === rawQuery) {
    return cachedWeightedQuery;
  }
  const cleanQuery = normalizeTokenText(rawQuery);
  const rawTokens = cleanQuery ? cleanQuery.split(/\s+/).filter(Boolean) : [];
  const parsed: ParsedWeightedQuery = {
    raw: rawQuery,
    cleanQuery,
    spacedPhrase: cleanQuery ? ` ${cleanQuery}` : "",
    tokens: rawTokens.map((token) => ({
      token,
      stem: stemNormalizedToken(token),
      spacedToken: ` ${token}`,
    })),
  };
  cachedWeightedQuery = parsed;
  return parsed;
}

/**
 * Scores a recipe against a search query. Returns 0 if any query token fails to match,
 * otherwise returns a positive relevance score prioritizing
 * title > metadata > ingredients > notes/body > instructions.
 */
export function scoreRecipeSearchMatch(
  entry: WeightedRecipeSearchEntry,
  rawQuery: string
): number {
  const { cleanQuery, spacedPhrase, tokens } = getParsedWeightedQuery(rawQuery);
  if (!cleanQuery || tokens.length === 0) return 1;

  let score = 0;

  // Phrase bonus for title (word-boundary safe via precomputed padded string)
  if (entry.titleNorm === cleanQuery) {
    score += 120;
  } else if (entry.titleNorm.startsWith(cleanQuery)) {
    score += 90;
  } else if (entry.titlePadded.includes(spacedPhrase)) {
    score += 70;
  }

  for (let i = 0; i < tokens.length; i++) {
    const { token, stem, spacedToken } = tokens[i];
    let tokenScore = 0;

    if (
      hasWordOrPrefixMatch(
        entry.titleWords,
        entry.titleStems,
        entry.titlePadded,
        token,
        stem,
        spacedToken
      )
    ) {
      tokenScore = 60;
    } else if (
      hasWordOrPrefixMatch(
        entry.metaWords,
        entry.metaStems,
        entry.metaPadded,
        token,
        stem,
        spacedToken
      )
    ) {
      tokenScore = 40;
    } else if (
      hasWordOrPrefixMatch(
        entry.ingredientWords,
        entry.ingredientStems,
        entry.ingredientPadded,
        token,
        stem,
        spacedToken
      )
    ) {
      tokenScore = 35;
    } else if (
      hasWordOrPrefixMatch(
        entry.bodyWords,
        entry.bodyStems,
        entry.bodyPadded,
        token,
        stem,
        spacedToken
      )
    ) {
      tokenScore = 15;
    } else if (
      hasWordOrPrefixMatch(
        entry.stepsWords,
        entry.stepsStems,
        entry.stepsPadded,
        token,
        stem,
        spacedToken
      )
    ) {
      tokenScore = 12;
    } else if (token.length >= 5) {
      for (const salient of entry.salientLongTokens) {
        if (
          Math.abs(salient.length - token.length) <= 1 &&
          (salient[0] === token[0] ||
            (salient[0] === token[1] && salient[1] === token[0])) &&
          isWithinEditDistanceOneNormalized(token, salient)
        ) {
          tokenScore = 10;
          break;
        }
      }
    }

    if (tokenScore === 0) {
      return 0;
    }
    score += tokenScore;
  }

  return score;
}
