const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 0.5,
  "¼": 0.25,
  "¾": 0.75,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "⅛": 0.125,
  "⅜": 0.375,
  "⅝": 0.625,
  "⅞": 0.875,
};

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  "forty-five": 45,
  sixty: 60,
  "half a": 0.5,
  "half an": 0.5,
  "a half": 0.5,
};

function parseQuantityToken(raw: string): number {
  const s = raw.trim().toLowerCase();
  if (!s) return NaN;

  if (s in WORD_NUMBERS) {
    return WORD_NUMBERS[s];
  }

  // Mixed unicode fraction like "1½", "1 ½", or "1-½"
  const mixedUnicode = s.match(/^(\d+)\s*-?\s*([½¼¾⅓⅔⅛⅜⅝⅞])$/);
  if (mixedUnicode) {
    return parseInt(mixedUnicode[1], 10) + (UNICODE_FRACTIONS[mixedUnicode[2]] ?? 0);
  }

  // Standalone unicode fraction like "½"
  if (s in UNICODE_FRACTIONS) {
    return UNICODE_FRACTIONS[s];
  }

  // Mixed ASCII fraction like "1 1/2" or "1-1/2"
  const mixedAscii = s.match(/^(\d+)\s*[-\s]\s*(\d+)\/(\d+)$/);
  if (mixedAscii) {
    const denom = parseInt(mixedAscii[3], 10);
    if (denom > 0) {
      return parseInt(mixedAscii[1], 10) + parseInt(mixedAscii[2], 10) / denom;
    }
  }

  // Simple ASCII fraction like "1/2"
  const simpleAscii = s.match(/^(\d+)\/(\d+)$/);
  if (simpleAscii) {
    const denom = parseInt(simpleAscii[2], 10);
    if (denom > 0) {
      return parseInt(simpleAscii[1], 10) / denom;
    }
  }

  // Decimal or integer like "1.5" or "10"
  return parseFloat(s);
}

const NUMERIC_QTY_PART =
  "(?:\\d+\\s*-\\s*\\d+\\/\\d+|\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+\\s*-?\\s*[½¼¾⅓⅔⅛⅜⅝⅞]|[½¼¾⅓⅔⅛⅜⅝⅞]|\\d+(?:\\.\\d+)?)";

const WORD_QTY_PART =
  "(?:half\\s+an?|a\\s+half|forty-five|fifteen|twenty|thirty|forty|sixty|eleven|twelve|three|seven|eight|four|five|nine|one|two|six|ten|an|a)";

const QTY_PART = `(?:${NUMERIC_QTY_PART}|\\b${WORD_QTY_PART})`;

const FULL_UNIT_PART = "(?:days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)";

// Matches full-unit durations (including hyphenated adjectives like "10-minute",
// ranges like "10-15 minutes" / "10 to 12 minutes" / "1-1/2 to 2 hours")
// OR compact numeric durations like "1h 30m", "1h30m", "30m", "45s".
const DURATION_ATOM_REGEX = new RegExp(
  `(?<![\\d./a-zA-Z])(?:(${QTY_PART})(?:\\s*(?:[-–—]|to)\\s*(${QTY_PART}))?(?:\\s*[-]\\s*|\\s*)(${FULL_UNIT_PART})|(\\d+(?:\\.\\d+)?)\\s*(h|m|s))(?![a-zA-Z])`,
  "gi"
);

const STORAGE_SENTENCE_RE =
  /\b(?:store|leftovers?|keeps?|shelf\s+life|reheat|will\s+last|lasts?(?:\s+up\s+to)?|stays?\s+fresh)\b/i;

function maskStorageClauses(text: string): string {
  // Replace storage sentences with equal-length spaces so string offsets remain exact
  return text.replace(/[^.!?\n]+[.!?\n]?/g, (sentence) => {
    if (STORAGE_SENTENCE_RE.test(sentence)) {
      return " ".repeat(sentence.length);
    }
    return sentence;
  });
}

