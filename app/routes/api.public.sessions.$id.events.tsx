import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { badRequest, noContent, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitBySession } from "../lib/rateLimit";
import type { PublicEventRequest } from "../types/quiz";
import db from "../db.server";

/**
 * POST /api/public/sessions/:id/events — fire-and-forget behavioral events.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ params, request }: ActionFunctionArgs) {
  const rl = await limitBySession(params.id!, "events", 240, 8);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const body = await readJson<PublicEventRequest>(request);
  if (!body?.type) return badRequest("type is required");

  const session = await db.quizSession.findUnique({ where: { id: params.id! } });
  if (!session) return badRequest("Unknown session");

  await db.event.create({
    data: { sessionId: session.id, type: body.type, stepId: body.stepId ?? null },
  });

  if (body.type === "completed") {
    await db.quizSession.update({
      where: { id: session.id },
      data: { completedAt: new Date() },
    });
  }

  return noContent();
}
