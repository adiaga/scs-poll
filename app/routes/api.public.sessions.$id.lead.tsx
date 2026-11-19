import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { badRequest, noContent, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitByIp, limitBySession } from "../lib/rateLimit";
import type { LeadSubmissionRequest, QuizDefinition } from "../types/quiz";
import { fromJson } from "../lib/prismaJson";
import { encryptPII, hashIp, hashPII } from "../lib/pii";
import db from "../db.server";
import {
  answerProperties,
  klaviyoEventNames,
  sessionRef,
  trackEvent,
  updateProfileProperties,
} from "../lib/klaviyo";

/**
 * POST /api/public/sessions/:id/lead
 * Email/SMS capture with consent logging + Klaviyo (docs.md §4.4, §5.6).
 *
 * The browser ALSO calls Klaviyo's client subscribe API with the public key,
 * so the consent record lives in Klaviyo. This endpoint stores consent
 * locally (versioned text, ip hash, channel) and fires the server-side
 * events/profile updates with the private key.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[1-9]\d{6,14}$/;

export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ params, request }: ActionFunctionArgs) {
  const rlIp = await limitByIp(request, "lead", 10, 0.5);
  if (!rlIp.ok) return tooManyRequests(rlIp.retryAfterSec);
  const rlS = await limitBySession(params.id!, "lead", 10, 0.5);
  if (!rlS.ok) return tooManyRequests(rlS.retryAfterSec);

  const body = await readJson<LeadSubmissionRequest>(request);
  if (!body || (!body.email && !body.phone)) return badRequest("email or phone required");

  const session = await db.quizSession.findUnique({
    where: { id: params.id! },
    include: { answers: true },
  });
  if (!session) return badRequest("Unknown session");

  const email = body.email?.trim().toLowerCase();
  const phone = body.phone?.trim();

  if (email && !EMAIL_RE.test(email)) return badRequest("Invalid email");
  if (phone && !PHONE_RE.test(phone)) return badRequest("Invalid phone (E.164 required)");

  const ipHash = hashIp(
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  );

  // Store PII encrypted + hash for matching/deletion (docs.md §5.10).
  await db.quizSession.update({
    where: { id: session.id },
    data: {
      emailEnc: email ? encryptPII(email) : session.emailEnc,
      emailHash: email ? hashPII(email) : session.emailHash,
      phoneEnc: phone ? encryptPII(phone) : session.phoneEnc,
    },
  });

  // Consent log: exact text version shown + channel + ip hash.
  if (email) {
    await db.consentLog.create({
      data: {
        sessionId: session.id,
        channel: "email",
        consentTextVersion: body.consentTextVersion ?? "unknown",
        ipHash,
      },
    });
    await db.event.create({
      data: { sessionId: session.id, type: "email_captured" },
    });
  }
  // SMS consent is separate and strictly opt-in (docs.md §4.4).
  if (phone && body.smsOptIn) {
    await db.consentLog.create({
      data: {
        sessionId: session.id,
        channel: "sms",
        consentTextVersion: body.consentTextVersion ?? "unknown",
        ipHash,
      },
    });
    await db.event.create({
      data: { sessionId: session.id, type: "sms_captured" },
    });
  }

  // Server-side Klaviyo: properties + Started event. Legacy property names
  // (e.g. ZigPoll_*) are honored via definition settings.propertyNames.
  if (email && process.env.KLAVIYO_PRIVATE_API_KEY) {
    const quiz = await db.quiz.findUnique({ where: { id: session.quizId } });
    const version = await db.quizVersion.findUnique({
      where: { id: session.quizVersionId ?? "" },
    });
    const propertyNames =
      (version && fromJson<QuizDefinition>(version.definition).settings?.propertyNames) || undefined;
    const answers = session.answers.map((a) => ({
      questionId: a.questionId,
      answer: { value: a.value as never },
    }));
    void updateProfileProperties(
      email,
      answerProperties(quiz?.name ?? "quiz", answers, propertyNames),
    ).catch(() => {});
    void trackEvent({
      name: klaviyoEventNames.quizStart,
      email,
      properties: {
        quiz: quiz?.slug,
        variant: session.variantLabel,
        session_ref: sessionRef(session.id),
        utm_source: session.utmSource,
      },
    }).catch(() => {});
  }

  return noContent();
}