function unitToSecondsAndRank(rawUnit: string): { multiplier: number; rank: number } {
  const u = rawUnit.toLowerCase();
  if (u.startsWith("d")) return { multiplier: 86400, rank: 3 };
  if (u.startsWith("h")) return { multiplier: 3600, rank: 2 };
  if (u.startsWith("m")) return { multiplier: 60, rank: 1 };
  return { multiplier: 1, rank: 0 };
}

interface ParsedTimerSpan {
  start: number;
  end: number;
  seconds: number;
  lowestRank: number;
}

function parseTimerSpans(text: string): ParsedTimerSpan[] {
  if (!text) return [];
  const masked = maskStorageClauses(text);

  interface RawAtom {
    start: number;
    end: number;
    seconds: number;
    rank: number;
    isCompact: boolean;
  }

  const atoms: RawAtom[] = [];
  DURATION_ATOM_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = DURATION_ATOM_REGEX.exec(masked)) !== null) {
    const rawQty1 = match[1] ?? match[4];
    const rawQty2 = match[2];
    const rawUnit = match[3] ?? match[5];
    const isCompact = Boolean(match[5]);

    if (!rawQty1 || !rawUnit) continue;

    // Avoid false positives on ordinal "a second batch" / "a second time" / "the second half"
    if (
      !rawQty2 &&
      rawQty1.trim().toLowerCase() === "a" &&
      /^second$/i.test(rawUnit)
    ) {
      continue;
    }

    // For standalone single-letter compact units ("1h", "30m", "45s"), guard against
    // accidental matches like "5m" (meters) unless paired or preceded by cooking cue/whitespace
    if (isCompact) {
      const beforeChar = match.index > 0 ? masked[match.index - 1] : " ";
      if (beforeChar && !/[\s(\-,/]/.test(beforeChar) && !/[hms]/i.test(beforeChar)) {
        continue;
      }
      // Single-letter "m" could be meters/medium if number is tiny without adjacent "h"/"s" or time preposition
      if (rawUnit.toLowerCase() === "m") {
        const beforeSlice = masked.slice(Math.max(0, match.index - 16), match.index);
        const afterSlice = masked.slice(match.index + match[0].length, match.index + match[0].length + 8);
        const hasTimeContext =
          /\b(?:for|about|approx\.?|~|every|another|in|after)\s*$/i.test(beforeSlice) ||
          /\d\s*h\s*$/i.test(beforeSlice) ||
          /^\s*\d+\s*s\b/i.test(afterSlice);
        if (!hasTimeContext) continue;
      }
    }

    const low = parseQuantityToken(rawQty1);
    if (!Number.isFinite(low) || low <= 0) continue;

    const { multiplier, rank } = unitToSecondsAndRank(rawUnit);
    // For ranges ("10-15 minutes"), keep lower bound so cooks check early
    const seconds = Math.round(low * multiplier);
    if (seconds <= 0) continue;

    atoms.push({
      start: match.index,
      end: match.index + match[0].length,
      seconds,
      rank,
      isCompact,
    });
  }

  const spans: ParsedTimerSpan[] = [];
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (spans.length === 0) {
      spans.push({
        start: atom.start,
        end: atom.end,
        seconds: atom.seconds,
        lowestRank: atom.rank,
      });
      continue;
    }

    const prev = spans[spans.length - 1];
    const gap = masked.slice(prev.end, atom.start);

    // Case 1: Cross-unit range like "45 minutes to 1 hour" or "30 seconds - 1 minute"
    // or "1 hour to 1 hour 15 minutes": keep lower bound (prev), consume upper bound.
    if (/^\s*(?:[-–—]|to|or\s+up\s+to)\s*$/i.test(gap)) {
      prev.end = atom.end;
      // If upper bound is compound ("to 1 hour 15 minutes"), consume trailing smaller unit too
      while (i + 1 < atoms.length) {
        const nextAtom = atoms[i + 1];
        const nextGap = masked.slice(prev.end, nextAtom.start);
        if (
          nextAtom.rank < atom.rank &&
          /^(?:\s*|\s*,\s*|\s+and\s+)$/i.test(nextGap)
        ) {
          prev.end = nextAtom.end;
          i += 1;
        } else {
          break;
        }
      }
      continue;
    }

    // Case 2: Contiguous compound duration like "1 hour 30 minutes", "1 hr and 30 min",
    // "2 min 30 sec", "1h 30m", "1h30m"
    if (
      atom.rank < prev.lowestRank &&
      /^(?:\s*|\s*,\s*|\s+and\s+|\s*\+\s*)$/i.test(gap)
    ) {
      prev.seconds += atom.seconds;
      prev.end = atom.end;
      prev.lowestRank = atom.rank;
      continue;
    }

    // Case 3: Alternative phrasing like "25 minutes (or 35 minutes ...)"
    if (/^\s*,?\s*\(?\s*or\s+(?:about\s+|up\s+to\s+|ideally\s+)?$/i.test(gap)) {
      prev.end = atom.end;
      continue;
    }

    // Case 4: Separate distinct timer phase later in the step
    spans.push({
      start: atom.start,
      end: atom.end,
      seconds: atom.seconds,
      lowestRank: atom.rank,
    });
  }

  return spans;
}

