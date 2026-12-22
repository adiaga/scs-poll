import db from "../db.server";
import type { OrderMeta } from "./orderMeta";
import type { QuizDefinition } from "../types/quiz";

/** Zigpoll "Charts" parity: answers over time, answers by reported channel, answer × channel matrix. */

const DAY = 86_400_000;
const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

/** Groups a raw answer into a "reported channel" (Zigpoll normalises write-ins the same way). */
export function channelOf(label: string): string {
  const l = label.toLowerCase();
  const rules: [RegExp, string][] = [
    [/facebook|\bmeta\b/, "Facebook"],
    [/instagram/, "Instagram"],
    [/tiktok|tik tok/, "TikTok"],
    [/youtube/, "YouTube"],
    [/google|bing|duck ?duck|search|yahoo|safari/, "Search"],
    [/email|newsletter|klaviyo/, "Email"],
    [/\bsms\b|\btexts?\b/, "SMS"],
    [/friend|family|word of mouth|referr/, "Word of mouth"],
    [/chatgpt|gemini|copilot|claude|perplexity|\bai\b/, "AI assistant"],
    [/snapchat/, "Snapchat"],
    [/pinterest/, "Pinterest"],
    [/reddit/, "Reddit"],
    [/\bads?\b|advert/, "Online ad"],
    [/store|retail/, "Retail store"],
    [/review|affiliate|blog/, "Reviews & affiliates"],
    [/previous|existing|returning|customer/, "Existing customer"],
    [/\bother\b/, "Other"],
  ];
  return rules.find(([re]) => re.test(l))?.[1] ?? label;
}

export interface Series {
  label: string;
  total: number;
  values: number[];
  previous: number[];
}
export interface ChannelRow {
  label: string;
  count: number;
  share: number;
  revenue: number;
  aov: number;
  topAnswer: string;
  topShare: number;
  children: { label: string; count: number; revenue: number }[];
}
export interface ChartsData {
  surveys: { id: string; name: string; type: string }[];
  questions: { id: string; title: string }[];
  quizId: string;
  question: { id: string; title: string } | null;
  buckets: string[];
  series: Series[];
  rows: ChannelRow[];
  totals: { count: number; revenue: number; aov: number };
  kpis: { withChannelPct: number; answers: number; surveyed: number; answeredPct: number; topChannel: string; topShare: number; topAov: number; distinct: number };
  matrix: { columns: string[]; rows: { label: string; cells: number[]; total: number }[] };
  currency: string;
  from: string;
  to: string;
}

