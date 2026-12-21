import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate, useSearchParams } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import type { QuizDefinition } from "../types/quiz";
import type { Prisma } from "@prisma/client";
import { useCsvDownload } from "../lib/downloadCsv";

/**
 * /app/quizzes/:id/analytics — funnel per question + KPIs (docs.md §5.4).
 *
 * Filters: date range (days), variant, device, UTM source (query params).
 * Survey views: HDYHAU revenue/AOV by channel (from attributed orders).
 * A/B: comparison table per variant.
 */
/**
 * Orders/revenue for a session: webhook attributions (quiz flow) or, for
 * post-purchase surveys, the order saved on the session itself.
 */
type WithOrder = { attributions: { orderTotal: string | null }[]; orderMeta: unknown };
const metaOrder = (s: WithOrder): { n: number; total: number } => {
  const m = (s.orderMeta ?? {}) as { orderNumber?: string; orderTotal?: string };
  return m.orderNumber ? { n: 1, total: parseFloat(m.orderTotal ?? "0") || 0 } : { n: 0, total: 0 };
};
const ordersOf = (s: WithOrder): number => s.attributions.length || metaOrder(s).n;
const revenueOf = (s: WithOrder): number =>
  s.attributions.length
    ? s.attributions.reduce((n, a) => n + parseFloat(a.orderTotal ?? "0"), 0)
    : metaOrder(s).total;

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
  const orders = sessions.reduce((n, s) => n + ordersOf(s), 0);
  const revenue = sessions.reduce((sum, s) => sum + revenueOf(s), 0);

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
    const vRevenue = vSessions.reduce((sum, s) => sum + revenueOf(s), 0);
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
      if (!answer || ordersOf(s) === 0) continue;
      const value = answer.value as { value?: string | string[] };
      const picked = Array.isArray(value.value)
        ? value.value
        : typeof value.value === "string"
          ? [value.value]
          : [];
      for (const p of picked) {
        const entry = byChannel.get(p) ?? { orders: 0, revenue: 0 };
        entry.orders += ordersOf(s);
        entry.revenue += revenueOf(s);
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

const money = (v: string | number): string =>
  `$${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Metric(props: { label: string; value: string | number; hint?: string }) {
  return (
    <s-box padding="base" border="base" borderRadius="base" background="base">
      <s-stack gap="small-200">
        <s-text color="subdued">{props.label}</s-text>
        <span style={{ fontSize: 24, fontWeight: 650, lineHeight: 1.1 }}>{props.value}</span>
        {props.hint ? <s-text color="subdued">{props.hint}</s-text> : null}
      </s-stack>
    </s-box>
  );
}

function Bar(props: { pct: number; tone?: "base" | "critical" }) {
  return (
    <div
      style={{
        height: 8,
        borderRadius: 4,
        background: "var(--s-color-bg-surface-secondary, #e3e3e3)",
        overflow: "hidden",
        minWidth: 80,
      }}
    >
      <div
        style={{
          width: `${Math.max(0, Math.min(100, props.pct))}%`,
          height: "100%",
          background: props.tone === "critical" ? "#c70a24" : "#303030",
        }}
      />
    </div>
  );
}

export default function Analytics() {
  const csv = useCsvDownload();
  const { quiz, filters, kpis, funnel, breakdowns, variantComparison, revenueByChannel } =
    useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const setFilter = (key: string, value: string): void => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    void navigate(`?${next.toString()}`);
  };

  const sel = (e: Event): string => (e.currentTarget as unknown as { value?: string }).value ?? "";
  const isSurvey = quiz.type === "survey";

  return (
    <s-page heading={`Analytics · ${quiz.name}`} inlineSize="large">
      <s-link slot="breadcrumb-actions" href={`/app/quizzes/${quiz.id}`}>
        {quiz.name}
      </s-link>
      <s-button slot="secondary-actions" icon="export" loading={csv.busy === "quiz"} onClick={() => void csv.run("quiz", `/app/quizzes/${quiz.id}/export`, `${quiz.slug}.csv`)}>
        Export CSV
      </s-button>

      <s-section padding="base">
        <s-grid gridTemplateColumns="repeat(3, 1fr)" gap="base">
          <s-select
            label="Date range"
            value={String(filters.days)}
            onChange={(e: Event) => setFilter("days", sel(e))}
          >
            <s-option value="7">Last 7 days</s-option>
            <s-option value="30">Last 30 days</s-option>
            <s-option value="90">Last 90 days</s-option>
          </s-select>
          <s-select
            label="Variant"
            value={filters.variant}
            onChange={(e: Event) => setFilter("variant", sel(e))}
          >
            <s-option value="">All variants</s-option>
            {variantComparison.map((v) => (
              <s-option key={v.label} value={v.label}>
                Variant {v.label}
              </s-option>
            ))}
          </s-select>
          <s-select
            label="Device"
            value={filters.device}
            onChange={(e: Event) => setFilter("device", sel(e))}
          >
            <s-option value="">All devices</s-option>
            <s-option value="mobile">Mobile</s-option>
            <s-option value="desktop">Desktop</s-option>
            <s-option value="tablet">Tablet</s-option>
          </s-select>
        </s-grid>
      </s-section>

      <s-section heading="Overview">
        <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
          <Metric label="Starts" value={kpis.starts} />
          <Metric
            label="Completion rate"
            value={`${kpis.completionRate}%`}
            hint={`${kpis.completions} completed`}
          />
          <Metric
            label="Emails captured"
            value={kpis.emails}
            hint={`${kpis.emailCaptureRate}% of starts`}
          />
          <Metric label="Results viewed" value={kpis.resultsViewed} />
          <Metric label="Attributed orders" value={kpis.orders} />
          <Metric label="Attributed revenue" value={money(kpis.revenue)} />
          <Metric label="Revenue per start" value={money(kpis.revenuePerStart)} />
        </s-grid>
      </s-section>

      {variantComparison.length > 0 ? (
        <s-section heading="A/B comparison" padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Variant</s-table-header>
              <s-table-header format="numeric">Starts</s-table-header>
              <s-table-header format="numeric">Completions</s-table-header>
              <s-table-header format="numeric">Completion rate</s-table-header>
              <s-table-header format="numeric">Email capture</s-table-header>
              <s-table-header format="numeric">Revenue</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {variantComparison.map((v) => (
                <s-table-row key={v.label}>
                  <s-table-cell>
                    <s-text type="strong">Variant {v.label}</s-text>
                  </s-table-cell>
                  <s-table-cell>{v.starts}</s-table-cell>
                  <s-table-cell>{v.completions}</s-table-cell>
                  <s-table-cell>{v.completionRate}%</s-table-cell>
                  <s-table-cell>{v.emailCaptureRate}%</s-table-cell>
                  <s-table-cell>{money(v.revenue)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      ) : null}

      <s-section heading="Drop-off per question" padding="none">
        {funnel.length === 0 ? (
          <s-box padding="base">
            <s-paragraph color="subdued">
              No data yet. Funnel appears once the {isSurvey ? "survey" : "quiz"} is
              published and has views.
            </s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Question</s-table-header>
              <s-table-header format="numeric">Views</s-table-header>
              <s-table-header format="numeric">Answered</s-table-header>
              <s-table-header>Answer rate</s-table-header>
              <s-table-header format="numeric">Drop-off</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {funnel.map((f) => (
                <s-table-row key={f.title}>
                  <s-table-cell>{f.title}</s-table-cell>
                  <s-table-cell>{f.views}</s-table-cell>
                  <s-table-cell>{f.answered}</s-table-cell>
                  <s-table-cell>
                    <Bar pct={100 - f.dropOffPct} />
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge
                      tone={f.dropOffPct >= 50 ? "critical" : f.dropOffPct >= 25 ? "warning" : "success"}
                    >
                      {f.dropOffPct}%
                    </s-badge>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      {revenueByChannel.length > 0 ? (
        <s-section heading="Revenue by answer" padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Answer</s-table-header>
              <s-table-header format="numeric">Orders</s-table-header>
              <s-table-header format="numeric">Revenue</s-table-header>
              <s-table-header format="numeric">AOV</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {revenueByChannel.map((c) => (
                <s-table-row key={c.channel}>
                  <s-table-cell>{c.channel}</s-table-cell>
                  <s-table-cell>{c.orders}</s-table-cell>
                  <s-table-cell>{money(c.revenue)}</s-table-cell>
                  <s-table-cell>{money(c.aov)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      ) : null}

      {breakdowns.length === 0 ? (
        <s-section heading="Answer breakdowns">
          <s-paragraph color="subdued">No option questions have been answered yet.</s-paragraph>
        </s-section>
      ) : (
        breakdowns.map((b) => {
          const total = b.options.reduce((n, o) => n + o.count, 0) + b.otherCount;
          return (
            <s-section key={b.question} heading={b.question} padding="none">
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">Answer</s-table-header>
                  <s-table-header format="numeric">Responses</s-table-header>
                  <s-table-header>Share</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {[...b.options, ...(b.otherCount > 0 ? [{ label: "Other", count: b.otherCount }] : [])].map(
                    (o) => (
                      <s-table-row key={o.label}>
                        <s-table-cell>{o.label}</s-table-cell>
                        <s-table-cell>{o.count}</s-table-cell>
                        <s-table-cell>
                          <s-stack direction="inline" gap="small-200" alignItems="center">
                            <Bar pct={total ? (o.count / total) * 100 : 0} />
                            <s-text color="subdued">
                              {total ? Math.round((o.count / total) * 100) : 0}%
                            </s-text>
                          </s-stack>
                        </s-table-cell>
                      </s-table-row>
                    ),
                  )}
                </s-table-body>
              </s-table>
            </s-section>
          );
        })
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