export interface ExtractedStepTimer {
  label: string;
  seconds: number;
}

/**
 * Extracts all distinct cooking timer phases in a step, preserving contiguous
 * compound durations ("1 hour 30 minutes", "1h 30m") and cross-unit ranges
 * ("45 minutes to 1 hour" -> 45 min) without summing unrelated clauses.
 */
export function extractAllStepTimers(
  text: string,
  stepNumber?: number
): ExtractedStepTimer[] {
  if (!text || !text.trim()) return [];
  const spans = parseTimerSpans(text);
  if (spans.length === 0) return [];

  return spans.map((span) => ({
    label: extractActionLabelAtOffset(text, span.start, stepNumber),
    seconds: span.seconds,
  }));
}

/**
 * Extracts the primary (first) cooking step timer duration in integer seconds.
 * - Supports decimals ("1.5 hours"), ASCII/hyphenated/unicode fractions ("1/2 hr", "1-1/2 hours", "1½ hrs"),
 *   word numbers ("an hour", "half an hour"), compact ("1h 30m"), hyphenated ("10-minute rest"),
 *   and contiguous compound phrases ("1 hour 30 minutes", "2 min 30 sec").
 * - For ranges ("10-15 minutes", "45 minutes to 1 hour"), uses the lower bound so cooks check early.
 * - Never sums unrelated durations across separate clauses ("Bake 20 min, then cool 1 hr" -> 20 min).
 */
export function extractTimeInSeconds(text: string): number | null {
  if (!text) return null;
  const spans = parseTimerSpans(text);
  if (spans.length === 0) return null;
  return spans[0].seconds > 0 ? spans[0].seconds : null;
}

export function formatTimerSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;

  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/**
 * Deterministic 32-bit FNV-1a hash used to fingerprint a recipe step's text so
 * persisted timers invalidate cleanly if the recipe is edited underneath them.
 */
