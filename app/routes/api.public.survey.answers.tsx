import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { fromJson, toJsonInput } from "../lib/prismaJson";
import { badRequest, noContent, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { verifySurveyToken } from "../lib/surveyToken";
import type { AnswerValue, QuizDefinition, SurveyAnswerSubmission } from "../types/quiz";
import { nextAfterStep, toAnswerRecords } from "../lib/quizEngine";
import {
  enrichSessionFromOrder,
  findOrCreateSurveySession,
  getLiveQuiz,
} from "../lib/publicQuiz";
import db from "../db.server";
import { normalizeOrderId } from "../lib/orderId";
import { decryptPII } from "../lib/pii";
import {
  klaviyoEventNames,
  sessionRef,
  surveySyncEnabled,
  syncSurveyProperties,
  trackEvent,
} from "../lib/klaviyo";

/**
 * POST /api/public/survey/answers
 * Thank-you / order status survey responses, submitted one per question by
 * the checkout UI extension (partial capture — docs.md §4.7).
 *
 * The order id comes from the checkout extension API, so each response is
 * tied to the order (Zigpoll parity, docs.md §5.5). The order's buyer email
 * is matched later via the orders/create webhook for Klaviyo sync.
 *
 * Submissions are signed (docs.md §5.11): the extension first obtains an
 * order-bound HMAC token from POST /api/public/survey/token (which verifies
 * the order exists via read_orders) and every answer must carry it.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ request }: ActionFunctionArgs) {
  const rl = await limitByIp(request, "survey-answer", 30, 1);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const body = await readJson<SurveyAnswerSubmission>(request);
  const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;
  if (![body?.quizSlug, body?.shop, body?.orderId, body?.questionId, body?.stepId].every(isText) || !body) {
    return badRequest("quizSlug, shop, orderId, questionId and stepId are required");
  }
  if (!isText(body.token) || !verifySurveyToken(body.shop, body.quizSlug, body.orderId, body.token)) {
    return badRequest("Invalid or missing submit token");
  }

  const found = await getLiveQuiz(body.quizSlug);
  if (!found || found.quiz.type !== "survey" || found.quiz.shop !== body.shop) {
    return badRequest("Survey not found or not live");
  }
  const def = fromJson<QuizDefinition>(found.version.definition);
  if (!def.steps.some((s) => s.type === "question" && s.id === body.stepId && s.questionId === body.questionId)) {
    return badRequest("Unknown question");
  }
  if (!isValidAnswer(body.answer)) return badRequest("Invalid answer");
  // Stored in one spelling so both checkout pages and the orders webhook match.
  const orderId = normalizeOrderId(body.orderId);

  const created = await findOrCreateSurveySession(
    found.quiz,
    found.version,
    def,
    body.shop,
    orderId,
  );
  // Save the buyer's customer id / email / phone from the order (once).
  const session = await enrichSessionFromOrder(created, body.shop, orderId);

  // A finished survey can still take its remaining optional questions, but
  // answers already given are final.
  if (session.completedAt) {
    const given = await db.answer.findUnique({
      where: { sessionId_questionId: { sessionId: session.id, questionId: body.questionId } },
      select: { id: true },
    });
    if (given) return noContent();
  }

  await db.answer.upsert({
    where: {
      sessionId_questionId: { sessionId: session.id, questionId: body.questionId },
    },
    create: {
      sessionId: session.id,
      stepId: body.stepId,
      questionId: body.questionId,
      value: toJsonInput(body.answer ?? {}),
    },
    update: { value: toJsonInput(body.answer ?? {}) },
  });
  await db.event.create({
    data: { sessionId: session.id, type: "answer", stepId: body.stepId },
  });

  // The checkout extension only reports answers, so derive "views" for the
  // analytics funnel: an answered step was viewed, and so is the step the
  // respondent lands on next (which makes drop-off per question meaningful).
  const answersSoFar = await db.answer.findMany({ where: { sessionId: session.id } });
  const next = nextAfterStep(
    def,
    body.stepId,
    answersSoFar.map((a) => ({ questionId: a.questionId, answer: a.value as unknown as AnswerValue })),
  );
  const viewedStepIds = [body.stepId, ...(next?.type === "step" ? [next.stepId] : [])];
  for (const stepId of viewedStepIds) {
    const seen = await db.event.findFirst({
      where: { sessionId: session.id, type: "view_step", stepId },
      select: { id: true },
    });
    if (!seen) {
      await db.event.create({ data: { sessionId: session.id, type: "view_step", stepId } });
    }
  }

  // Is this the last required question? Fire Completed SCS Survey when a
  // contact is known (matched via orders/create webhook or a quiz lead).
  const answers = await db.answer.findMany({ where: { sessionId: session.id } });
  const requiredIds = def.steps
    .filter((s) => s.type === "question" && s.required)
    .map((s) => (s.type === "question" ? s.questionId : null))
    .filter((q): q is string => q !== null);
  // Surveys with branching: complete once every question on the path the
  // respondent actually took is answered (skipped branches never count).
  // Surveys without logic keep the "all required answered" rule.
  const allRequiredAnswered = def.logic?.length
    ? surveyPathComplete(
        def,
        answers.map((a) => ({ questionId: a.questionId, answer: a.value as unknown as AnswerValue })),
      )
    : requiredIds.every((q) => answers.some((a) => a.questionId === q));

  if (allRequiredAnswered && !session.completedAt) {
    await db.quizSession.update({
      where: { id: session.id },
      data: { completedAt: new Date() },
    });
    await db.event.create({ data: { sessionId: session.id, type: "completed" } });

    const email = decryptPII(session.emailEnc);
    if (email && surveySyncEnabled()) {
      const answerRecords = toAnswerRecords(answers);
      void syncSurveyProperties(email, def, answerRecords).catch(() => {});
      void trackEvent({
        name: klaviyoEventNames.surveyComplete,
        email,
        properties: {
          survey: found.quiz.slug,
          order_id: orderId,
          order_total: body.orderTotal ?? null,
          session_ref: sessionRef(session.id),
        },
      }).catch(() => {});
    }
  }

  return noContent();
}

function isValidAnswer(answer: unknown): boolean {
  if (!answer || typeof answer !== "object") return false;
  const { value, otherText } = answer as { value?: unknown; otherText?: unknown };
  const short = (v: unknown): boolean => typeof v === "string" && v.length <= 5000;
  if (otherText != null && !short(otherText)) return false;
  return short(value) || (Array.isArray(value) && value.length <= 100 && value.every(short));
}

function surveyPathComplete(
  def: QuizDefinition,
  answers: { questionId: string; answer: AnswerValue }[],
): boolean {
  const answered = new Set(answers.map((a) => a.questionId));
  let step: QuizDefinition["steps"][number] | undefined = def.steps[0];
  for (let guard = 0; step && guard < def.steps.length + 1; guard++) {
    if (step.type === "question" && !answered.has(step.questionId)) return false;
    const next = nextAfterStep(def, step.id, answers);
    if (!next || next.type === "end") return true;
    step = def.steps.find((s) => s.id === next.stepId);
  }
  return false;
}
