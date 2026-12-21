import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

/**
 * /app/export — CSV summary of every quiz and survey (name, type, status,
 * all-time starts / completions). No PII. Per-quiz response exports live at
 * /app/quizzes/:id/export.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const [quizzes, starts, completions] = await Promise.all([
    db.quiz.findMany({
      orderBy: { createdAt: "desc" },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    }),
    db.quizSession.groupBy({ by: ["quizId"], _count: { id: true } }),
    db.quizSession.groupBy({
      by: ["quizId"],
      where: { completedAt: { not: null } },
      _count: { id: true },
    }),
  ]);

  const header = [
    "name",
    "slug",
    "type",
    "status",
    "placement",
    "latest_version",
    "starts",
    "completions",
    "completion_rate",
    "created_at",
  ];
  const rows = quizzes.map((q) => {
    const s = starts.find((x) => x.quizId === q.id)?._count.id ?? 0;
    const c = completions.find((x) => x.quizId === q.id)?._count.id ?? 0;
    return [
      q.name,
      q.slug,
      q.type,
      q.status,
      q.placement,
      q.versions[0]?.version ?? 0,
      s,
      c,
      s ? `${Math.round((c / s) * 100)}%` : "",
      q.createdAt.toISOString(),
    ];
  });

  // Spreadsheet formula-injection guard for user-controlled names.
  const escape = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = [header, ...rows]
    .map((row) => row.map((c) => escape(String(c ?? ""))).join(","))
    .join("\n");

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="quizzes-and-surveys.csv"',
    },
  });
};