export function hashStepText(text: string): string {
  const normalized = (text || "").trim().replace(/\s+/g, " ");
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

interface ActionPattern {
  label: string;
  regex: RegExp;
}

// Ordered from specific multi-word actions to general verbs. Past participles like
// "preheated", "baked", "chilled" are intentionally excluded so phrases like
// "Bake in a preheated oven for 25 minutes" resolve to "Bake", not "Preheat".
const TIMER_ACTION_PATTERNS: ActionPattern[] = [
  { label: "Release pressure", regex: /\bnatural(?:ly)?\s+(?:pressure\s+)?release\b|\brelease\s+pressure\b/gi },
  { label: "Pressure cook", regex: /\bpressure[\s-]?cook(?:ing)?\b/gi },
  { label: "Slow cook", regex: /\bslow[\s-]?cook(?:ing)?\b/gi },
  { label: "Air fry", regex: /\bair[\s-]?fry(?:ing)?\b/gi },
  { label: "Stir-fry", regex: /\bstir[\s-]?fry(?:ing)?\b/gi },
  { label: "Deep fry", regex: /\bdeep[\s-]?fry(?:ing)?\b/gi },
  { label: "Cold ferment", regex: /\bcold[\s-]?(?:ferment(?:ing)?|proof(?:ing)?)\b/gi },
  { label: "Boil", regex: /\bbring(?:ing)?\s+to\s+(?:a\s+)?(?:gentle\s+|rolling\s+)?boil\b/gi },
  { label: "Rest", regex: /\blet\s+(?:it\s+)?(?:stand|rest|sit|settle)\b/gi },
  { label: "Cool", regex: /\blet\s+(?:it\s+)?cool\b|\bset\s+aside\s+to\s+cool\b/gi },
  { label: "Refrigerate", regex: /\brefrigerat(?:e|ing)\b/gi },
  { label: "Freeze", regex: /\bfreez(?:e|ing)\b/gi },
  { label: "Chill", regex: /\bchill(?:ing)?\b/gi },
  { label: "Marinate", regex: /\bmarinat(?:e|ing)\b/gi },
  { label: "Brine", regex: /\bbrin(?:e|ing)\b/gi },
  { label: "Ferment", regex: /\bferment(?:ing)?\b/gi },
  { label: "Autolyse", regex: /\bautolys(?:e|ing)\b/gi },
  { label: "Proof", regex: /\bproof(?:ing)?\b/gi },
  { label: "Rise", regex: /\brise\b|\brising\b|\bdouble\s+in\s+size\b/gi },
  { label: "Preheat", regex: /\bpreheat(?:ing)?\b/gi },
  { label: "Bake", regex: /\bbak(?:e|ing)\b/gi },
  { label: "Roast", regex: /\broast(?:ing)?\b/gi },
  { label: "Broil", regex: /\bbroil(?:ing)?\b/gi },
  { label: "Braise", regex: /\bbrais(?:e|ing)\b/gi },
  { label: "Simmer", regex: /\bsimmer(?:ing)?\b/gi },
  { label: "Microwave", regex: /\bmicrowav(?:e|ing)\b/gi },
  { label: "Caramelize", regex: /\bcarameliz(?:e|ing)\b/gi },
  { label: "Blanch", regex: /\bblanch(?:ing)?\b/gi },
  { label: "Poach", regex: /\bpoach(?:ing)?\b/gi },
  { label: "Steam", regex: /\bsteam(?:ing)?\b/gi },
  { label: "Sear", regex: /\bsear(?:ing)?\b/gi },
  { label: "Sauté", regex: /\bsaut[eé](?:ing)?\b/gi },
  { label: "Grill", regex: /\bgrill(?:ing)?\b/gi },
  { label: "Smoke", regex: /\bsmok(?:e|ing)\b/gi },
  { label: "Toast", regex: /\btoast(?:ing)?\b/gi },
  { label: "Reduce", regex: /\breduc(?:e|ing)\b/gi },
  { label: "Steep", regex: /\bsteep(?:ing)?\b/gi },
  { label: "Soak", regex: /\bsoak(?:ing)?\b/gi },
  { label: "Bloom", regex: /\bbloom(?:ing)?\b/gi },
  { label: "Thaw", regex: /\b(?:thaw|defrost)(?:ing)?\b/gi },
  { label: "Knead", regex: /\bknead(?:ing)?\b/gi },
  { label: "Whip", regex: /\bwhip(?:ping)?\b/gi },
  { label: "Beat", regex: /\bbeat(?:ing)?\b/gi },
  { label: "Whisk", regex: /\bwhisk(?:ing)?\b/gi },
  { label: "Process", regex: /\bprocess(?:ing)?\b|\bblend(?:ing)?\b|\bpulse\b/gi },
  { label: "Fry", regex: /\b(?:pan[\s-]?|shallow[\s-]?)?fry(?:ing)?\b/gi },
  { label: "Boil", regex: /\bboil\b/gi },
  { label: "Cool", regex: /\bcool(?:ing)?\b/gi },
  { label: "Rest", regex: /\brest(?:ing)?\b|\bstand(?:ing)?\b|\bset\s+aside\b|\bsit\b/gi },
  { label: "Cook", regex: /\bcook(?:ing)?\b/gi },
];

const LOCATION_FALLBACK_PATTERNS: ActionPattern[] = [
  { label: "Refrigerate", regex: /\bin\s+the\s+(?:fridge|refrigerator)\b/gi },
  { label: "Freeze", regex: /\bin\s+the\s+freezer\b/gi },
];

function findBestActionInSegment(segment: string): string | null {
  const cleaned = segment.trim();
  if (!cleaned) return null;

  let bestLabel: string | null = null;
  let bestEnd = -1;
  let bestLen = -1;

  for (const { label, regex } of TIMER_ACTION_PATTERNS) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(cleaned)) !== null) {
      const end = m.index + m[0].length;
      // Favor matches ending closer to the duration; break ties by longest (most specific)
      // phrase so "Pressure cook" always beats its substring "cook".
      if (end > bestEnd || (end === bestEnd && m[0].length > bestLen)) {
        bestEnd = end;
        bestLen = m[0].length;
        bestLabel = label;
      }
    }
  }

  if (bestLabel) return bestLabel;

  for (const { label, regex } of LOCATION_FALLBACK_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(cleaned)) return label;
  }

  return null;
}