export async function loadCharts(opts: {
  quizId: string;
  questionId: string;
  days: number;
  granularity: "day" | "week";
  metric: "answers" | "revenue";
  groupByAnswer: boolean;
}): Promise<ChartsData> {
  const now = new Date();
  const start = new Date(now.getTime() - opts.days * DAY);
  const prevStart = new Date(start.getTime() - opts.days * DAY);

  const surveys = await db.quiz.findMany({
    orderBy: [{ type: "desc" }, { createdAt: "desc" }],
    select: { id: true, name: true, type: true },
  });
  const quizId = opts.quizId || surveys.find((s) => s.type === "survey")?.id || surveys[0]?.id || "";
  const version = quizId ? await db.quizVersion.findFirst({ where: { quizId }, orderBy: { version: "desc" } }) : null;
  const def = (version?.definition ?? null) as unknown as QuizDefinition | null;
  const qs = (def?.steps ?? []).flatMap((s) => (s.type === "question" ? [s] : []));
  const questions = qs.map((s) => ({ id: s.questionId, title: s.title ?? s.questionId }));
  const step = qs.find((s) => s.questionId === opts.questionId) ?? qs[0];
  const question = step ? { id: step.questionId, title: step.title ?? step.questionId } : null;
  const labelOf = new Map((step?.options ?? []).map((o) => [o.id, o.label]));

  const sessions = quizId
    ? await db.quizSession.findMany({
        where: { quizId, startedAt: { gte: prevStart } },
        include: { answers: { where: { questionId: question?.id ?? "" } } },
      })
    : [];

  // time buckets
  const step_ = opts.granularity === "week" ? 7 : 1;
  const bucketCount = Math.ceil(opts.days / step_);
  const buckets: string[] = [];
  for (let i = 0; i < bucketCount; i++) buckets.push(dayKey(new Date(start.getTime() + i * step_ * DAY)));
  const bucketOf = (t: Date, base: Date): number => Math.floor((t.getTime() - base.getTime()) / (step_ * DAY));

  const orderTotal = (s: (typeof sessions)[number]): number =>
    Number(((s.orderMeta ?? {}) as OrderMeta).orderTotal ?? 0) || 0;
  const currency = sessions.map((s) => ((s.orderMeta ?? {}) as OrderMeta).currencyCode).find(Boolean) ?? "USD";

  const seriesMap = new Map<string, Series>();
  const raw = new Map<string, { count: number; orders: number; revenue: number; channel: string }>();
  let answeredSessions = 0;
  let surveyed = 0;
  const cur = sessions.filter((s) => s.startedAt >= start);
  surveyed = cur.length;
  for (const s of sessions) {
    const a = s.answers[0];
    if (!a) continue;
    const v = (a.value ?? {}) as { value?: unknown; otherText?: string };
    const keys = Array.isArray(v.value) ? v.value.map(String) : v.value != null && v.value !== "" ? [String(v.value)] : [];
    const isCur = s.startedAt >= start;
    if (isCur) answeredSessions += 1;
    const w = opts.metric === "revenue" ? orderTotal(s) : 1;
    for (const key of keys) {
      const label = labelOf.get(key) ?? (key === "__other__" ? "Other" : key);
      const ser = seriesMap.get(label) ?? { label, total: 0, values: buckets.map(() => 0), previous: buckets.map(() => 0) };
      const i = bucketOf(s.startedAt, isCur ? start : prevStart);
      if (i >= 0 && i < bucketCount) (isCur ? ser.values : ser.previous)[i]! += w;
      if (isCur) {
        ser.total += w;
        const r = raw.get(label) ?? { count: 0, orders: 0, revenue: 0, channel: channelOf(label) };
        r.count += 1;
        if (orderTotal(s) > 0) r.orders += 1;
        r.revenue += orderTotal(s);
        raw.set(label, r);
      }
      seriesMap.set(label, ser);
    }
  }
  const series = [...seriesMap.values()].filter((x) => x.total > 0).sort((a, b) => b.total - a.total);

  // group by channel (or by raw answer)
  const groups = new Map<string, { count: number; orders: number; revenue: number; kids: { label: string; count: number; revenue: number }[] }>();
  for (const [label, r] of raw) {
    const g = opts.groupByAnswer ? label : r.channel;
    const e = groups.get(g) ?? { count: 0, orders: 0, revenue: 0, kids: [] };
    e.count += r.count;
    e.orders += r.orders;
    e.revenue += r.revenue;
    e.kids.push({ label, count: r.count, revenue: r.revenue });
    groups.set(g, e);
  }
  const total = [...groups.values()].reduce((n, g) => n + g.count, 0);
  const revenue = [...groups.values()].reduce((n, g) => n + g.revenue, 0);
  const orderCount = [...groups.values()].reduce((n, g) => n + g.orders, 0);
  const rows: ChannelRow[] = [...groups.entries()]
    .map(([label, g]) => {
      const kids = g.kids.sort((a, b) => b.count - a.count);
      return {
        label,
        count: g.count,
        share: total ? Math.round((g.count / total) * 1000) / 10 : 0,
        revenue: Math.round(g.revenue * 100) / 100,
        aov: g.orders ? Math.round((g.revenue / g.orders) * 100) / 100 : 0,
        topAnswer: kids[0]?.label ?? "",
        topShare: g.count ? Math.round(((kids[0]?.count ?? 0) / g.count) * 1000) / 10 : 0,
        children: kids,
      };
    })
    .sort((a, b) => b.count - a.count);

  // matrix: raw answers (rows) × channels (columns)
  const columns = rows.slice(0, 8).map((r) => r.label);
  const matrixRows = [...raw.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 12)
    .map(([label, r]) => ({
      label,
      cells: columns.map((c) => (opts.groupByAnswer ? (c === label ? r.count : 0) : c === r.channel ? r.count : 0)),
      total: r.count,
    }));

  const top = rows[0];
  return {
    surveys,
    questions,
    quizId,
    question,
    buckets,
    series,
    rows,
    totals: { count: total, revenue: Math.round(revenue * 100) / 100, aov: orderCount ? Math.round((revenue / orderCount) * 100) / 100 : 0 },
    kpis: {
      withChannelPct: total ? 100 : 0,
      answers: total,
      surveyed,
      answeredPct: surveyed ? Math.round((answeredSessions / surveyed) * 1000) / 10 : 0,
      topChannel: top?.label ?? "—",
      topShare: top?.share ?? 0,
      topAov: top?.aov ?? 0,
      distinct: raw.size,
    },
    matrix: { columns, rows: matrixRows },
    currency,
    from: dayKey(start),
    to: dayKey(now),
  };
}
