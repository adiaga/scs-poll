import crypto from "node:crypto";
import type { AnswerRecord, QuizDefinition } from "../types/quiz";

/**
 * Server-side Klaviyo integration (docs.md §5.6).
 *
 * - Events (private key): Started/Completed/Abandoned SCS Quiz, Completed SCS Survey
 * - Profile properties: SCS_Quiz_<quiz>_<field>; surveys can map legacy ZigPoll_* names
 *
 * All calls are best-effort: failures are logged and never break a request.
 * No PII (email/phone) is ever logged.
 */

const API = "https://a.klaviyo.com/api";
/** Must be a date Klaviyo has published, or every call returns 404. */
const API_REVISION = "2026-10-15";

function headers(): Record<string, string> {
  const key = process.env.KLAVIYO_PRIVATE_API_KEY;
  if (!key) throw new Error("KLAVIYO_PRIVATE_API_KEY not set");
  return {
    Authorization: `Klaviyo-API-Key ${key}`,
    "Content-Type": "application/json",
    revision: API_REVISION,
  };
}

const enabled = () => Boolean(process.env.KLAVIYO_PRIVATE_API_KEY);

async function post(path: string, body: unknown): Promise<unknown | null> {
  if (!enabled()) return null;
  try {
    const res = await fetch(`${API}${path}`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok && res.status !== 201 && res.status !== 200) {
      console.error(`[klaviyo] ${path} -> ${res.status} ${await res.text().catch(() => "")}`);
      return null;
    }
    return await res.json().catch(() => null);
  } catch (err) {
    console.error(`[klaviyo] ${path} failed`, err instanceof Error ? err.message : err);
    return null;
  }
}

export interface KlaviyoEvent {
  name: string;
  email: string;
  properties: Record<string, unknown>;
}

export async function trackEvent(event: KlaviyoEvent): Promise<void> {
  await post("/events/", {
    data: {
      type: "event",
      attributes: {
        metric: { data: { type: "metric", attributes: { name: event.name } } },
        profile: { data: { type: "profile", attributes: { email: event.email } } },
        properties: event.properties,
        time: new Date().toISOString(),
      },
    },
  });
}

/**
 * Sets custom profile properties, creating the profile if needed. One upsert
 * call: a separate look-up then create races the event call, which creates the
 * profile for a first-time buyer, and the create then fails with 409.
 */
export async function updateProfileProperties(
  email: string,
  properties: Record<string, unknown>,
): Promise<void> {
  if (Object.keys(properties).length === 0) return;
  await post("/profile-import/", {
    data: { type: "profile", attributes: { email, properties } },
  });
}

/* ------------------------------------------------------------------ */
/* Typed event helpers                                                 */
/* ------------------------------------------------------------------ */

const eventBase = {
  quizStart: "Started SCS Quiz",
  quizComplete: "Completed SCS Quiz",
  quizAbandoned: "Abandoned SCS Quiz",
  surveyComplete: "Completed SCS Survey",
};

/** Legacy Zigpoll-style property names can be preserved per survey (docs.md §5.6). */
export function answerProperties(
  quizName: string,
  answers: AnswerRecord[],
  legacyMap?: Record<string, string>,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  const slug = quizName.replace(/[^a-zA-Z0-9]+/g, "_");
  for (const a of answers) {
    const key = legacyMap?.[a.questionId] ?? `SCS_Quiz_${slug}_${a.questionId}`;
    const value = Array.isArray(a.answer.value)
      ? a.answer.value.join(",")
      : typeof a.answer.value === "string"
        ? a.answer.value
        : a.answer.otherText
          ? a.answer.otherText
          : a.answer.value;
    props[key] = value;
  }
  return props;
}

/** Survey profile properties: SCS_Quiz_<questionId>, with option labels as values. */
export function surveyProperties(
  definition: QuizDefinition | null,
  answers: AnswerRecord[],
): Record<string, string> {
  const props: Record<string, string> = {};
  for (const { questionId, answer } of answers) {
    const step = definition?.steps.find((s) => s.type === "question" && s.questionId === questionId);
    const options = step?.type === "question" ? (step.options ?? []) : [];
    const label = (id: string): string =>
      options.find((o) => o.id === id)?.label ?? (id === "__other__" ? "Other" : id);
    const value = Array.isArray(answer.value)
      ? answer.value.map(label).join(", ")
      : typeof answer.value === "string"
        ? label(answer.value)
        : "";
    const text = [value, answer.otherText].filter(Boolean).join(" — ");
    if (text) props[`SCS_Quiz_${questionId}`] = text;
  }
  return props;
}

/**
 * Post-purchase surveys send nothing to Klaviyo (no event, no profile
 * properties) because Zigpoll does not either. KLAVIYO_SURVEY_SYNC=true
 * turns both on.
 */
export function surveySyncEnabled(): boolean {
  return process.env.KLAVIYO_SURVEY_SYNC === "true" && enabled();
}

export async function syncSurveyProperties(
  email: string,
  definition: QuizDefinition | null,
  answers: AnswerRecord[],
): Promise<void> {
  await updateProfileProperties(email, surveyProperties(definition, answers));
}

export const klaviyoEventNames = eventBase;

/** Short, opaque session reference safe to include in properties. */
export function sessionRef(sessionId: string): string {
  return crypto.createHash("sha256").update(sessionId).digest("hex").slice(0, 12);
}
