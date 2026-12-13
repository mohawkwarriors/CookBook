export interface GeminiModelSpec {
  id: string;
  thinkingLevel?: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";
  sendTemperature?: boolean;
}

export const DEFAULT_GEMINI_MODELS: GeminiModelSpec[] = [
  { id: "gemini-4-hydrogen", thinkingLevel: "LOW", sendTemperature: false },
  { id: "gemini-flash-latest", sendTemperature: false },
  { id: "gemini-flash-lite-latest", sendTemperature: false },
  { id: "gemini-3.8-flash", thinkingLevel: "LOW", sendTemperature: false },
  { id: "gemini-3.5-flash-lite", thinkingLevel: "MINIMAL", sendTemperature: false },
  { id: "gemini-3.1-flash-lite", thinkingLevel: "MINIMAL", sendTemperature: false },
];

const DISCOVERY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
let cachedDiscoveredModels: GeminiModelSpec[] | null = null;
let cachedDiscoveredAt = 0;

function resolveFetch(customFetch?: typeof fetch): typeof fetch {
  if (customFetch) {
    return (...args: Parameters<typeof fetch>) => customFetch(...args);
  }
  return (...args: Parameters<typeof fetch>) => fetch(...args);
}

export function resetDiscoveredGeminiModelsCache(): void {
  cachedDiscoveredModels = null;
  cachedDiscoveredAt = 0;
}

export function buildGeminiModelChain(
  preferredModel?: string,
  baseModels: GeminiModelSpec[] = DEFAULT_GEMINI_MODELS
): GeminiModelSpec[] {
  const result: GeminiModelSpec[] = [];
  const seen = new Set<string>();

  const rawPreferred = typeof preferredModel === "string" ? preferredModel.trim() : "";
  const cleanPreferred = rawPreferred.replace(/^models\//i, "").trim();

  if (cleanPreferred) {
    seen.add(cleanPreferred);
    result.push({
      id: cleanPreferred,
      ...(cleanPreferred.toLowerCase().endsWith("-latest") ? {} : { thinkingLevel: "LOW" as const }),
      sendTemperature: false,
    });
  }

  for (const spec of baseModels) {
    if (!spec?.id || seen.has(spec.id)) continue;
    seen.add(spec.id);
    result.push(spec);
  }

  return result;
}

export function isModelUnavailableError(status: number, errText: string): boolean {
  if (status === 404 || status === 410) return true;
  if (status === 400) {
    return /\b(?:not found|no longer supported|deprecated|invalid model|unsupported model|is not found for api version)\b/i.test(
      errText || ""
    );
  }
  return false;
}

const EXCLUDED_LIVE_MODEL_RE =
  /(?:embedding|aqa|imagen|veo|lyria|genie|tts|live|audio|transcribe|robotics|computer-use|image|vision|nano-banana|omni|learnlm|deep-research|exp-)/i;

function scoreDiscoveredGeminiModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  let score = 0;

  const verMatch = lower.match(/^gemini-(\d+)(?:\.(\d+))?/);
  if (verMatch) {
    const major = parseInt(verMatch[1], 10);
    const minor = verMatch[2] ? parseInt(verMatch[2], 10) : 0;
    score += major * 1000 + minor * 10;
  }

  if (/\b(?:hydrogen|flash-lite|flash)\b|-hydrogen\b|-flash-lite\b|-flash\b/.test(lower)) {
    score += 120;
  } else if (/\bneon\b|-neon\b/.test(lower)) {
    score += 80;
  }

  if (lower.endsWith("-latest")) {
    score += 40;
  }

  if (/(?:^|-)(?:pro|ultra|carbon)(?:-|$)/.test(lower)) {
    score -= 60;
  }

  if (/-(?:preview|exp)(?:-|$)|-\d{3,4}$/.test(lower)) {
    score -= 50;
  }

  return score;
}

export async function discoverLiveGeminiModels(options: {
  apiKey: string;
  excludeIds: Set<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GeminiModelSpec[]> {
  const apiKey = (options.apiKey || "").trim();
  if (!apiKey) return [];

  if (cachedDiscoveredModels && Date.now() - cachedDiscoveredAt < DISCOVERY_CACHE_TTL_MS) {
    return cachedDiscoveredModels.filter((m) => !options.excludeIds.has(m.id)).slice(0, 2);
  }

  const fetchImpl = resolveFetch(options.fetchImpl);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 2_500;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
      {
        method: "GET",
        headers: {
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return [];
    }

    const payload = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const rawModels = Array.isArray(payload?.models) ? payload.models : [];
    const scored: Array<{ spec: GeminiModelSpec; score: number }> = [];
    const seen = new Set<string>();

    for (const item of rawModels) {
      const methods = Array.isArray(item?.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      if (!methods.includes("generateContent")) continue;

      const rawName = typeof item?.name === "string" ? item.name.trim() : "";
      const id = rawName.replace(/^models\//i, "").trim();
      if (!id || seen.has(id)) continue;
      if (!id.toLowerCase().startsWith("gemini-")) continue;
      if (EXCLUDED_LIVE_MODEL_RE.test(id)) continue;

      seen.add(id);
      scored.push({
        spec: { id, sendTemperature: false },
        score: scoreDiscoveredGeminiModel(id),
      });
    }

    scored.sort((a, b) => b.score - a.score || a.spec.id.localeCompare(b.spec.id));
    const ordered = scored.map((entry) => entry.spec);

    if (ordered.length > 0) {
      cachedDiscoveredModels = ordered;
      cachedDiscoveredAt = Date.now();
    }

    return ordered.filter((m) => !options.excludeIds.has(m.id)).slice(0, 2);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
