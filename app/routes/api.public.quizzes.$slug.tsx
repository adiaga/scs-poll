import type { LoaderFunctionArgs } from "react-router";
import { fromJson } from "../lib/prismaJson";
import { badRequest, json, notFound, preflight, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import type { QuizDefinition } from "../types/quiz";
import { getLiveQuiz } from "../lib/publicQuiz";

/**
 * GET /api/public/quizzes/:slug?shop=<domain>
 * Serves the LIVE quiz definition to the storefront runtime (docs/contracts.md).
 * The results mapping is never exposed — it is evaluated server-side.
 */
export async function loader({ params, request }: LoaderFunctionArgs) {
  const pre = preflight(request);
  if (pre) return pre;

  const rl = await limitByIp(request, "quiz-def", 60, 2);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop");
  if (!shop) return badRequest("shop query param required");

  const found = await getLiveQuiz(params.slug!);
  if (!found) return notFound("Quiz not found or not live");

  const def = fromJson<QuizDefinition>(found.version.definition);
  return json(
    {
      quiz: {
        id: found.quiz.id,
        slug: found.quiz.slug,
        type: found.quiz.type,
        placement: found.quiz.placement,
      },
      definition: def,
    },
    // Edge-cached for a minute: definitions only change on publish.
    { cacheSec: 60 },
  );
}