function extractActionLabelAtOffset(
  stepText: string,
  durationOffset: number | null,
  stepNumber?: number
): string {
  const fallback =
    typeof stepNumber === "number" && Number.isFinite(stepNumber) && stepNumber > 0
      ? `Step ${Math.floor(stepNumber)}`
      : "Timer";

  if (!stepText || !stepText.trim()) return fallback;

  if (durationOffset !== null && durationOffset >= 0) {
    const before = stepText.slice(0, durationOffset);

    // 1. Narrowest clause: after the last punctuation or coordinating conjunction
    const narrowParts = before.split(/[.!?;,\n]+|\b(?:and|then)\b/i);
    for (let i = narrowParts.length - 1; i >= 0; i--) {
      const part = narrowParts[i].trim();
      if (!part) continue;
      const found = findBestActionInSegment(part);
      if (found) return found;
      // Only step back through one very short trailing filler like "covered," or "for"
      if (part.split(/\s+/).length > 3) break;
    }

    // 2. Full sentence before the duration
    const sentences = before.split(/[.!?\n]+/);
    const currentSentence = sentences[sentences.length - 1] || before;
    const inSentence = findBestActionInSegment(currentSentence);
    if (inSentence) return inSentence;

    // 3. Immediately following noun/verb (e.g. "a 10-minute rest", "for 10 minutes to steam")
    const afterClause = stepText.slice(durationOffset, durationOffset + 48).split(/[.!?;,\n]+/)[0] || "";
    const inAfter = findBestActionInSegment(afterClause);
    if (inAfter) return inAfter;
  }

  // 4. Fallback: scan entire step text
  return findBestActionInSegment(stepText) ?? fallback;
}

/**
 * Infers a concise culinary label describing what a step timer is for
 * (e.g. "Bake", "Rest", "Refrigerate", "Simmer", "Proof").
 * Inspects the clause immediately preceding the first duration first so
 * multi-action steps like "Transfer to a rack and let rest for 15 minutes"
 * resolve to "Rest" instead of "Transfer".
 */
export function extractTimerActionLabel(stepText: string, stepNumber?: number): string {
  if (!stepText || !stepText.trim()) {
    return typeof stepNumber === "number" && Number.isFinite(stepNumber) && stepNumber > 0
      ? `Step ${Math.floor(stepNumber)}`
      : "Timer";
  }
  const spans = parseTimerSpans(stepText);
  return extractActionLabelAtOffset(stepText, spans[0]?.start ?? null, stepNumber);
}

function getLocalDayDiffMs(targetMs: number, referenceMs: number): number {
  const target = new Date(targetMs);
  const ref = new Date(referenceMs);
  const targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  return Math.round((targetMidnight.getTime() - refMidnight.getTime()) / 86_400_000);
}

const TIMER_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

const TIMER_WEEKDAY_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
});

/**
 * Formats a wall-clock finish timestamp for notification text:
 * - Same day: "6:42 PM"
 * - Tomorrow: "Tomorrow at 8:00 AM"
 * - Later days: "Tue at 8:00 AM"
 */
