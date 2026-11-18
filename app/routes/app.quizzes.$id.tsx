import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { redirect, useFetcher, useLoaderData, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { validateDefinition } from "../lib/quizEngine";
import { fromJson, toJsonInput } from "../lib/prismaJson";
import type { QuizDefinition, ResultsMapping } from "../types/quiz";

/**
 * /app/quizzes/:id — editor (docs.md §5.1).
 *
 * MVP: full JSON editor for the definition + mapping with validation and a
 * QA-checklist publish gate. The drag/reorder visual builder replaces the
 * definition textarea in the builder-polish phase (docs.md §3 ship order).
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const quiz = await db.quiz.findUnique({
    where: { id: params.id },
    include: {
      versions: { orderBy: { version: "desc" }, take: 1 },
    },
  });
  if (!quiz) throw new Response("Quiz not found", { status: 404 });

  const latest = quiz.versions[0]!;
  return {
    quiz: {
      id: quiz.id,
      name: quiz.name,
      slug: quiz.slug,
      type: quiz.type,
      status: quiz.status,
      placement: quiz.placement,
    },
    version: latest.version,
    publishedAt: latest.publishedAt?.toISOString() ?? null,
    publishedBy: latest.publishedBy,
    definition: JSON.stringify(latest.definition, null, 2),
    mapping: latest.mapping ? JSON.stringify(latest.mapping, null, 2) : "",
    qaChecklist: latest.qaChecklist as Record<string, boolean> | null,
    liveVersion: quiz.versions.find((v) => v.publishedAt)?.version ?? null,
  };
};

export const action = async ({ params, request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent"));

  const quiz = await db.quiz.findUnique({
    where: { id: params.id },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  if (!quiz) throw new Response("Quiz not found", { status: 404 });

  if (intent === "save_draft") {
    let definition: QuizDefinition;
    let mapping: ResultsMapping | null = null;
    try {
      definition = JSON.parse(String(form.get("definition") ?? "")) as QuizDefinition;
      const mappingRaw = String(form.get("mapping") ?? "").trim();
      if (mappingRaw) mapping = JSON.parse(mappingRaw) as ResultsMapping;
    } catch (e) {
      return { error: `Invalid JSON: ${e instanceof Error ? e.message : e}` };
    }
    const errors = validateDefinition(definition);
    if (errors.length > 0) return { error: `Definition invalid: ${errors.join("; ")}` };

    const latest = quiz.versions[0]!;
    await db.quizVersion.update({
      where: { id: latest.id },
      data: { definition: toJsonInput(definition), mapping: mapping ? toJsonInput(mapping) : undefined },
    });
    return { saved: true };
  }

  if (intent === "update_meta") {
    await db.quiz.update({
      where: { id: quiz.id },
      data: {
        name: String(form.get("name") ?? quiz.name),
        placement: String(form.get("placement") ?? quiz.placement),
      },
    });
    return redirect(`/app/quizzes/${quiz.id}`);
  }

  if (intent === "publish") {
    const latest = quiz.versions[0]!;

    // QA checklist gate (docs.md §5.1): all four must be ticked.
    const checklist = {
      copyReviewed: form.get("qa_copy") === "on", // copy checked for brand claims
      linksTested: form.get("qa_links") === "on", // links tested
      klaviyoSet: form.get("qa_klaviyo") === "on", // Klaviyo list set
      mobileChecked: form.get("qa_mobile") === "on", // mobile check done
    };
    if (Object.values(checklist).some((v) => !v)) {
      return { error: "All QA checklist items must be ticked before publishing" };
    }

    let definition: QuizDefinition;
    try {
      definition = fromJson<QuizDefinition>(latest.definition);
    } catch {
      return { error: "Stored definition is invalid" };
    }
    const errors = validateDefinition(definition);
    if (errors.length > 0) {
      return { error: `Cannot publish, definition invalid: ${errors.join("; ")}` };
    }

    // Publish: create an immutable new version (draft edits stay on draft).
    const nextVersion = latest.version + 1;
    await db.quizVersion.create({
      data: {
        quizId: quiz.id,
        version: nextVersion,
        definition: toJsonInput(latest.definition),
        mapping: latest.mapping ? toJsonInput(latest.mapping) : undefined,
        qaChecklist: checklist,
        publishedAt: new Date(),
        publishedBy: session.shop,
      },
    });
    await db.quiz.update({
      where: { id: quiz.id },
      data: { status: "live" },
    });
    return redirect(`/app/quizzes/${quiz.id}`);
  }

  if (intent === "rollback") {
    const targetVersion = parseInt(String(form.get("version") ?? ""), 10);
    const target = await db.quizVersion.findFirst({
      where: { quizId: quiz.id, version: targetVersion },
    });
    if (!target) return { error: "Version not found" };
    const latest = quiz.versions[0]!;
    const nextVersion = latest.version + 1;
    await db.quizVersion.create({
      data: {
        quizId: quiz.id,
        version: nextVersion,
        definition: toJsonInput(target.definition),
        mapping: target.mapping ? toJsonInput(target.mapping) : undefined,
        publishedAt: new Date(),
        publishedBy: session.shop,
      },
    });
    return redirect(`/app/quizzes/${quiz.id}`);
  }

  if (intent === "status") {
    const status = String(form.get("status") ?? "");
    if (!["draft", "live", "paused", "archived"].includes(status)) {
      return { error: "Invalid status" };
    }
    await db.quiz.update({ where: { id: quiz.id }, data: { status } });
    return redirect(`/app/quizzes/${quiz.id}`);
  }

  return { error: "Unknown action" };
};

export default function QuizEditor() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const revalidator = useRevalidator();

  return (
    <s-page heading={data.quiz.name}>
      <s-stack slot="aside" direction="block" gap="base">
        <s-link href="/app">← All quizzes</s-link>
        <s-link href={`/app/quizzes/${data.quiz.id}/analytics`}>Analytics</s-link>
        <s-link href={`/app/quizzes/${data.quiz.id}/export`}>
          CSV export (no PII)
        </s-link>
        <s-link href={`/app/quizzes/${data.quiz.id}/export?pii=1`}>
          CSV export (with PII)
        </s-link>
        <s-box padding="base" borderWidth="base" borderRadius="base">
          <s-stack direction="block" gap="base">
            <s-text>Slug: {data.quiz.slug}</s-text>
            <s-text>Type: {data.quiz.type}</s-text>
            <s-text>Placement: {data.quiz.placement}</s-text>
            <s-text>Live version: {data.liveVersion ? `v${data.liveVersion}` : "never published"}</s-text>
            <s-text>Editing: v{data.version} draft</s-text>
          </s-stack>
        </s-box>
      </s-stack>

      {fetcher.data && "error" in fetcher.data && fetcher.data.error ? (
        <s-banner tone="critical">{fetcher.data.error}</s-banner>
      ) : null}
      {fetcher.data && "saved" in fetcher.data && fetcher.data.saved ? (
        <s-banner tone="success">Draft saved.</s-banner>
      ) : null}

      <s-section heading="Definition (JSON)">
        <s-paragraph>
          Steps, question types, logic, end screens, capture gate, theme. See{" "}
          <s-link href="https://github.com/scs/scs-poll/blob/main/docs/contracts.md" target="_blank">
            contracts.md
          </s-link>{" "}
          for the schema. Every publish creates an immutable version.
        </s-paragraph>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="save_draft" />
          <textarea
            name="definition"
            rows={24}
            style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
            defaultValue={data.definition}
          />
          <s-heading>Results mapping (quiz only)</s-heading>
          <textarea
            name="mapping"
            rows={10}
            style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
            defaultValue={data.mapping}
          />
          <s-stack direction="inline" gap="base" padding="base">
            <s-button type="submit">Save draft</s-button>
          </s-stack>
        </fetcher.Form>
      </s-section>

      <s-section heading="QA checklist &amp; publish">
        <s-paragraph>
          Gaurang/Adi tick these before publishing (docs.md §5.1). Publishing
          freezes a new immutable version; the draft above keeps editing.
        </s-paragraph>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="publish" />
          <s-stack direction="block" gap="base">
            <s-stack direction="block" gap="base">
              <span>
                <s-checkbox name="qa_copy" />{" "}
                <s-text>Copy reviewed for brand claims (no fit claims)</s-text>
              </span>
              <span>
                <s-checkbox name="qa_links" /> <s-text>Links tested</s-text>
              </span>
              <span>
                <s-checkbox name="qa_klaviyo" />{" "}
                <s-text>Klaviyo list set for this quiz</s-text>
              </span>
              <span>
                <s-checkbox name="qa_mobile" />{" "}
                <s-text>Mobile check passed</s-text>
              </span>
            </s-stack>
            <s-button type="submit" variant="primary">
              Publish new version
            </s-button>
          </s-stack>
        </fetcher.Form>
      </s-section>

      <s-section heading="Status">
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="status" />
          <select
            name="status"
            defaultValue={data.quiz.status}
            style={{ padding: "8px", borderRadius: 8 }}
          >
            <option value="draft">draft</option>
            <option value="live">live</option>
            <option value="paused">paused</option>
            <option value="archived">archived</option>
          </select>{" "}
          <s-button type="submit">Set status</s-button>
        </fetcher.Form>
        {data.liveVersion && data.liveVersion !== data.version ? (
          <s-box padding="base">
            <s-stack direction="inline" gap="base">
              <s-text>Roll back to live version:</s-text>
              <fetcher.Form method="post">
                <input type="hidden" name="intent" value="rollback" />
                <input type="hidden" name="version" value={data.liveVersion} />
                <s-button type="submit">Roll back to v{data.liveVersion}</s-button>
              </fetcher.Form>
            </s-stack>
          </s-box>
        ) : null}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
