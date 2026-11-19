import db from "../db.server";
import { decryptPII } from "./pii";
import { klaviyoEventNames, sessionRef, trackEvent } from "./klaviyo";
import { resultsUrl } from "./publicQuiz";

/**
 * Abandoned SCS Quiz sweep (docs.md §5.6): fires the Klaviyo event for
 * sessions idle > 30 minutes with a captured email, not completed and not
 * already swept.
 *
 * Invoked from:
 *  - the manual admin button (app._index)
 *  - the cron route /api/cron/abandoned (vercel.json, every 30 min)
 */
export async function sweepAbandonedQuiz(limit = 100): Promise<number> {
  if (!process.env.KLAVIYO_PRIVATE_API_KEY) return 0;

  const idleBefore = new Date(Date.now() - 30 * 60_000);
  const candidates = await db.quizSession.findMany({
    where: {
      completedAt: null,
      abandonedFiredAt: null,
      emailEnc: { not: null },
      startedAt: { lte: idleBefore },
    },
    include: { answers: true },
    take: limit,
  });

  let fired = 0;
  for (const s of candidates) {
    const email = decryptPII(s.emailEnc);
    if (!email) continue;
    const quiz = await db.quiz.findUnique({ where: { id: s.quizId } });
    void trackEvent({
      name: klaviyoEventNames.quizAbandoned,
      email,
      properties: {
        quiz: quiz?.slug,
        session_ref: sessionRef(s.id),
        last_question: s.lastStepId,
        step_number: String(s.answers.length),
        answer_count: s.answers.length,
        resume_url: resultsUrl(s.id),
      },
    }).catch(() => {});
    await db.quizSession.update({
      where: { id: s.id },
      data: { abandonedFiredAt: new Date() },
    });
    fired++;
  }
  return fired;
}
