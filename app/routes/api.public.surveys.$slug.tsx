import type { LoaderFunctionArgs } from "react-router";
import { badRequest, json, notFound, preflight, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { getLiveQuiz, surveyDefinitionFrom } from "../lib/publicQuiz";

/**
 * GET /api/public/surveys/:slug?shop=<domain>
 * Survey definition for the checkout UI extension (thank-you page).
 */
export async function loader({ params, request }: LoaderFunctionArgs) {
  const pre = preflight(request);
  if (pre) return pre;

  const rl = await limitByIp(request, "survey-def", 60, 2);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop");
  if (!shop) return badRequest("shop query param required");

  const found = await getLiveQuiz(params.slug!);
  if (!found || found.quiz.type !== "survey" || found.quiz.shop !== shop) return notFound("Survey not found or not live");

  const survey = surveyDefinitionFrom(found.version.definition as never);
  if (!survey) return notFound("Survey has no questions");

  return json({ survey }, { cacheSec: 60 });
}
