import type { Prisma, QuizSession, Answer } from "@prisma/client";
import db from "../db.server";
import { decryptPII, hashPII } from "./pii";
import type { OrderMeta } from "./orderMeta";
import { META_COLUMNS, questionColumns, type ResponseFilters, type ResponseRow } from "./responsesShared";
import type { QuizDefinition } from "../types/quiz";

/** questionId -> (optionId -> label), from the latest version of every quiz/survey. */
export type LabelMap = Map<string, Map<string, string>>;

export async function loadLabelMap(): Promise<LabelMap> {
  const out: LabelMap = new Map();
  const seen = new Set<string>();
  for (const v of await db.quizVersion.findMany({ orderBy: { version: "desc" } })) {
    if (seen.has(v.quizId)) continue;
    seen.add(v.quizId);
    for (const st of ((v.definition ?? {}) as unknown as QuizDefinition).steps ?? []) {
      if (st.type !== "question" || !st.options) continue;
      const m = out.get(st.questionId) ?? new Map<string, string>();
      for (const o of st.options) m.set(o.id, o.label);
      out.set(st.questionId, m);
    }
  }
  return out;
}

function answerText(value: unknown, labels?: Map<string, string>): string {
  if (value == null) return "";
  const v = value as { value?: unknown; otherText?: string };
  const inner = v.value;
  const lab = (x: unknown): string => labels?.get(String(x)) ?? (x === "__other__" ? "Other" : String(x));
  const parts: string[] = [];
  if (Array.isArray(inner)) parts.push(inner.map(lab).join(", "));
  else if (typeof inner === "string" || typeof inner === "number") parts.push(lab(inner));
  else if (inner && typeof inner === "object") parts.push(JSON.stringify(inner));
  if (v.otherText) parts.push(v.otherText);
  return parts.join(" — ");
}

export function buildWhere(f: ResponseFilters): Prisma.QuizSessionWhereInput {
  const where: Prisma.QuizSessionWhereInput = f.quizId ? { quizId: f.quizId } : {};
  if (f.days > 0) where.startedAt = { gte: new Date(Date.now() - f.days * 86_400_000) };
  const q = f.q.trim();
  if (q) {
    const insensitive = "insensitive" as const;
    where.OR = [
      { emailHash: hashPII(q.toLowerCase()) },
      { orderId: { contains: q } },
      { shopifyCustomerId: { contains: q } },
      { orderMeta: { path: ["orderNumber"], string_contains: q.replace(/^#/, "") } },
      { orderMeta: { path: ["name"], string_contains: q, mode: insensitive } },
      { orderMeta: { path: ["lastName"], string_contains: q, mode: insensitive } },
      { answers: { some: { value: { path: ["value"], string_contains: q, mode: insensitive } } } },
      { answers: { some: { value: { path: ["otherText"], string_contains: q, mode: insensitive } } } },
    ];
  }
  return where;
}

export function toRow(
  s: QuizSession & { answers: Answer[] },
  includePii: boolean,
  labels?: LabelMap,
): ResponseRow {
  const meta = (s.orderMeta ?? {}) as OrderMeta;
  const answers: Record<string, string> = {};
  for (const a of s.answers) answers[a.questionId] = answerText(a.value, labels?.get(a.questionId));
  const email = decryptPII(s.emailEnc) ?? "";
  const phone = decryptPII(s.phoneEnc) ?? "";
  const maskedMeta: OrderMeta = includePii
    ? meta
    : { ...meta, name: undefined, firstName: undefined, lastName: undefined };
  return {
    id: s.id,
    submittedAt: s.startedAt.toISOString(),
    completed: !!s.completedAt,
    email: includePii ? email : maskEmail(email),
    phone: includePii ? phone : "",
    customerId: includePii ? (s.shopifyCustomerId ?? "") : "",
    meta: maskedMeta,
    utmSource: s.utmSource ?? "",
    utmMedium: s.utmMedium ?? "",
    utmCampaign: s.utmCampaign ?? "",
    landingUrl: s.landingUrl ?? "",
    answers,
  };
}

function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!user || !domain) return "";
  return `${user.slice(0, 1)}***@${domain}`;
}

export async function loadResponses(
  f: ResponseFilters,
  opts: { includePii: boolean; skip?: number; take?: number },
): Promise<{ rows: ResponseRow[]; total: number }> {
  const where = buildWhere(f);
  const [sessions, total] = await Promise.all([
    db.quizSession.findMany({
      where,
      include: { answers: true },
      orderBy: { startedAt: "desc" },
      skip: opts.skip,
      take: opts.take,
    }),
    db.quizSession.count({ where }),
  ]);
  const labels = await loadLabelMap();
  return { rows: sessions.map((s) => toRow(s, opts.includePii, labels)), total };
}

/** Builds the responses CSV (shared by the manual export route and scheduled exports). */
export async function buildResponsesCsv(opts: {
  quizId: string;
  q?: string;
  days: number;
  cols?: string[];
  questions?: string[];
  pii: boolean;
}): Promise<{ csv: string; slug: string } | null> {
  const quiz = await db.quiz.findUnique({ where: { id: opts.quizId } });
  if (!quiz) return null;
  const version = await db.quizVersion.findFirst({ where: { quizId: opts.quizId }, orderBy: { version: "desc" } });
  const questions = questionColumns((version?.definition ?? null) as unknown as QuizDefinition | null);
  const metaCols = META_COLUMNS.filter(
    (c) => (opts.cols?.length ? opts.cols.includes(c.key) : true) && (opts.pii || !c.pii || c.key === "email"),
  );
  const qCols = opts.questions?.length ? questions.filter((c) => opts.questions!.includes(c.id)) : questions;
  const { rows } = await loadResponses({ quizId: opts.quizId, q: opts.q ?? "", days: opts.days }, { includePii: opts.pii });
  // Spreadsheet formula-injection guard for free-text values.
  const esc = (v: string): string => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = [...metaCols.map((c) => c.label), ...qCols.map((c) => c.title)];
  const lines = rows.map((r) =>
    [...metaCols.map((c) => c.get(r)), ...qCols.map((c) => r.answers[c.id] ?? "")].map(esc).join(","),
  );
  return { csv: [header.map(esc).join(","), ...lines].join("\n"), slug: quiz.slug };
}
