/**
 * Public storefront API client (see docs/contracts.md).
 *
 * Every call is best-effort: network failures, non-2xx responses and JSON
 * parse errors all resolve to null/false and never throw — the runtime must
 * never break the page it is embedded in.
 */

import type {
  CreateSessionRequest,
  FitmentMakesResponse,
  FitmentModelsResponse,
  FitmentYearsResponse,
  LeadSubmissionRequest,
  PublicEventRequest,
  PublicQuizResponse,
  QuizResultsResponse,
  RecordAnswerRequest,
  SessionResponse,
} from "./types";

/**
 * Same-origin fallback for the app base URL. Kept as a constant so the
 * production app domain can be wired in one place later.
 */
export const DEFAULT_APP_URL = "";

/* ------------------------------------------------------------------ */
/* Preview mode (docs.md §5.1: preview never writes production data)  */
/* ------------------------------------------------------------------ */

/**
 * Set when the runtime mounts with data-preview="true" (the admin's live
 * preview page). All writes — session create, answers, events, lead,
 * Klaviyo subscribe — are suppressed; reads (definition, fitment) stay live.
 */
let previewMode = false;

export function setPreviewMode(value: boolean): void {
  previewMode = value;
}

export function isPreviewMode(): boolean {
  return previewMode;
}

/** App URL precedence: data-app-url attribute → window override → default. */
export function resolveAppUrl(candidate: string | null | undefined): string {
  const fromWindow =
    typeof window !== "undefined" && window.__SCS_QUIZ_APP_URL__
      ? window.__SCS_QUIZ_APP_URL__.trim()
      : "";
  const raw = (candidate && candidate.trim()) || fromWindow || DEFAULT_APP_URL;
  return raw.replace(/\/+$/, "");
}

function url(appUrl: string, path: string): string {
  return `${appUrl}${path}`;
}

export function sessionEndpoint(appUrl: string, sessionId: string, suffix: string): string {
  return url(appUrl, `/api/public/sessions/${encodeURIComponent(sessionId)}/${suffix}`);
}

async function getJSON<T>(u: string): Promise<T | null> {
  try {
    const res = await fetch(u, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function postJSON(u: string, body: unknown): Promise<boolean> {
  if (previewMode) return true; // preview never writes
  try {
    const res = await fetch(u, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function postJSONRes<T>(u: string, body: unknown): Promise<T | null> {
  if (previewMode) return null; // preview never writes; callers fall back
  try {
    const res = await fetch(u, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/* GET /api/public/quizzes/:slug?shop=<shop> — null when not live/unreachable. */
export function fetchQuiz(appUrl: string, slug: string, shop: string): Promise<PublicQuizResponse | null> {
  const qs = shop ? `?shop=${encodeURIComponent(shop)}` : "";
  return getJSON<PublicQuizResponse>(
    url(appUrl, `/api/public/quizzes/${encodeURIComponent(slug)}${qs}`)
  );
}

/* POST /api/public/sessions */
export function createSession(appUrl: string, req: CreateSessionRequest): Promise<SessionResponse | null> {
  return postJSONRes<SessionResponse>(url(appUrl, "/api/public/sessions"), req);
}

/* POST /api/public/sessions/:id/answers → 204 (partial capture). */
export function postAnswer(appUrl: string, sessionId: string, req: RecordAnswerRequest): Promise<boolean> {
  return postJSON(sessionEndpoint(appUrl, sessionId, "answers"), req);
}

/* POST /api/public/sessions/:id/events → 204 (fire-and-forget). */
export function postEvent(appUrl: string, sessionId: string, req: PublicEventRequest): Promise<boolean> {
  return postJSON(sessionEndpoint(appUrl, sessionId, "events"), req);
}

/* POST /api/public/sessions/:id/lead → 204. */
export function postLead(
  appUrl: string,
  sessionId: string,
  req: LeadSubmissionRequest
): Promise<boolean> {
  return postJSON(sessionEndpoint(appUrl, sessionId, "lead"), req);
}

/* POST /api/public/sessions/:id/complete → QuizResultsResponse. */
export function completeSession(
  appUrl: string,
  sessionId: string,
  endScreenId: string
): Promise<QuizResultsResponse | null> {
  return postJSONRes<QuizResultsResponse>(sessionEndpoint(appUrl, sessionId, "complete"), {
    endScreenId,
  });
}

/* ------------------------------------------------------------------ */
/* YMM fitment (questionType "ymm", ymm.source === "api")             */
/* ------------------------------------------------------------------ */

export function fitmentYears(appUrl: string): Promise<number[] | null> {
  return getJSON<FitmentYearsResponse>(url(appUrl, "/api/public/fitment/years")).then(
    (r) => r?.years ?? null
  );
}

export function fitmentMakes(appUrl: string, year: string): Promise<string[] | null> {
  return getJSON<FitmentMakesResponse>(
    url(appUrl, `/api/public/fitment/makes?year=${encodeURIComponent(year)}`)
  ).then((r) => r?.makes ?? null);
}

export function fitmentModels(appUrl: string, year: string, make: string): Promise<string[] | null> {
  return getJSON<FitmentModelsResponse>(
    url(
      appUrl,
      `/api/public/fitment/models?year=${encodeURIComponent(year)}&make=${encodeURIComponent(make)}`
    )
  ).then((r) => r?.models ?? null);
}

/* ------------------------------------------------------------------ */
/* Klaviyo client subscribe API (browser, public key, best-effort)    */
/* ------------------------------------------------------------------ */

export interface KlaviyoSubscribeArgs {
  publicKey: string;
  email?: string;
  /** Phone is only subscribed when the shopper ticked the SMS box. */
  phone?: string;
  emailListId?: string;
  smsListId?: string;
}

/**
 * POST https://a.klaviyo.com/client/subscriptions/?company_id=<publicKey>
 * Best-effort by design: failures are swallowed so capture never blocks.
 */
export async function klaviyoSubscribe(args: KlaviyoSubscribeArgs): Promise<void> {
  if (previewMode) return; // preview never subscribes anyone
  const endpoint = `https://a.klaviyo.com/client/subscriptions/?company_id=${encodeURIComponent(
    args.publicKey
  )}`;
  const payloads: Array<Record<string, unknown>> = [];
  if (args.email && args.emailListId) {
    payloads.push({
      data: {
        type: "subscription",
        attributes: {
          list_id: args.emailListId,
          custom_source: "scs-quiz",
          email: args.email,
        },
        properties: {},
      },
    });
  }
  if (args.phone && args.smsListId) {
    payloads.push({
      data: {
        type: "subscription",
        attributes: {
          list_id: args.smsListId,
          custom_source: "scs-quiz",
          phone_number: args.phone,
        },
        properties: {},
      },
    });
  }
  for (const data of payloads) {
    try {
      await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(data),
        keepalive: true,
      });
    } catch {
      /* best-effort — never block the flow on Klaviyo */
    }
  }
}
