import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { fromJson } from "../lib/prismaJson";
import { badRequest, json, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitBySession } from "../lib/rateLimit";
import type { QuizDefinition, QuizResultsResponse, ResultsMapping } from "../types/quiz";
import { evalMapping, pipeAnswers, resolveEndScreen } from "../lib/quizEngine";
import {
  fetchFallbackCollectionProducts,
  fetchProducts,
  getLiveQuiz,
  resultsUrl,
} from "../lib/publicQuiz";
import db from "../db.server";
import { decryptPII } from "../lib/pii";
import {
  answerProperties,
  klaviyoEventNames,
  sessionRef,
  trackEvent,
  updateProfileProperties,
} from "../lib/klaviyo";

/**
 * POST /api/public/sessions/:id/complete
 * Evaluates the results mapping server-side (never shipped to the client),
 * fetches live product data via the Admin API, records the recommendation
 * and completion, and fires Klaviyo "Completed SCS Quiz".
 */
export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ params, request }: ActionFunctionArgs) {
  const rl = await limitBySession(params.id!, "complete", 20, 1);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const body = await readJson<{ endScreenId?: string }>(request);

  const session = await db.quizSession.findUnique({
    where: { id: params.id! },
    include: { answers: true },
  });
  if (!session) return badRequest("Unknown session");

  const quiz = await db.quiz.findUnique({ where: { id: session.quizId } });
  const version = await db.quizVersion.findUnique({
    where: { id: session.quizVersionId ?? "" },
  });
  if (!quiz || !version) return badRequest("Unknown quiz version");

  const def = fromJson<QuizDefinition>(version.definition);
  const mapping = fromJson<ResultsMapping | null>(version.mapping ?? null);
  const answers = session.answers.map((a) => ({
    questionId: a.questionId,
    answer: { value: a.value as never },
  }));

  const mappingResult = evalMapping(def, mapping, answers);
  const endScreen = resolveEndScreen(
    def,
    body?.endScreenId ?? (def.endScreens.find((e) => e.type === "results")?.id ?? null),
  );

  // Live product data (price/stock current — docs.md §5.2). Out-of-stock and
  // unpublished products drop out automatically via the Admin API.
  // Degrades gracefully if the shop session is unavailable (docs.md §5.11).
  let products: QuizResultsResponse["products"] = [];
  try {
    products = await fetchProducts(session.shop, mappingResult.productIds);
    if (products.length === 0 && mapping?.fallbackCollectionId) {
      products = await fetchFallbackCollectionProducts(
        session.shop,
        mapping.fallbackCollectionId,
      );
    }
  } catch (err) {
    console.error(
      "[complete] product fetch failed:",
      err instanceof Error ? err.message : err,
    );
  }

  await db.recommendation.create({
    data: {
      sessionId: session.id,
      productIds: products.map((p) => p.id),
      ruleId: mappingResult.ruleId,
    },
  });
  await db.quizSession.update({
    where: { id: session.id },
    data: { completedAt: new Date(), lastStepId: session.lastStepId },
  });
  await db.event.create({ data: { sessionId: session.id, type: "completed" } });
  await db.event.create({ data: { sessionId: session.id, type: "results_viewed" } });

  const whyPicked = mappingResult.whyPicked.map((line) => pipeAnswers(line, answers));

  const response: QuizResultsResponse = {
    endScreen:
      endScreen ??
      ({
        id: def.settings.defaultEndScreenId,
        type: "thankyou",
        title: "Thanks!",
      } as QuizResultsResponse["endScreen"]),
    products,
    whyPicked,
    discountCode: mappingResult.discountCode ?? undefined,
    resultsUrl: resultsUrl(session.id) ?? undefined,
  };

  // Klaviyo Completed event (best-effort, email known via lead step).
  const email = decryptPII(session.emailEnc);
  if (email && process.env.KLAVIYO_PRIVATE_API_KEY) {
    const propertyNames = def.settings?.propertyNames;
    void updateProfileProperties(
      email,
      answerProperties(quiz.name, answers, propertyNames),
    ).catch(() => {});
    void trackEvent({
      name: klaviyoEventNames.quizComplete,
      email,
      properties: {
        quiz: quiz.slug,
        variant: session.variantLabel,
        session_ref: sessionRef(session.id),
        answers: answerProperties(quiz.name, answers, propertyNames),
        recommended_products: products.map((p) => p.title),
        results_url: response.resultsUrl,
        discount_code: response.discountCode ?? null,
      },
    }).catch(() => {});
  }

  return json(response);
}
