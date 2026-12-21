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

function parseQuantityToken(raw: string): number {
  const s = raw.trim();
  if (!s) return NaN;

  // Mixed unicode fraction like "1½" or "1 ½"
  const mixedUnicode = s.match(/^(\d+)\s*([½¼¾⅓⅔⅛⅜⅝⅞])$/);
  if (mixedUnicode) {
    return parseInt(mixedUnicode[1], 10) + (UNICODE_FRACTIONS[mixedUnicode[2]] ?? 0);
  }

  // Standalone unicode fraction like "½"
  if (s in UNICODE_FRACTIONS) {
    return UNICODE_FRACTIONS[s];
  }

  // Mixed ASCII fraction like "1 1/2"
  const mixedAscii = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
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

const QTY_PART =
  "(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+\\s*[½¼¾⅓⅔⅛⅜⅝⅞]|[½¼¾⅓⅔⅛⅜⅝⅞]|\\d+(?:\\.\\d+)?)";

const DURATION_REGEX = new RegExp(
  `(?<![\\d./])(${QTY_PART})(?:\\s*(?:[-–—]|to)\\s*${QTY_PART})?\\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b`,
  "gi"
);

/**
 * Extracts a cooking step timer duration in integer seconds.
 * - Supports decimals ("1.5 hours"), ASCII & unicode fractions ("1/2 hr", "1½ hours"),
 *   and compound phrases ("1 hour 30 minutes").
 * - For ranges ("10-15 minutes", "10 to 15 mins"), uses the lower bound so cooks check early.
 * - Captures the first occurrence per unit (hours, minutes, seconds) and sums them.
 */
export function extractTimeInSeconds(text: string): number | null {
  if (!text) return null;

  let hours: number | null = null;
  let minutes: number | null = null;
  let seconds: number | null = null;

  DURATION_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DURATION_REGEX.exec(text)) !== null) {
    const value = parseQuantityToken(match[1]);
    if (!Number.isFinite(value) || value <= 0) continue;

    const unit = match[2].toLowerCase();
    if (unit.startsWith("h")) {
      if (hours === null) hours = value;
    } else if (unit.startsWith("m")) {
      if (minutes === null) minutes = value;
    } else if (unit.startsWith("s")) {
      if (seconds === null) seconds = value;
    }
  }

  const total = (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (seconds ?? 0);
  if (total <= 0) return null;
  return Math.round(total);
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
  { label: "Fry", regex: /\b(?:pan[\s-]?)?fry(?:ing)?\b/gi },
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

/**
 * Infers a concise culinary label describing what a step timer is for
 * (e.g. "Bake", "Rest", "Refrigerate", "Simmer", "Proof").
 * Inspects the clause immediately preceding the first duration first so
 * multi-action steps like "Transfer to a rack and let rest for 15 minutes"
 * resolve to "Rest" instead of "Transfer".
 */
export function extractTimerActionLabel(stepText: string, stepNumber?: number): string {
  const fallback =
    typeof stepNumber === "number" && Number.isFinite(stepNumber) && stepNumber > 0
      ? `Step ${Math.floor(stepNumber)}`
      : "Timer";

  if (!stepText || !stepText.trim()) return fallback;

  DURATION_REGEX.lastIndex = 0;
  const durationMatch = DURATION_REGEX.exec(stepText);

  if (durationMatch && typeof durationMatch.index === "number") {
    const before = stepText.slice(0, durationMatch.index);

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
  }

  // 3. Fallback: scan entire step text
  return findBestActionInSegment(stepText) ?? fallback;
}

function getLocalDayDiffMs(targetMs: number, referenceMs: number): number {
  const target = new Date(targetMs);
  const ref = new Date(referenceMs);
  const targetMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate());
  const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  return Math.round((targetMidnight.getTime() - refMidnight.getTime()) / 86_400_000);
}

/**
 * Formats a wall-clock finish timestamp for notification text:
 * - Same day: "6:42 PM"
 * - Tomorrow: "Tomorrow at 8:00 AM"
 * - Later days: "Tue at 8:00 AM"
 */
export function formatTimerFinishTime(endTimeMs: number, nowMs: number = Date.now()): string {
  const target = new Date(endTimeMs);
  const timeStr = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(target);

  const dayDiff = getLocalDayDiffMs(endTimeMs, nowMs);
  if (dayDiff === 0) return timeStr;
  if (dayDiff === 1) return `Tomorrow at ${timeStr}`;

  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(target);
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

/**
 * Unlocks/resumes the shared AudioContext during a user gesture (e.g. tapping Start)
 * so the completion chime plays reliably on mobile browsers minutes later.
 */
export function primeTimerChime(): void {
  try {
    const ctx = getTimerAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore audio context restrictions
  }
}

/**
 * Plays a soft, warm two-note bell chime (D5 -> A5) when a step timer finishes,
 * paired with a gentle haptic pulse on supported mobile devices.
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

    const triggerNotes = () => {
      const now = ctx.currentTime;
      const notes = [
        { freq: 587.33, start: 0, duration: 0.55, peak: 0.22 }, // D5
        { freq: 880.0, start: 0.19, duration: 0.85, peak: 0.2 }, // A5
        { freq: 1174.66, start: 0.19, duration: 0.65, peak: 0.06 }, // soft D6 harmonic shimmer
      ];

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
        osc.start(now + n.start);
        osc.stop(now + n.start + n.duration + 0.02);
      }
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
