import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Form, redirect, useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { klaviyoEventNames, sessionRef, trackEvent } from "../lib/klaviyo";
import { decryptPII } from "../lib/pii";

/**
 * /app — quiz/survey list (docs.md §5.1) with 7-day starts/completions,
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
    await db.quiz.create({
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
    return redirect("/app");
  }

  if (intent === "sweep_abandoned") {
    // Fire Abandoned SCS Quiz for sessions idle > 30 min with a known email,
    // not completed and not already swept (docs.md §5.6).
    const idleBefore = new Date(Date.now() - 30 * 60_000);
    const candidates = await db.quizSession.findMany({
      where: {
        completedAt: null,
        abandonedFiredAt: null,
        emailEnc: { not: null },
        startedAt: { lte: idleBefore },
      },
      include: { answers: true },
      take: 100,
    });
    let fired = 0;
    for (const s of candidates) {
      const email = decryptPII(s.emailEnc);
      if (!email || !process.env.KLAVIYO_PRIVATE_API_KEY) continue;
      const quiz = await db.quiz.findUnique({ where: { id: s.quizId } });
      void trackEvent({
        name: klaviyoEventNames.quizAbandoned,
        email,
        properties: {
          quiz: quiz?.slug,
          session_ref: sessionRef(s.id),
          last_question: s.lastStepId,
          answer_count: s.answers.length,
          resume_url: s.lastStepId ? `/app` : null, // results/resume URL filled by the flow when APP_PUBLIC_BASE_URL is set
        },
      }).catch(() => {});
      await db.quizSession.update({
        where: { id: s.id },
        data: { abandonedFiredAt: new Date() },
      });
      fired++;
    }
    return { swept: fired };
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

export default function Index() {
  const { quizzes } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();

  return (
    <s-page heading="Quizzes &amp; Surveys">
      <s-button
        slot="primary-action"
        onClick={() => {
          const name = prompt("Name for the new quiz or survey?");
          if (!name) return;
          const type = confirm("OK = quiz, Cancel = survey") ? "quiz" : "survey";
          fetcher.submit(
            { intent: "create", name, type },
            { method: "POST" },
          );
        }}
      >
        Create
      </s-button>

      <s-section heading="One engine, two jobs">
        <s-paragraph>
          Quiz funnels (product recommendations + email/SMS capture) and surveys
          (post-purchase, NPS, HDYHAU) built on one engine. Storefront runtime,
          thank-you survey extension and analytics all run off the same data
          store.
        </s-paragraph>
      </s-section>

      {fetcher.data && "error" in fetcher.data && fetcher.data.error ? (
        <s-banner tone="critical">{fetcher.data.error}</s-banner>
      ) : null}

      <s-section heading="All quizzes &amp; surveys">
        <s-box
          padding="base"
          borderWidth="base"
          borderRadius="base"
          background="subdued"
        >
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left" }}>
                <th>Name</th>
                <th>Type</th>
                <th>Status</th>
                <th>Placement</th>
                <th>Starts (7d)</th>
                <th>Completions (7d)</th>
                <th>Version</th>
              </tr>
            </thead>
            <tbody>
              {quizzes.map((q) => (
                <tr key={q.id}>
                  <td>
                    <s-link href={`/app/quizzes/${q.id}`}>{q.name}</s-link>
                  </td>
                  <td>
                    <s-text>{q.type}</s-text>
                  </td>
                  <td>
                    <s-badge
                      tone={
                        q.status === "live"
                          ? "success"
                          : q.status === "paused"
                            ? "warning"
                            : q.status === "draft"
                              ? "neutral"
                              : "critical"
                      }
                    >
                      {q.status}
                      {q.type === "quiz" && !q.published ? " (unpublished)" : ""}
                    </s-badge>
                  </td>
                  <td>
                    <s-text>{q.placement}</s-text>
                  </td>
                  <td>
                    <s-text>{q.starts}</s-text>
                  </td>
                  <td>
                    <s-text>{q.completions}</s-text>
                  </td>
                  <td>
                    <s-text>v{q.latestVersion}</s-text>
                  </td>
                </tr>
              ))}
              {quizzes.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <s-paragraph>
                      No quizzes yet. Use Create to add one, or run{" "}
                      <code>npm run db:seed</code> for the Pet Suite quiz and
                      HDYHAU survey examples.
                    </s-paragraph>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </s-box>
      </s-section>

      <s-section heading="Maintenance">
        <s-stack direction="inline" gap="base">
          <Form method="post">
            <input type="hidden" name="intent" value="sweep_abandoned" />
            <s-button type="submit">Sweep abandoned quizzes</s-button>
          </Form>
          {fetcher.data && "swept" in fetcher.data ? (
            <s-text>Fired {fetcher.data.swept} abandoned events.</s-text>
          ) : null}
        </s-stack>
        <s-paragraph>
          Fires the Abandoned SCS Quiz Klaviyo event for sessions idle over 30
          minutes with a captured email (docs.md §5.6). Run it until a cron is
          wired.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
