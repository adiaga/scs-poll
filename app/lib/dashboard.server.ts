import db from "../db.server";
import type { OrderMeta } from "./orderMeta";
import { loadInsights, type OptionStat } from "./insights.server";
import { loadResponses } from "./responses.server";
import type { ResponseRow } from "./responsesShared";
import type { QuizDefinition } from "../types/quiz";

/** Zigpoll-style account dashboard: KPIs, channel donut, said-vs-tracked, recent responses. */

const DAY = 86_400_000;
const dayKey = (d: Date): string => d.toISOString().slice(0, 10);
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export interface Kpi {
  value: number;
  previous: number;
  spark: number[];
}
export interface GapRow {
  channel: string;
  said: number; // %
  tracked: number; // %
  gap: number; // pts
}
export interface DashboardData {
  days: string[];
  kpis: { answers: Kpi; writeIns: Kpi; participants: Kpi };
  responsesPerDay: number[];
  totalResponses: number;
  channel: { title: string; answers: number; options: OptionStat[]; currency: string } | null;
  saidVsTracked: { orders: number; rows: GapRow[]; hasTracking: boolean };
  noTracked: { orders: number; total: number; options: { label: string; count: number }[] };
  surveys: { id: string; name: string; type: string }[];
  recentQuizId: string;
  questionTitles: Record<string, string>;
  recent: ResponseRow[];
}

