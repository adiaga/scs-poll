import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useSearchParams } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import type { QuizDefinition } from "../types/quiz";
import type { Prisma } from "@prisma/client";

/**
 * /app/quizzes/:id/analytics — funnel per question + KPIs (docs.md §5.4).
 *
 * Filters: date range (days), variant, device, UTM source (query params).
 * Survey views: HDYHAU revenue/AOV by channel (from attributed orders).
 * A/B: comparison table per variant.
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const url = new URL(request.url);
  const days = Math.min(parseInt(url.searchParams.get("days") ?? "30", 10) || 30, 365);
  const variant = url.searchParams.get("variant") ?? "";
  const device = url.searchParams.get("device") ?? "";
  const utmSource = url.searchParams.get("utm") ?? "";

  const quiz = await db.quiz.findUnique({ where: { id: params.id } });
  if (!quiz) throw new Response("Quiz not found", { status: 404 });

  const version = await db.quizVersion.findFirst({
    where: { quizId: quiz.id, publishedAt: { not: null } },
    orderBy: { version: "desc" },
  });
  const def = (version?.definition ?? null) as QuizDefinition | null;

  const where: Prisma.QuizSessionWhereInput = {
    quizId: quiz.id,
    startedAt: { gte: new Date(Date.now() - days * 86400_000) },
  };
  if (variant) where.variantLabel = variant;
  if (device) where.device = device;
  if (utmSource) where.utmSource = utmSource;

  const sessions = await db.quizSession.findMany({
    where,
    include: { answers: true, recommendations: true, attributions: true },
    orderBy: { startedAt: "desc" },
    take: 5000,
  });

  const starts = sessions.length;
  const completions = sessions.filter((s) => s.completedAt).length;
  const emails = sessions.filter((s) => s.emailEnc).length;
  const resultsViewed = sessions.filter((s) => s.recommendations.length > 0).length;
  const orders = sessions.reduce((n, s) => n + s.attributions.length, 0);
  const revenue = sessions.reduce(
    (sum, s) =>
      sum +
      s.attributions.reduce((n, a) => n + parseFloat(a.orderTotal ?? "0"), 0),
    0,
  );

  // Funnel per question: views (view_step) vs answers per step id.
  const events = await db.event.findMany({
    where: { session: where },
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

  // A/B comparison per variant label.
  const variantLabels = [
    ...new Set(
      (def?.settings?.variants ?? []).map((v) => v.label).concat(
        sessions.map((s) => s.variantLabel).filter((l): l is string => l != null),
      ),
    ),
  ];
  const variantComparison = variantLabels.map((label) => {
    const vSessions = sessions.filter((s) => s.variantLabel === label);
    const vCompletions = vSessions.filter((s) => s.completedAt).length;
    const vEmails = vSessions.filter((s) => s.emailEnc).length;
    const vRevenue = vSessions.reduce(
      (sum, s) =>
        sum + s.attributions.reduce((n, a) => n + parseFloat(a.orderTotal ?? "0"), 0),
      0,
    );
    return {
      label,
      starts: vSessions.length,
      completions: vCompletions,
      completionRate: vSessions.length
        ? Math.round((vCompletions / vSessions.length) * 100)
        : 0,
      emailCaptureRate: vSessions.length
        ? Math.round((vEmails / vSessions.length) * 100)
        : 0,
      revenue: vRevenue.toFixed(2),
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
        questionId: step.questionId,
        options: (step.options ?? []).map((o) => ({
          label: o.label,
          count: counts.get(o.id) ?? 0,
        })),
        otherCount: counts.get("__other__") ?? 0,
      };
    })
    .filter((b): b is NonNullable<typeof b> => b !== null);

  // Survey view: revenue/AOV by channel answer (HDYHAU parity, docs.md §5.4).
  // For quizzes the same view works for any option question that has
  // attributed orders; we default to the first option question.
  const channelQuestion = breakdowns[0]?.questionId ?? null;
  let revenueByChannel: Array<{ channel: string; orders: number; revenue: number; aov: number }> = [];
  if (channelQuestion) {
    const byChannel = new Map<string, { orders: number; revenue: number }>();
    for (const s of sessions) {
      const answer = s.answers.find((a) => a.questionId === channelQuestion);
      if (!answer || s.attributions.length === 0) continue;
      const value = answer.value as { value?: string | string[] };
      const picked = Array.isArray(value.value)
        ? value.value
        : typeof value.value === "string"
          ? [value.value]
          : [];
      for (const p of picked) {
        const entry = byChannel.get(p) ?? { orders: 0, revenue: 0 };
        entry.orders += s.attributions.length;
        entry.revenue += s.attributions.reduce(
          (n, a) => n + parseFloat(a.orderTotal ?? "0"),
          0,
        );
        byChannel.set(p, entry);
      }
    }
    revenueByChannel = [...byChannel.entries()].map(([channel, e]) => ({
      channel,
      orders: e.orders,
      revenue: e.revenue,
      aov: e.orders ? e.revenue / e.orders : 0,
    }));
  }

  return {
    quiz: { id: quiz.id, name: quiz.name, slug: quiz.slug, type: quiz.type },
    filters: { days, variant, device, utm: utmSource },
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
    variantComparison,
    revenueByChannel,
  };
};

export default function Analytics() {
  const { quiz, filters, kpis, funnel, breakdowns, variantComparison, revenueByChannel } =
    useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    return `?${next.toString()}`;
  };

  return (
    <s-page heading={`Analytics — ${quiz.name}`}>
      <s-link slot="aside" href={`/app/quizzes/${quiz.id}`}>
        ← Editor
      </s-link>

      <s-section heading="Filters">
        <s-stack direction="inline" gap="base">
          {[7, 30, 90].map((d) => (
            <s-link key={d} href={setFilter("days", String(d))}>
              {d}d{filters.days === d ? " ✓" : ""}
            </s-link>
          ))}
          <span> | </span>
          <s-link href={setFilter("variant", "")}>all variants</s-link>
          {variantComparison.map((v) => (
            <s-link key={v.label} href={setFilter("variant", v.label)}>
              {v.label}
              {filters.variant === v.label ? " ✓" : ""}
            </s-link>
          ))}
          <span> | </span>
          <s-link href={setFilter("device", "")}>all devices</s-link>
          {["mobile", "desktop", "tablet"].map((d) => (
            <s-link key={d} href={setFilter("device", d)}>
              {d}
              {filters.device === d ? " ✓" : ""}
            </s-link>
          ))}
        </s-stack>
      </s-section>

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
                <td>
                  {kpis.emails} ({kpis.emailCaptureRate}%)
                </td>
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

      {variantComparison.length > 0 && (
        <s-section heading="A/B comparison">
          <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ textAlign: "left" }}>
                  <th>Variant</th>
                  <th>Starts</th>
                  <th>Completions</th>
                  <th>Completion rate</th>
                  <th>Email capture</th>
                  <th>Revenue</th>
                </tr>
              </thead>
              <tbody>
                {variantComparison.map((v) => (
                  <tr key={v.label}>
                    <td>{v.label}</td>
                    <td>{v.starts}</td>
                    <td>{v.completions}</td>
                    <td>{v.completionRate}%</td>
                    <td>{v.emailCaptureRate}%</td>
                    <td>${v.revenue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </s-box>
        </s-section>
      )}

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

      {revenueByChannel.length > 0 && (
        <s-section heading="Revenue / AOV by answer (first option question)">
          <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ textAlign: "left" }}>
                  <th>Answer</th>
                  <th>Orders</th>
                  <th>Revenue</th>
                  <th>AOV</th>
                </tr>
              </thead>
              <tbody>
                {revenueByChannel.map((c) => (
                  <tr key={c.channel}>
                    <td>{c.channel}</td>
                    <td>{c.orders}</td>
                    <td>${c.revenue.toFixed(2)}</td>
                    <td>${c.aov.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </s-box>
        </s-section>
      )}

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
                  {b.otherCount > 0 && (
                    <tr>
                      <td>Other</td>
                      <td>{b.otherCount}</td>
                    </tr>
                  )}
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
