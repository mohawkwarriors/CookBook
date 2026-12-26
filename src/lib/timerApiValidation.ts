import {
  isAllowedPushEndpoint,
  PushSubscriptionData,
  validatePushSubscriptionInput,
  validateVapidSubject,
  WebPushPayload,
} from "./webPush";

export const MIN_TIMER_REMAINING_MS = 1_000;
export const MAX_TIMER_REMAINING_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (supports multi-day cold ferments)
export const MAX_TIMERS_PER_DEVICE = 20;

export interface ValidatedScheduleRequest {
  timerId: string;
  revision: string;
  remainingMs: number;
  subscription: PushSubscriptionData;
  payload: WebPushPayload;
}

export interface ValidatedCancelRequest {
  timerId: string;
  revision?: string;
  endpoint: string;
}

function clampString(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

function sanitizePath(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && trimmed.length <= 240) {
    return trimmed;
  }
  return "/";
}

export function getVapidConfig(env: {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}): { enabled: true; publicKey: string; privateKey: string; subject: string } | { enabled: false } {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() || "";
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() || "";
  const subject = env.VAPID_SUBJECT?.trim() || "";
  if (!publicKey || !privateKey || !validateVapidSubject(subject)) {
    return { enabled: false };
  }
  return { enabled: true, publicKey, privateKey, subject };
}

export function parseScheduleTimerRequest(
  body: unknown
):
  | { ok: true; data: ValidatedScheduleRequest; error?: undefined }
  | { ok: false; error: string; data?: undefined } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Invalid JSON request body." };
  }
  const b = body as Record<string, unknown>;

  const timerId = typeof b.timerId === "string" ? b.timerId.trim() : "";
  if (!timerId || timerId.length > 160) {
    return { ok: false, error: "Invalid timerId." };
  }

  const revision = typeof b.revision === "string" ? b.revision.trim() : "";
  if (!revision || revision.length > 80) {
    return { ok: false, error: "Invalid revision." };
  }

  const rawRemaining = Number(b.remainingMs);
  if (!Number.isFinite(rawRemaining) || rawRemaining < MIN_TIMER_REMAINING_MS) {
    return { ok: false, error: "remainingMs must be at least 1000ms." };
  }
  const remainingMs = Math.min(MAX_TIMER_REMAINING_MS, Math.round(rawRemaining));

  if (!validatePushSubscriptionInput(b.subscription)) {
    return { ok: false, error: "Invalid or disallowed push subscription." };
  }

  const rawPayload = (b.payload ?? {}) as Record<string, unknown>;
  const payload: WebPushPayload = {
    title: clampString(rawPayload.title, "Timer Done · Cookbook", 110),
    body: clampString(rawPayload.body, "Your cooking timer is finished.", 200),
    timerId,
    url: sanitizePath(rawPayload.url),
    actionLabel: clampString(rawPayload.actionLabel, "", 32) || undefined,
  };

  return {
    ok: true,
    data: {
      timerId,
      revision,
      remainingMs,
      subscription: b.subscription,
      payload,
    },
  };
}

export function parseCancelTimerRequest(
  body: unknown
):
  | { ok: true; data: ValidatedCancelRequest; error?: undefined }
  | { ok: false; error: string; data?: undefined } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Invalid JSON request body." };
  }
  const b = body as Record<string, unknown>;

  const timerId = typeof b.timerId === "string" ? b.timerId.trim() : "";
  if (!timerId || timerId.length > 160) {
    return { ok: false, error: "Invalid timerId." };
  }

  const endpoint = typeof b.endpoint === "string" ? b.endpoint.trim() : "";
  if (!endpoint || !isAllowedPushEndpoint(endpoint)) {
    return { ok: false, error: "Invalid or disallowed push endpoint." };
  }

  const revision =
    typeof b.revision === "string" && b.revision.trim() && b.revision.trim().length <= 80
      ? b.revision.trim()
      : undefined;

  return {
    ok: true,
    data: { timerId, revision, endpoint },
  };
}

export async function hashEndpointForRouting(endpoint: string): Promise<string> {
  const bytes = new TextEncoder().encode(endpoint);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
