import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import type { QuizDefinition } from "../types/quiz";

/**
 * /app/quizzes/:id/analytics — funnel per question + KPIs (docs.md §5.4).
 *
 * MVP: server-rendered aggregates. The filterable dashboard (device, variant,
 * UTM splits) lands with the builder-polish phase.
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const quiz = await db.quiz.findUnique({ where: { id: params.id } });
  if (!quiz) throw new Response("Quiz not found", { status: 404 });

  const version = await db.quizVersion.findFirst({
    where: { quizId: quiz.id, publishedAt: { not: null } },
    orderBy: { version: "desc" },
  });
  const def = (version?.definition ?? null) as QuizDefinition | null;

  const sessions = await db.quizSession.findMany({
    where: { quizId: quiz.id },
    include: { answers: true, recommendations: true },
    orderBy: { startedAt: "desc" },
    take: 5000,
  });

  const starts = sessions.length;
  const completions = sessions.filter((s) => s.completedAt).length;
  const emails = sessions.filter((s) => s.emailEnc).length;
  const resultsViewed = sessions.filter((s) =>
    s.recommendations.some(() => true),
  ).length;
  const orders = await db.attribution.count({ where: { session: { quizId: quiz.id } } });
  const revenueRows = await db.attribution.findMany({
    where: { session: { quizId: quiz.id } },
    select: { orderTotal: true },
  });
  const revenue = revenueRows.reduce((sum, r) => sum + parseFloat(r.orderTotal ?? "0"), 0);

  // Funnel per question: views (view_step) vs answers per step id.
  const events = await db.event.findMany({
    where: { session: { quizId: quiz.id } },
    select: { type: true, stepId: true },
  });
  const questionSteps = (def?.steps ?? []).filter((s) => s.type === "question");

  const funnel = questionSteps.map((step) => {
    const views = events.filter(
      (e) => e.type === "view_step" && e.stepId === step.id,
    ).length;
    const answered = sessions.filter((s) =>
      s.answers.some((a) => a.stepId === step.id),
    ).length;
    const dropOff = views > 0 ? Math.round(((views - answered) / views) * 100) : 0;
    return {
      title: step.type === "question" ? step.title : step.id,
      views,
      answered,
      dropOffPct: dropOff,
    };
  });

  // Answer breakdowns for option questions.
  const breakdowns = questionSteps
    .filter((s) => s.type === "question" && s.options?.length)
    .map((step) => {
      if (step.type !== "question") return null;
      const counts = new Map<string, number>();
      for (const s of sessions) {
        for (const a of s.answers) {
          if (a.stepId !== step.id) continue;
          const value = a.value as { value?: string | string[] };
          const picked = Array.isArray(value.value)
            ? value.value
            : typeof value.value === "string"
              ? [value.value]
              : [];
          for (const p of picked) counts.set(p, (counts.get(p) ?? 0) + 1);
        }
      }
      return {
        question: step.title,
        options: (step.options ?? []).map((o) => ({
          label: o.label,
          count: counts.get(o.id) ?? 0,
        })),
      };
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);

  return {
    quiz: { id: quiz.id, name: quiz.name, slug: quiz.slug, type: quiz.type },
    kpis: {
      starts,
      completions,
      completionRate: starts ? Math.round((completions / starts) * 100) : 0,
      emails,
      emailCaptureRate: starts ? Math.round((emails / starts) * 100) : 0,
      resultsViewed,
      orders,
      revenue: revenue.toFixed(2),
      revenuePerStart: starts ? (revenue / starts).toFixed(2) : "0",
    },
    funnel,
    breakdowns,
  };
};

export default function Analytics() {
  const { quiz, kpis, funnel, breakdowns } = useLoaderData<typeof loader>();

  return (
    <s-page heading={`Analytics — ${quiz.name}`}>
      <s-link slot="aside" href={`/app/quizzes/${quiz.id}`}>
        ← Editor
      </s-link>

      <s-section heading="KPIs">
        <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              <tr>
                <td>Starts</td>
                <td>{kpis.starts}</td>
                <td>Completion rate</td>
                <td>{kpis.completionRate}%</td>
                <td>Emails captured</td>
                <td>{kpis.emails} ({kpis.emailCaptureRate}%)</td>
              </tr>
              <tr>
                <td>Results viewed</td>
                <td>{kpis.resultsViewed}</td>
                <td>Attributed orders</td>
                <td>{kpis.orders}</td>
                <td>Revenue (attributed)</td>
                <td>${kpis.revenue}</td>
              </tr>
              <tr>
                <td>Revenue per start</td>
                <td>${kpis.revenuePerStart}</td>
                <td />
                <td />
                <td />
                <td />
              </tr>
            </tbody>
          </table>
        </s-box>
      </s-section>

      <s-section heading="Funnel per question (drop-off)">
        <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <th>Question</th>
                <th>Views</th>
                <th>Answered</th>
                <th>Drop-off</th>
              </tr>
            </thead>
            <tbody>
              {funnel.map((f) => (
                <tr key={f.title}>
                  <td>{f.title}</td>
                  <td>{f.views}</td>
                  <td>{f.answered}</td>
                  <td>{f.dropOffPct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </s-box>
      </s-section>

      <s-section heading="Answer breakdowns">
        {breakdowns.length === 0 ? (
          <s-paragraph>No option questions answered yet.</s-paragraph>
        ) : (
          breakdowns.map((b) => (
            <s-box key={b.question} padding="base" borderWidth="base" borderRadius="base">
              <s-heading>{b.question}</s-heading>
              <table style={{ width: "100%" }}>
                <tbody>
                  {b.options.map((o) => (
                    <tr key={o.label}>
                      <td>{o.label}</td>
                      <td>{o.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </s-box>
          ))
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
