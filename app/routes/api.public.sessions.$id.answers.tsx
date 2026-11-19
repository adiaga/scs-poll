import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { badRequest, noContent, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitBySession } from "../lib/rateLimit";
import { toJsonInput } from "../lib/prismaJson";
import type { RecordAnswerRequest } from "../types/quiz";
import db from "../db.server";

/**
 * POST /api/public/sessions/:id/answers
 * Partial capture (docs.md §4.7): every answer is stored as it is given.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ params, request }: ActionFunctionArgs) {
  const rl = await limitBySession(params.id!, "answers", 240, 8);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const body = await readJson<RecordAnswerRequest>(request);
  if (!body?.stepId || !body.questionId) {
    return badRequest("stepId and questionId are required");
  }

  const session = await db.quizSession.findUnique({ where: { id: params.id! } });
  if (!session) return badRequest("Unknown session");

  // Upsert: going back and changing an answer overwrites the previous value.
  await db.answer.upsert({
    where: {
      sessionId_questionId: {
        sessionId: session.id,
        questionId: body.questionId,
      },
    },
    create: {
      sessionId: session.id,
      stepId: body.stepId,
      questionId: body.questionId,
      value: toJsonInput(body.answer ?? {}),
      timeOnStepMs: body.timeOnStepMs ?? null,
    },
    update: {
      value: toJsonInput(body.answer ?? {}),
      timeOnStepMs: body.timeOnStepMs ?? null,
    },
  });

  await db.quizSession.update({
    where: { id: session.id },
    data: { lastStepId: body.stepId },
  });
  await db.event.create({
    data: { sessionId: session.id, type: "answer", stepId: body.stepId },
  });

  return noContent();
}
