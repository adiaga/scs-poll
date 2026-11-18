import crypto from "node:crypto";
import type { AnswerRecord } from "../types/quiz";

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

function headers(): Record<string, string> {
  const key = process.env.KLAVIYO_PRIVATE_API_KEY;
  if (!key) throw new Error("KLAVIYO_PRIVATE_API_KEY not set");
  return {
    Authorization: `Klaviyo-API-Key ${key}`,
    "Content-Type": "application/json",
    revision: "2025-04-01",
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

/** Update custom profile properties on an existing profile (found by email). */
export async function updateProfileProperties(
  email: string,
  properties: Record<string, unknown>,
): Promise<void> {
  if (!enabled() || Object.keys(properties).length === 0) return;
  try {
    const filter = encodeURIComponent(`equals(email,"${email}")`);
    const res = await fetch(`${API}/profiles/?filter=${filter}`, { headers: headers() });
    if (!res.ok) {
      console.error(`[klaviyo] profile lookup -> ${res.status}`);
      return;
    }
    const body = (await res.json()) as {
      data?: Array<{ id: string }>;
    };
    const profileId = body.data?.[0]?.id;
    if (!profileId) {
      // Profile does not exist yet — create it with properties.
      await post("/profiles/", {
        data: {
          type: "profile",
          attributes: { email, properties },
        },
      });
      return;
    }
    const patch = await fetch(`${API}/profiles/${profileId}`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify({
        data: {
          type: "profile",
          id: profileId,
          attributes: { properties },
        },
      }),
    });
    if (!patch.ok) console.error(`[klaviyo] profile patch -> ${patch.status}`);
  } catch (err) {
    console.error("[klaviyo] updateProfileProperties failed", err instanceof Error ? err.message : err);
  }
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

export const klaviyoEventNames = eventBase;

/** Short, opaque session reference safe to include in properties. */
export function sessionRef(sessionId: string): string {
  return crypto.createHash("sha256").update(sessionId).digest("hex").slice(0, 12);
}
