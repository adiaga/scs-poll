import db from "../db.server";
import type { OrderMeta } from "./orderMeta";
import type { QuizDefinition } from "../types/quiz";

/**
 * Aggregations for the Insights page (Zigpoll Dashboard / Charts / Insights
 * parity, without AI): KPIs with period-over-period trend, responses per day,
 * answers over time, "answers by channel" with revenue + AOV, and per-question
 * results with write-ins. Everything is computed from stored sessions/answers.
 */

export interface Kpi {
  value: number;
  previous: number;
}

export interface OptionStat {
  key: string;
  label: string;
  count: number;
  share: number; // 0-100
  revenue: number;
  aov: number;
  daily: number[]; // aligned with `days`
}

export interface InsightsData {
  days: string[]; // YYYY-MM-DD, oldest → newest
  kpis: { answers: Kpi; writeIns: Kpi; participants: Kpi; revenue: Kpi };
  perDay: { responses: number[] };
  question: { id: string; title: string; type: string } | null;
  questions: { id: string; title: string; type: string }[];
  options: OptionStat[];
  writeIns: { text: string; at: string }[];
  currency: string;
}

const DAY = 86_400_000;
const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

function parseAnswer(value: unknown): { keys: string[]; other: string } {
  const v = (value ?? {}) as { value?: unknown; otherText?: string };
  const inner = v.value;
  const keys: string[] = [];
  if (Array.isArray(inner)) keys.push(...inner.map(String));
  else if (typeof inner === "string" && inner) keys.push(inner);
  else if (typeof inner === "number") keys.push(String(inner));
  return { keys, other: (v.otherText ?? "").trim() };
}

export async function loadInsights(opts: {
  quizId: string;
  questionId: string;
  days: number;
}): Promise<InsightsData> {
  const { quizId, days } = opts;
  const now = new Date();
  const start = new Date(now.getTime() - days * DAY);
  const prevStart = new Date(start.getTime() - days * DAY);

  const version = await db.quizVersion.findFirst({ where: { quizId }, orderBy: { version: "desc" } });
  const def = (version?.definition ?? null) as QuizDefinition | null;
  const steps = (def?.steps ?? []).flatMap((s) =>
    s.type === "question" ? [s] : [],
  );
  const questions = steps.map((s) => ({ id: s.questionId, title: s.title ?? s.questionId, type: s.questionType }));
  const selected = questions.find((q) => q.id === opts.questionId) ?? questions[0] ?? null;
  const step = steps.find((s) => s.questionId === selected?.id);
  const labelOf = new Map((step?.options ?? []).map((o) => [o.id, o.label]));

  const sessions = await db.quizSession.findMany({
    where: { quizId, startedAt: { gte: prevStart } },
    include: { answers: true },
  });

  const dayList: string[] = [];
  for (let i = days - 1; i >= 0; i--) dayList.push(dayKey(new Date(now.getTime() - i * DAY)));
  const dayIndex = new Map(dayList.map((d, i) => [d, i]));

  const cur = sessions.filter((s) => s.startedAt >= start);
  const prev = sessions.filter((s) => s.startedAt < start);
  const typeOf = new Map(questions.map((q) => [q.id, q.type]));
  const countWriteIns = (list: typeof sessions): number =>
    list.reduce(
      (n, s) =>
        n +
        s.answers.filter((a) => {
          const p = parseAnswer(a.value);
          return typeOf.get(a.questionId) === "text" ? p.keys.length > 0 : p.other.length > 0;
        }).length,
      0,
    );
  const orderTotal = (s: (typeof sessions)[number]): number =>
    Number(((s.orderMeta ?? {}) as OrderMeta).orderTotal ?? 0) || 0;
  const currency =
    sessions.map((s) => ((s.orderMeta ?? {}) as OrderMeta).currencyCode).find(Boolean) ?? "USD";

  const responses = dayList.map(() => 0);
  for (const s of cur) {
    const i = dayIndex.get(dayKey(s.startedAt));
    if (i !== undefined) responses[i]! += 1;
  }

  // Per-option stats for the selected question.
  const stats = new Map<string, OptionStat>();
  const writeIns: { text: string; at: string }[] = [];
  let totalForShare = 0;
  if (selected) {
    for (const s of cur) {
      const a = s.answers.find((x) => x.questionId === selected.id);
      if (!a) continue;
      const p = parseAnswer(a.value);
      const keys = p.keys.length ? p.keys : p.other ? ["__other__"] : [];
      for (const key of keys) {
        const isFreeText = selected.type === "text";
        const statKey = isFreeText ? "__text__" : key;
        const label = isFreeText ? "Written answers" : (labelOf.get(key) ?? (key === "__other__" ? "Other" : key));
        const st =
          stats.get(statKey) ??
          { key: statKey, label, count: 0, share: 0, revenue: 0, aov: 0, daily: dayList.map(() => 0) };
        st.count += 1;
        st.revenue += orderTotal(s);
        const i = dayIndex.get(dayKey(s.startedAt));
        if (i !== undefined) st.daily[i]! += 1;
        stats.set(statKey, st);
        totalForShare += 1;
      }
      const text = isTextual(selected.type) ? p.keys.join(" ") : p.other;
      if (text) writeIns.push({ text, at: a.answeredAt.toISOString() });
    }
  }
  const options = [...stats.values()]
    .sort((a, b) => b.count - a.count)
    .map((o) => ({
      ...o,
      share: totalForShare ? Math.round((o.count / totalForShare) * 1000) / 10 : 0,
      aov: o.count ? Math.round((o.revenue / o.count) * 100) / 100 : 0,
      revenue: Math.round(o.revenue * 100) / 100,
    }));
  writeIns.sort((a, b) => (a.at < b.at ? 1 : -1));

  const participants = (list: typeof sessions): number =>
    new Set(list.map((s) => s.emailHash ?? s.orderId ?? s.id)).size;
  const answersCount = (list: typeof sessions): number => list.reduce((n, s) => n + s.answers.length, 0);
  const revenue = (list: typeof sessions): number => list.reduce((n, s) => n + orderTotal(s), 0);

  return {
    days: dayList,
    kpis: {
      answers: { value: answersCount(cur), previous: answersCount(prev) },
      writeIns: { value: countWriteIns(cur), previous: countWriteIns(prev) },
      participants: { value: participants(cur), previous: participants(prev) },
      revenue: { value: Math.round(revenue(cur)), previous: Math.round(revenue(prev)) },
    },
    perDay: { responses },
    question: selected,
    questions,
    options,
    writeIns: writeIns.slice(0, 20),
    currency,
  };
}

function isTextual(type: string): boolean {
  return type === "text";
}
