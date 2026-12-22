import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { decryptPII } from "../lib/pii";
import { isAdmin } from "../lib/roles";
import type { QuizDefinition } from "../types/quiz";

/**
 * /app/quizzes/:id/export — CSV export (docs.md §5.9).
 *
 * One row per session; one column per question + UTMs + completion + order
 * attribution. PII columns (email/phone) are only included with ?pii=1 and
 * only for Admin-role users (docs.md §5.11); everyone is authenticated
 * staff, but PII stays Admin-only.
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const url = new URL(request.url);
  const includePii = url.searchParams.get("pii") === "1";
  if (includePii && !(await isAdmin(request))) {
    throw new Response("Admin role required for PII export", { status: 403 });
  }

  const quiz = await db.quiz.findUnique({ where: { id: params.id } });
  if (!quiz) throw new Response("Quiz not found", { status: 404 });

  const version = await db.quizVersion.findFirst({
    where: { quizId: quiz.id },
    orderBy: { version: "desc" },
  });
  const def = (version?.definition ?? null) as QuizDefinition | null;

  const questionSteps = (def?.steps ?? []).filter((s) => s.type === "question");
  const sessions = await db.quizSession.findMany({
    where: { quizId: quiz.id },
    include: { answers: true, attributions: true },
    orderBy: { startedAt: "desc" },
  });

  const questionColumns = questionSteps.map((s) =>
    s.type === "question" ? s.questionId : s.id,
  );

  const header = [
    "session_id",
    "started_at",
    "completed_at",
    ...questionColumns,
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "landing_url",
    "device",
    "variant",
    "order_id",
    "order_total",
    ...(includePii ? ["customer_id", "email", "phone"] : []),
  ];

  const rows = sessions.map((s) => {
    const byQuestion = new Map(s.answers.map((a) => [a.questionId, a]));
    const cell = (questionId: string) => {
      const a = byQuestion.get(questionId);
      if (!a) return "";
      const v = a.value as { value?: unknown; otherText?: string };
      const withOther = (text: string) =>
        [text === "__other__" ? "Other" : text, v.otherText].filter(Boolean).join(" — ");
      if (Array.isArray(v.value)) {
        return withOther(v.value.map((x) => (x === "__other__" ? "Other" : x)).join("|"));
      }
      if (typeof v.value === "string") return withOther(v.value);
      if (v.value && typeof v.value === "object") return JSON.stringify(v.value);
      return v.otherText ?? "";
    };
    const attribution = s.attributions[0];
    return [
      s.id,
      s.startedAt.toISOString(),
      s.completedAt?.toISOString() ?? "",
      ...questionColumns.map(cell),
      s.utmSource ?? "",
      s.utmMedium ?? "",
      s.utmCampaign ?? "",
      s.landingUrl ?? "",
      s.device ?? "",
      s.variantLabel ?? "",
      attribution?.orderId ?? "",
      attribution?.orderTotal ?? "",
      ...(includePii
        ? [s.shopifyCustomerId ?? "", decryptPII(s.emailEnc) ?? "", decryptPII(s.phoneEnc) ?? ""]
        : []),
    ];
  });

  // Spreadsheet formula-injection guard for free-text values.
  const escape = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = [header, ...rows]
    .map((row) => row.map((c) => escape(String(c ?? ""))).join(","))
    .join("\n");

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${quiz.slug}${includePii ? "-pii" : ""}.csv"`,
    },
  });
};