export async function loadDashboard(opts: { recentQuizId: string; includePii: boolean }): Promise<DashboardData> {
  const days = 30;
  const now = new Date();
  const start = new Date(now.getTime() - days * DAY);
  const prevStart = new Date(start.getTime() - days * DAY);

  const surveys = await db.quiz.findMany({
    orderBy: [{ type: "desc" }, { createdAt: "desc" }],
    select: { id: true, name: true, type: true },
  });
  const titles: Record<string, string> = {};
  const textQs = new Set<string>();
  const seenQ = new Set<string>();
  for (const v of await db.quizVersion.findMany({ orderBy: { version: "desc" } })) {
    if (seenQ.has(v.quizId)) continue;
    seenQ.add(v.quizId);
    for (const st of ((v.definition ?? {}) as unknown as QuizDefinition).steps ?? []) {
      if (st.type !== "question") continue;
      titles[st.questionId] = st.title ?? st.questionId;
      if (st.questionType === "text") textQs.add(st.questionId);
    }
  }
  const primary = surveys.find((s) => s.type === "survey") ?? surveys[0];

  const sessions = await db.quizSession.findMany({
    where: { startedAt: { gte: prevStart } },
    include: { answers: true },
  });
  const cur = sessions.filter((s) => s.startedAt >= start);
  const prev = sessions.filter((s) => s.startedAt < start);

  const dayList: string[] = [];
  for (let i = days - 1; i >= 0; i--) dayList.push(dayKey(new Date(now.getTime() - i * DAY)));
  const idx = new Map(dayList.map((d, i) => [d, i]));

  const isWriteIn = (a: { value: unknown; questionId: string }): boolean => {
    const v = (a.value ?? {}) as { value?: unknown; otherText?: string };
    if (v.otherText?.trim()) return true;
    return textQs.has(a.questionId) && typeof v.value === "string" && v.value.trim().length > 0;
  };
  const kpi = (pick: (list: typeof sessions) => number, perSession: (s: (typeof sessions)[number]) => number): Kpi => {
    const spark = dayList.map(() => 0);
    for (const s of cur) {
      const i = idx.get(dayKey(s.startedAt));
      if (i !== undefined) spark[i]! += perSession(s);
    }
    return { value: pick(cur), previous: pick(prev), spark };
  };
  const sum = (f: (s: (typeof sessions)[number]) => number) => (l: typeof sessions): number => l.reduce((n, s) => n + f(s), 0);
  const answersOf = (s: (typeof sessions)[number]): number => s.answers.length;
  const writeInsOf = (s: (typeof sessions)[number]): number => s.answers.filter(isWriteIn).length;

  const responsesPerDay = dayList.map(() => 0);
  for (const s of cur) {
    const i = idx.get(dayKey(s.startedAt));
    if (i !== undefined) responsesPerDay[i]! += 1;
  }

  // "How customers found you": first question of the primary survey.
  let channel: DashboardData["channel"] = null;
  if (primary) {
    const ins = await loadInsights({ quizId: primary.id, questionId: "", days });
    if (ins.question) {
      channel = {
        title: ins.question.title,
        answers: ins.options.reduce((n, o) => n + o.count, 0),
        options: ins.options,
        currency: ins.currency,
      };
    }
  }

  // Said vs tracked: first-question answer label vs Shopify's attribution source.
  const firstQ = channel ? (await firstQuestionId(primary!.id)) : "";
  const said = new Map<string, number>();
  const tracked = new Map<string, number>();
  const labels = new Map<string, string>();
  const noTrackedSaid = new Map<string, number>();
  let orders = 0;
  let untracked = 0;
  for (const s of cur) {
    const meta = (s.orderMeta ?? {}) as OrderMeta;
    const a = s.answers.find((x) => x.questionId === firstQ);
    const v = ((a?.value ?? {}) as { value?: unknown }).value;
    const sayLabel = typeof v === "string" ? (channel?.options.find((o) => o.key === v)?.label ?? (v === "__other__" ? "Other" : v)) : "";
    if (!meta.orderNumber || !sayLabel) continue;
    orders += 1;
    const track = (meta.attributionSource ?? "").trim();
    const sk = norm(sayLabel);
    labels.set(sk, sayLabel);
    said.set(sk, (said.get(sk) ?? 0) + 1);
    if (!track || /^direct$/i.test(track)) {
      untracked += 1;
      noTrackedSaid.set(sayLabel, (noTrackedSaid.get(sayLabel) ?? 0) + 1);
    } else {
      const tk = norm(track);
      labels.set(tk, labels.get(tk) ?? track);
      tracked.set(tk, (tracked.get(tk) ?? 0) + 1);
    }
  }
  const trackedTotal = [...tracked.values()].reduce((n, x) => n + x, 0);
  const pct = (n: number, d: number): number => (d ? Math.round((n / d) * 100) : 0);
  const rows: GapRow[] = [...new Set([...said.keys(), ...tracked.keys()])]
    .map((k) => {
      const sp = pct(said.get(k) ?? 0, orders);
      const tp = pct(tracked.get(k) ?? 0, trackedTotal);
      return { channel: labels.get(k) ?? k, said: sp, tracked: tp, gap: sp - tp };
    })
    .sort((a, b) => b.said - a.said);

  const recentQuizId = opts.recentQuizId || "";
  const recent = await loadResponses(
    { quizId: recentQuizId, q: "", days: 0 },
    { includePii: opts.includePii, take: 10 },
  );
  return {
    days: dayList,
    kpis: {
      answers: kpi(sum(answersOf), answersOf),
      writeIns: kpi(sum(writeInsOf), writeInsOf),
      participants: kpi((l) => new Set(l.map((s) => s.emailHash ?? s.orderId ?? s.id)).size, () => 1),
    },
    responsesPerDay,
    totalResponses: cur.length,
    channel,
    saidVsTracked: { orders, rows, hasTracking: trackedTotal > 0 },
    noTracked: {
      orders: untracked,
      total: orders,
      options: [...noTrackedSaid.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    },
    surveys,
    recentQuizId,
    questionTitles: titles,
    recent: recent.rows,
  };
}

async function firstQuestionId(quizId: string): Promise<string> {
  const v = await db.quizVersion.findFirst({ where: { quizId }, orderBy: { version: "desc" } });
  const step = ((v?.definition ?? { steps: [] }) as unknown as QuizDefinition).steps.find((s) => s.type === "question");
  return step && step.type === "question" ? step.questionId : "";
}
