import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useEffect, useState } from "react";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { sweepAbandonedQuiz } from "../lib/abandoned";
import { useCsvDownload } from "../lib/downloadCsv";

/**
 * /app/quizzes — quiz/survey list (docs.md §5.1) with 7-day starts/completions,
 * plus the abandoned-quiz sweep action (docs.md §5.6: fires after 30 min
 * idle when an email is known; triggered from the admin until a cron exists).
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const quizzes = await db.quiz.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      versions: { orderBy: { version: "desc" }, take: 1 },
      _count: { select: { versions: true } },
    },
  });

  const since = new Date(Date.now() - 7 * 86400_000);
  const stats = await db.quizSession.groupBy({
    by: ["quizId"],
    where: { startedAt: { gte: since } },
    _count: { id: true },
  });
  const completions = await db.quizSession.groupBy({
    by: ["quizId"],
    where: { startedAt: { gte: since }, completedAt: { not: null } },
    _count: { id: true },
  });

  return {
    quizzes: quizzes.map((q) => ({
      id: q.id,
      name: q.name,
      slug: q.slug,
      type: q.type,
      status: q.status,
      placement: q.placement,
      latestVersion: q.versions[0]?.version ?? 0,
      published: q.versions[0]?.publishedAt != null,
      starts: stats.find((s) => s.quizId === q.id)?._count.id ?? 0,
      completions: completions.find((c) => c.quizId === q.id)?._count.id ?? 0,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent"));

  if (intent === "create") {
    const name = String(form.get("name") ?? "").trim();
    const type = String(form.get("type") ?? "quiz");
    if (!name) return { error: "Name is required" };
    const slug = `${type}-${Date.now().toString(36)}`;
    const created = await db.quiz.create({
      data: {
        shop: session.shop,
        name,
        slug,
        type,
        placement: type === "survey" ? "thank_you" : "page",
        createdBy: session.shop,
        versions: {
          create: {
            version: 1,
            definition: defaultDefinition(name, type),
            mapping: type === "quiz" ? defaultMapping() : undefined,
          },
        },
      },
    });
    return redirect(`/app/quizzes/${created.id}`);
  }

  if (intent === "sweep_abandoned") {
    // Shared with the cron route /api/cron/abandoned (docs.md §5.6).
    const swept = await sweepAbandonedQuiz();
    return { swept };
  }

  return { error: "Unknown action" };
};

function defaultDefinition(name: string, type: string) {
  return type === "quiz"
    ? {
        schemaVersion: 1,
        steps: [
          { id: "intro", type: "intro", title: name, ctaLabel: "Start" },
          {
            id: "q1",
            type: "question",
            questionId: "q1",
            questionType: "single",
            title: "Your first question",
            required: true,
            options: [
              { id: "a", label: "Option A" },
              { id: "b", label: "Option B" },
            ],
          },
        ],
        logic: [],
        endScreens: [
          { id: "end", type: "thankyou", title: "Thanks!" },
        ],
        settings: {
          progressStyle: "bar",
          allowBack: true,
          resumeDays: 7,
          capture: {
            mode: "gate_skip",
            emailRequired: true,
            klaviyo: {},
            consentText: "Email me exclusive offers and news.",
            smsConsentText:
              "By checking this box you agree to receive SMS at the number provided. Msg & data rates may apply. Reply STOP to cancel, HELP for help.",
          },
          ga4: true,
          defaultEndScreenId: "end",
          variants: [],
        },
        theme: {},
      }
    : {
        schemaVersion: 1,
        steps: [
          {
            id: "q1",
            type: "question",
            questionId: "q1",
            questionType: "single",
            title: "How did you hear about us?",
            required: true,
            options: [
              { id: "tiktok", label: "TikTok" },
              { id: "instagram", label: "Instagram" },
              { id: "search", label: "Google/Search" },
              { id: "friend", label: "Friend or family" },
            ],
            otherOption: { label: "Other" },
          },
          {
            id: "q2",
            type: "question",
            questionId: "q2",
            questionType: "text",
            title: "What made you buy today?",
            required: false,
            placeholder: "Tell us what tipped you over the line",
          },
        ],
        logic: [],
        endScreens: [
          { id: "end", type: "thankyou", title: "Thanks for your feedback!" },
        ],
        settings: {
          progressStyle: "text",
          allowBack: true,
          resumeDays: 7,
          capture: {
            mode: "off",
            emailRequired: false,
            klaviyo: {},
            consentText: "",
            smsConsentText: "",
          },
          ga4: false,
          defaultEndScreenId: "end",
          variants: [],
        },
        theme: {},
      };
}

function defaultMapping() {
  return {
    mode: "rules",
    rules: [],
    maxResults: 3,
    tieBreak: "manual",
  };
}

const STATUS_TONE: Record<string, "success" | "warning" | "neutral" | "info"> = {
  live: "success",
  paused: "warning",
  draft: "info",
  archived: "neutral",
};

const PLACEMENT_LABEL: Record<string, string> = {
  page: "Storefront page",
  thank_you: "Thank-you page",
  order_status: "Order status page",
};

function pct(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "—";
}

export default function Index() {
  const csv = useCsvDownload();
  const { quizzes } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [name, setName] = useState("");
  const [type, setType] = useState<"quiz" | "survey">("quiz");

  const creating =
    fetcher.state !== "idle" && fetcher.formData?.get("intent") === "create";
  const sweeping =
    fetcher.state !== "idle" && fetcher.formData?.get("intent") === "sweep_abandoned";

  useEffect(() => {
    if (fetcher.data && "swept" in fetcher.data) {
      shopify.toast.show(`Fired ${fetcher.data.swept} abandoned-quiz events`);
    }
  }, [fetcher.data, shopify]);

  const totals = quizzes.reduce(
    (t, q) => ({
      live: t.live + (q.status === "live" ? 1 : 0),
      starts: t.starts + q.starts,
      completions: t.completions + q.completions,
    }),
    { live: 0, starts: 0, completions: 0 },
  );

  const createNew = () => {
    if (!name.trim()) return;
    fetcher.submit({ intent: "create", name: name.trim(), type }, { method: "POST" });
  };

  return (
    <s-page heading="Quizzes & Surveys" inlineSize="large">
      <s-button slot="secondary-actions" icon="export" loading={csv.busy === "all"} onClick={() => void csv.run("all", "/app/export", "quizzes-and-surveys.csv")}>
        Export to CSV
      </s-button>
      <s-button
        slot="primary-action"
        variant="primary"
        icon="plus"
        commandFor="create-modal"
        command="--show"
      >
        Create
      </s-button>

      {fetcher.data && "error" in fetcher.data && fetcher.data.error ? (
        <s-banner tone="critical" dismissible>
          {fetcher.data.error}
        </s-banner>
      ) : null}

      <s-section padding="base">
        <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="base">
          <s-stack gap="small-200">
            <s-text color="subdued">Live</s-text>
            <span style={{ fontSize: 26, fontWeight: 650, lineHeight: 1.1 }}>{totals.live}</span>
            <s-text color="subdued">of {quizzes.length} total</s-text>
          </s-stack>
          <s-stack gap="small-200">
            <s-text color="subdued">Starts (7 days)</s-text>
            <span style={{ fontSize: 26, fontWeight: 650, lineHeight: 1.1 }}>{totals.starts}</span>
            <s-text color="subdued">all quizzes and surveys</s-text>
          </s-stack>
          <s-stack gap="small-200">
            <s-text color="subdued">Completions (7 days)</s-text>
            <span style={{ fontSize: 26, fontWeight: 650, lineHeight: 1.1 }}>{totals.completions}</span>
            <s-text color="subdued">finished to the end screen</s-text>
          </s-stack>
          <s-stack gap="small-200">
            <s-text color="subdued">Completion rate</s-text>
            <span style={{ fontSize: 26, fontWeight: 650, lineHeight: 1.1 }}>{pct(totals.completions, totals.starts)}</span>
            <s-text color="subdued">completions / starts</s-text>
          </s-stack>
        </s-grid>
      </s-section>

      {quizzes.length === 0 ? (
        <s-section>
          <s-stack gap="base" alignItems="center">
            <s-heading>Create your first quiz or survey</s-heading>
            <s-paragraph>
              Quizzes recommend products and capture email/SMS. Surveys collect
              post-purchase feedback on the thank-you page.
            </s-paragraph>
            <s-button variant="primary" commandFor="create-modal" command="--show">
              Create
            </s-button>
          </s-stack>
        </s-section>
      ) : (
        <s-section padding="none" accessibilityLabel="All quizzes and surveys">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header>Type</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Placement</s-table-header>
              <s-table-header format="numeric">Starts (7d)</s-table-header>
              <s-table-header format="numeric">Completions (7d)</s-table-header>
              <s-table-header format="numeric">Rate</s-table-header>
              <s-table-header>Version</s-table-header>
              <s-table-header>Responses</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {quizzes.map((q) => (
                <s-table-row key={q.id} clickDelegate={`quiz-link-${q.id}`}>
                  <s-table-cell>
                    <s-stack gap="none">
                      <s-link id={`quiz-link-${q.id}`} href={`/app/quizzes/${q.id}`}>
                        {q.name}
                      </s-link>
                      <s-text color="subdued">/{q.slug}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-icon type={q.type === "quiz" ? "forms" : "chat"} />
                      <s-text>{q.type === "quiz" ? "Quiz" : "Survey"}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={STATUS_TONE[q.status] ?? "neutral"}>
                      {q.status.charAt(0).toUpperCase() + q.status.slice(1)}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    {PLACEMENT_LABEL[q.placement] ?? q.placement}
                  </s-table-cell>
                  <s-table-cell>{q.starts}</s-table-cell>
                  <s-table-cell>{q.completions}</s-table-cell>
                  <s-table-cell>{pct(q.completions, q.starts)}</s-table-cell>
                  <s-table-cell>v{q.latestVersion}</s-table-cell>
                  <s-table-cell>
                    <s-link onClick={() => void csv.run(q.id, `/app/quizzes/${q.id}/export`, `${q.slug}.csv`)}>{csv.busy === q.id ? "Exporting…" : "Export CSV"}</s-link>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}

      <s-section heading="Abandoned quiz sweep">
        <s-stack gap="base">
          <s-paragraph>
            Fires the <s-text type="strong">Abandoned SCS Quiz</s-text> Klaviyo
            event for sessions idle for 30+ minutes that already captured an
            email. Run it manually until the cron job is wired.
          </s-paragraph>
          <s-stack direction="inline">
            <s-button
              icon="send"
              loading={sweeping ? true : undefined}
              onClick={() =>
                fetcher.submit({ intent: "sweep_abandoned" }, { method: "POST" })
              }
            >
              Sweep abandoned quizzes
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>

      <s-modal id="create-modal" heading="Create quiz or survey">
        <s-stack gap="base">
          <s-text-field
            label="Name"
            placeholder="e.g. Pet Suite Quiz"
            value={name}
            onInput={(e: Event) =>
              setName((e.currentTarget as unknown as { value: string }).value)
            }
          />
          <s-choice-list
            label="Type"
            name="type"
            onChange={(e: Event) => {
              const v = (e.currentTarget as unknown as { values?: string[] }).values?.[0];
              if (v === "quiz" || v === "survey") setType(v);
            }}
          >
            <s-choice
              value="quiz"
              selected={type === "quiz" ? true : undefined}
            >
              Quiz · recommends products and captures email/SMS
            </s-choice>
            <s-choice
              value="survey"
              selected={type === "survey" ? true : undefined}
            >
              Survey · collects feedback, e.g. after purchase
            </s-choice>
          </s-choice-list>
        </s-stack>
        <s-button
          slot="secondary-actions"
          commandFor="create-modal"
          command="--hide"
        >
          Cancel
        </s-button>
        <s-button
          slot="primary-action"
          variant="primary"
          commandFor="create-modal"
          command="--hide"
          disabled={!name.trim() ? true : undefined}
          loading={creating ? true : undefined}
          onClick={createNew}
        >
          Create
        </s-button>
      </s-modal>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
