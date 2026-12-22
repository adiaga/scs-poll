import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { fromJson } from "../lib/prismaJson";
import { badRequest, json, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import type { CreateSessionRequest, QuizDefinition } from "../types/quiz";
import { findOrCreateSession, getLiveQuiz } from "../lib/publicQuiz";
import db from "../db.server";

/**
 * POST /api/public/sessions
 * Bootstraps a quiz session (or resumes one within the resume window).
 */
export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ request }: ActionFunctionArgs) {
  const rl = await limitByIp(request, "session-create", 30, 1);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const body = await readJson<CreateSessionRequest>(request);
  if (!body?.quizSlug || !body.shop || !body.anonId) {
    return badRequest("quizSlug, shop and anonId are required");
  }

  const found = await getLiveQuiz(body.quizSlug);
  if (!found) return badRequest("Quiz not found or not live");
  const def = fromJson<QuizDefinition>(found.version.definition);

  const { session, resumed } = await findOrCreateSession(
    body,
    def,
    found.quiz,
    found.version,
  );

  if (resumed) {
    await db.event.create({ data: { sessionId: session.id, type: "resumed" } });
  } else {
    await db.event.create({ data: { sessionId: session.id, type: "quiz_view" } });
  }

  // Klaviyo "Started SCS Quiz" (server-side, private key) fires on lead
  // capture, when an email is first known for the profile.

  return json({
    sessionId: session.id,
    variantId: session.variantId,
    resumed,
    answers: resumed
      ? (session as { answers?: Array<{ stepId: string; questionId: string; value: unknown }> }).answers?.map(
          (a) => {
            // Stored value is { value, otherText }; the runtime expects them flat.
            const stored = (a.value ?? {}) as { value?: unknown; otherText?: string };
            return {
              stepId: a.stepId,
              questionId: a.questionId,
              value: stored.value ?? null,
              otherText: stored.otherText,
            };
          },
        ) ?? []
      : [],
  });
}
