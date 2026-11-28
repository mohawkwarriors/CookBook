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
