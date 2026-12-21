import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { fromJson, toJsonInput } from "../lib/prismaJson";
import { badRequest, noContent, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { verifySurveyToken } from "../lib/surveyToken";
import type { AnswerValue, QuizDefinition, SurveyAnswerSubmission } from "../types/quiz";
import { nextAfterStep } from "../lib/quizEngine";
import {
  enrichSessionFromOrder,
  findOrCreateSurveySession,
  getLiveQuiz,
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
  if (!body?.quizSlug || !body.shop || !body.orderId || !body.questionId || !body.stepId) {
    return badRequest("quizSlug, shop, orderId, questionId and stepId are required");
  }
  if (!body.token || !verifySurveyToken(body.shop, body.quizSlug, body.orderId, body.token)) {
    return badRequest("Invalid or missing submit token");
  }

  const found = await getLiveQuiz(body.quizSlug);
  if (!found || found.quiz.type !== "survey") return badRequest("Survey not found or not live");
  const def = fromJson<QuizDefinition>(found.version.definition);

  const created = await findOrCreateSurveySession(
    found.quiz,
    found.version,
    def,
    body.shop,
    body.orderId,
  );
  // Save the buyer's customer id / email / phone from the order (once).
  const session = await enrichSessionFromOrder(created, body.shop, body.orderId);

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
    if (email && process.env.KLAVIYO_PRIVATE_API_KEY) {
      const answerRecords = answers.map((a) => ({
        questionId: a.questionId,
        answer: { value: a.value as never },
      }));
      void updateProfileProperties(
        email,
        answerProperties(found.quiz.name, answerRecords, def.settings?.propertyNames),
      ).catch(() => {});
      void trackEvent({
        name: klaviyoEventNames.surveyComplete,
        email,
        properties: {
          survey: found.quiz.slug,
          order_id: body.orderId,
          order_total: body.orderTotal ?? null,
          session_ref: sessionRef(session.id),
        },
      }).catch(() => {});
    }
  }

  return noContent();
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
