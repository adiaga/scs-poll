/**
 * Backend client for the public survey API (docs/contracts.md, section
 * "Survey responses from the checkout extension").
 *
 *   POST /api/public/survey/token
 *        → { token: string }                 (signed submit token, docs.md §5.11)
 *   GET  /api/public/surveys/:slug?shop=<myshopifyDomain>
 *        → { survey: SurveyDefinition }      (live survey definition)
 *   POST /api/public/survey/answers
 *        → 204, SurveyAnswerSubmission payload (partial capture, per answer)
 *
 * The token endpoint is rate-limited; the answer endpoint rejects submits
 * without a valid token (400). The token is fetched once per render and
 * reused for every answer of that order.
 *
 * All calls are best-effort: failures throw to a single catch in the caller
 * and the survey hides itself rather than breaking the page it renders in.
 */

import type { SurveyAnswerSubmission, SurveyDefinition } from "./types";

interface SurveyDefinitionEnvelope {
  survey?: unknown;
}

interface SurveyTokenEnvelope {
  token?: unknown;
}

function isSurveyQuestion(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { id?: unknown; questionId?: unknown; title?: unknown };
  return (
    typeof candidate.id === "string" &&
    typeof candidate.questionId === "string" &&
    typeof candidate.title === "string"
  );
}

/** Runtime guard for the fetched survey definition (never trust the network). */
export function isSurveyDefinition(value: unknown): value is SurveyDefinition {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { schemaVersion?: unknown; questions?: unknown };
  return (
    typeof candidate.schemaVersion === "number" &&
    Array.isArray(candidate.questions) &&
    candidate.questions.every(isSurveyQuestion)
  );
}

/** Fetches the live survey definition for a shop. Throws on any failure. */
export async function fetchSurveyDefinition(
  appUrl: string,
  slug: string,
  shopDomain: string,
): Promise<SurveyDefinition> {
  const url =
    `${appUrl}/api/public/surveys/${encodeURIComponent(slug)}` +
    `?shop=${encodeURIComponent(shopDomain)}`;
  const response = await fetch(url);
  if (!response.ok) {
    // 404 = survey not live; anything else is a backend/network problem.
    throw new Error(`survey definition request failed (${response.status})`);
  }

  const envelope: unknown = await response.json();
  const survey =
    typeof envelope === "object" && envelope !== null
      ? (envelope as SurveyDefinitionEnvelope).survey
      : undefined;

  if (!isSurveyDefinition(survey)) {
    throw new Error("survey definition response invalid");
  }
  return survey;
}

/**
 * Exchanges the order for the short-lived signed submit token (docs.md
 * §5.11). The backend verifies the order via the Admin API and returns
 * HMAC_SHA256(SHOPIFY_API_SECRET, "<shop>|<quizSlug>|<orderId>").
 * 404 = the order does not exist in that shop; the endpoint is rate-limited.
 * Throws on any failure — the caller then hides the survey.
 */
export async function fetchSurveyToken(
  appUrl: string,
  shopDomain: string,
  slug: string,
  orderId: string,
  sessionToken: string,
): Promise<string> {
  const response = await fetch(`${appUrl}/api/public/survey/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Proves the request comes from this shop's checkout / account pages.
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({ shop: shopDomain, quizSlug: slug, orderId }),
  });
  if (!response.ok) {
    // 404 = order not found in that shop; anything else is a backend,
    // network or rate-limit problem.
    throw new Error(`survey token request failed (${response.status})`);
  }

  const envelope: unknown = await response.json();
  const token =
    typeof envelope === "object" && envelope !== null
      ? (envelope as SurveyTokenEnvelope).token
      : undefined;

  if (typeof token !== "string" || token === "") {
    throw new Error("survey token response invalid");
  }
  return token;
}

/**
 * Submits one answer (partial capture). The backend creates/finds the
 * session for (quizSlug, orderId), records the answer, and fires Klaviyo
 * "Completed SCS Survey" on the last required question. The payload must
 * carry the signed token from fetchSurveyToken; without it the backend
 * answers 400.
 */
export async function submitSurveyAnswer(
  appUrl: string,
  submission: SurveyAnswerSubmission,
): Promise<void> {
  const response = await fetch(`${appUrl}/api/public/survey/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(submission),
  });
  if (!response.ok) {
    // Status only — never log answer payloads or any personal data.
    throw new Error(`survey answer request failed (${response.status})`);
  }
}
