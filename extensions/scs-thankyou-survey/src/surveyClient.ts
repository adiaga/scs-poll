/**
 * Backend client for the public survey API (docs/contracts.md, section
 * "Survey responses from the checkout extension").
 *
 *   GET  /api/public/surveys/:slug?shop=<myshopifyDomain>
 *        → { survey: SurveyDefinition }          (live survey definition)
 *   POST /api/public/survey/answers
 *        → 204, SurveyAnswerSubmission payload    (partial capture, per answer)
 *
 * All calls are best-effort: failures throw to a single catch in the caller
 * and the survey hides itself rather than breaking the page it renders in.
 */

import type { SurveyAnswerSubmission, SurveyDefinition } from "./types";

interface SurveyDefinitionEnvelope {
  survey?: unknown;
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
 * Submits one answer (partial capture). The backend creates/finds the
 * session for (quizSlug, orderId), records the answer, and fires Klaviyo
 * "Completed SCS Survey" on the last required question.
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