export function formatTimerFinishTime(endTimeMs: number, nowMs: number = Date.now()): string {
  const target = new Date(endTimeMs);
  const timeStr = TIMER_TIME_FORMATTER.format(target);

  const dayDiff = getLocalDayDiffMs(endTimeMs, nowMs);
  if (dayDiff === 0) return timeStr;
  if (dayDiff === 1) return `Tomorrow at ${timeStr}`;

  const weekday = TIMER_WEEKDAY_FORMATTER.format(target);
  return `${weekday} at ${timeStr}`;
}

/**
 * Formats a duration in seconds as concise human-readable words for alerts
 * (e.g. "25 min", "1 hr 30 min", "45 sec").
 */
export function formatTimerDurationWords(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;

  if (h > 0 && m > 0) return `${h} hr ${m} min`;
  if (h > 0) return `${h} hr`;
  if (m > 0 && s > 0 && m < 10) return `${m} min ${s} sec`;
  if (m > 0) return `${m} min`;
  return `${s} sec`;
}

let sharedTimerAudioCtx: AudioContext | null = null;
let audioSuspendTimer: ReturnType<typeof setTimeout> | null = null;

function getTimerAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedTimerAudioCtx || sharedTimerAudioCtx.state === "closed") {
    sharedTimerAudioCtx = new AudioCtx();
  }
  return sharedTimerAudioCtx;
}

function scheduleAudioSuspend(delayMs: number): void {
  if (audioSuspendTimer !== null) {
    clearTimeout(audioSuspendTimer);
    audioSuspendTimer = null;
  }
  audioSuspendTimer = setTimeout(() => {
    audioSuspendTimer = null;
    if (sharedTimerAudioCtx && sharedTimerAudioCtx.state === "running") {
      sharedTimerAudioCtx.suspend().catch(() => {});
    }
  }, delayMs);
}

/**
 * Unlocks/resumes the shared AudioContext during a user gesture (e.g. tapping Start)
 * so the completion chime plays reliably on mobile browsers minutes later, then
 * yields audio hardware back to the OS shortly after unlocking.
 */
export function primeTimerChime(): void {
  try {
    const ctx = getTimerAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx
        .resume()
        .then(() => scheduleAudioSuspend(300))
        .catch(() => {});
    }
  } catch {
    // Ignore audio context restrictions
  }
}

/**
 * Plays a soft, warm two-note bell chime (D5 -> A5) when a step timer finishes,
 * paired with a gentle haptic pulse on supported mobile devices, then cleanly
 * disconnects nodes and suspends the AudioContext to avoid holding mobile audio hardware.
 */
export function playTimerChime(): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([70, 50, 110]);
    }
  } catch {
    // Ignore vibration permission errors
  }

  try {
    const ctx = getTimerAudioContext();
    if (!ctx) return;

    if (audioSuspendTimer !== null) {
      clearTimeout(audioSuspendTimer);
      audioSuspendTimer = null;
    }

    const triggerNotes = () => {
      const now = ctx.currentTime;
      const notes = [
        { freq: 587.33, start: 0, duration: 0.55, peak: 0.22 }, // D5
        { freq: 880.0, start: 0.19, duration: 0.85, peak: 0.2 }, // A5
        { freq: 1174.66, start: 0.19, duration: 0.65, peak: 0.06 }, // soft D6 harmonic shimmer
      ];

      let remainingNodes = notes.length;
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.0001, now + n.start);
        gain.gain.linearRampToValueAtTime(n.peak, now + n.start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + n.start + n.duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.onended = () => {
          try {
            osc.disconnect();
            gain.disconnect();
          } catch {
            // ignore disconnect errors
          }
          remainingNodes -= 1;
          if (remainingNodes <= 0) {
            scheduleAudioSuspend(150);
          }
        };
        osc.start(now + n.start);
        osc.stop(now + n.start + n.duration + 0.02);
      }

      // Safety net in case onended does not fire on an exotic audio implementation
      scheduleAudioSuspend(1_400);
    };

    if (ctx.state === "suspended") {
      ctx.resume().then(triggerNotes).catch(() => {});
    } else {
      triggerNotes();
    }
  } catch {
    // AudioContext permission guard
  }
}
