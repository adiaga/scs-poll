import db from "../db.server";
import { decryptPII } from "./pii";
import { buildWhere, loadLabelMap } from "./responses.server";
import type { OrderMeta } from "./orderMeta";

/** Zigpoll "Participants": one card per customer with response count, surveys and last activity. */

export interface Participant {
  id: string;
  name: string;
  email: string;
  responses: number;
  surveys: number;
  lastAt: string;
  answers: { question: string; answer: string; survey: string }[];
}

function maskEmail(email: string): string {
  const [u, d] = email.split("@");
  return u && d ? `${u.slice(0, 1)}***@${d}` : "";
}

export async function loadParticipants(f: { quizId: string; q: string }, includePii: boolean, skip: number, take: number): Promise<{ rows: Participant[]; total: number }> {
  const sessions = await db.quizSession.findMany({
    where: buildWhere({ quizId: f.quizId, q: f.q, days: 0 }),
    include: { answers: true },
    orderBy: { startedAt: "desc" },
    take: 3000,
  });
  const names = new Map((await db.quiz.findMany({ select: { id: true, name: true } })).map((q) => [q.id, q.name]));
  const labels = await loadLabelMap();
  const groups = new Map<string, typeof sessions>();
  for (const s of sessions) {
    const key: string = s.emailHash ?? s.shopifyCustomerId ?? s.id;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const all = [...groups.entries()].map(([id, list]): Participant => {
    const first = list[0]!;
    const meta = (first.orderMeta ?? {}) as OrderMeta;
    let email = "";
    try { email = (first.emailEnc ? decryptPII(first.emailEnc) : "") ?? ""; } catch { email = ""; }
    const name = includePii ? (meta.name ?? email) : maskEmail(email);
    return {
      id,
      name: name || `Participant ${id.slice(0, 6)}`,
      email: includePii ? email : maskEmail(email),
      responses: list.length,
      surveys: new Set(list.map((s) => s.quizId)).size,
      lastAt: first.startedAt.toISOString(),
      answers: list.flatMap((s) =>
        s.answers.map((a) => {
          const v = ((a.value ?? {}) as { value?: unknown; otherText?: string });
          const lm = labels.get(a.questionId);
          const lab = (x: unknown): string => lm?.get(String(x)) ?? (x === "__other__" ? "Other" : String(x));
          const text = Array.isArray(v.value) ? v.value.map(lab).join(", ") : v.value == null ? "" : lab(v.value);
          return { question: a.questionId, answer: v.otherText ? `${text} (${v.otherText})` : text, survey: names.get(s.quizId) ?? "" };
        }),
      ),
    };
  });
  return { rows: all.slice(skip, skip + take), total: all.length };
}
