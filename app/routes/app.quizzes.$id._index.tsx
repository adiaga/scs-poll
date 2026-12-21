import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useEffect, useMemo, useState } from "react";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { validateDefinition } from "../lib/quizEngine";
import { fromJson, toJsonInput } from "../lib/prismaJson";
import { requireAdmin } from "../lib/roles";
import type { QuizDefinition, ResultsMapping } from "../types/quiz";
import { useCsvDownload } from "../lib/downloadCsv";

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
  // The live version may be older than the latest one (a newer draft exists).
  const live = await db.quizVersion.findFirst({
    where: { quizId: quiz.id, publishedAt: { not: null } },
    orderBy: { version: "desc" },
    select: { version: true },
  });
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
    liveVersion: live?.version ?? null,
    isDraft: latest.publishedAt == null,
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
    if (latest.publishedAt != null) {
      // Published versions are immutable: edits start a new draft version, so
      // the live quiz only changes through the QA-gated publish.
      await db.quizVersion.create({
        data: {
          quizId: quiz.id,
          version: latest.version + 1,
          definition: toJsonInput(definition),
          mapping: mapping
            ? toJsonInput(mapping)
            : latest.mapping
              ? toJsonInput(latest.mapping)
              : undefined,
        },
      });
      return { saved: true };
    }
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
    return { metaSaved: true };
  }

  if (intent === "publish") {
    // Roles (docs.md §5.11): publish is Admin-only.
    await requireAdmin(request);

    const latest = quiz.versions[0]!;
    if (latest.publishedAt != null) {
      return { error: "No draft changes to publish. Edit and save a draft first." };
    }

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

    // Publish: freeze the current draft as an immutable published version.
    await db.quizVersion.update({
      where: { id: latest.id },
      data: {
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
    // Roles (docs.md §5.11): rollback republishes a version, so Admin-only.
    await requireAdmin(request);

    const targetVersion = parseInt(String(form.get("version") ?? ""), 10);
    const target = await db.quizVersion.findFirst({
      where: { quizId: quiz.id, version: targetVersion },
    });
    if (!target || target.publishedAt == null) {
      return { error: "Version not found or never published" };
    }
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
    // Roles (docs.md §5.11): status changes are Admin-only.
    await requireAdmin(request);

    const status = String(form.get("status") ?? "");
    if (!["draft", "live", "paused", "archived"].includes(status)) {
      return { error: "Invalid status" };
    }
    await db.quiz.update({ where: { id: quiz.id }, data: { status } });
    return redirect(`/app/quizzes/${quiz.id}`);
  }

  return { error: "Unknown action" };
};

const STATUS_TONE: Record<string, "success" | "warning" | "neutral" | "info"> = {
  live: "success",
  paused: "warning",
  draft: "info",
  archived: "neutral",
};

const OPTION_TYPES = ["single", "multi", "image", "dropdown"];
const TEXT_TYPES = ["text", "email", "phone"];
const QUESTION_TYPE_LABEL: Record<string, string> = {
  single: "Single choice",
  multi: "Multiple choice",
  image: "Image cards",
  dropdown: "Dropdown",
  yesno: "Yes / No",
  text: "Short text",
  email: "Email",
  phone: "Phone",
  nps: "NPS (0–10)",
  csat: "CSAT (1–5)",
  stars: "Star rating",
  ymm: "Vehicle picker (Y/M/M)",
};
const EDITABLE_TYPES = [
  "single",
  "multi",
  "dropdown",
  "yesno",
  "text",
  "email",
  "phone",
  "nps",
  "csat",
  "stars",
];
const STEP_LABEL: Record<string, string> = {
  intro: "Intro",
  question: "Question",
  lead: "Email capture",
};

const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "option";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStep = Record<string, any>;
type StepDraft = {
  type: string;
  questionType: string;
  title: string;
  subtitle: string;
  helpText: string;
  required: boolean;
  options: { k: number; id?: string; label: string }[];
  placeholder: string;
  ctaLabel: string;
  submitLabel: string;
  skipLabel: string;
  askPhone: boolean;
  otherOn: boolean;
  otherLabel: string;
};

const valueOf = (e: Event): string =>
  (e.currentTarget as unknown as { value?: string }).value ?? "";
const checkedOf = (e: Event): boolean =>
  Boolean((e.currentTarget as unknown as { checked: boolean }).checked);

export default function QuizEditor() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const isQuiz = data.quiz.type === "quiz";

  // One source of truth: the definition JSON text. Every visual control edits
  // it through `mutate`, and the Advanced JSON editor edits it directly.
  const csv = useCsvDownload();
  const [definitionText, setDefinitionText] = useState(data.definition);
  const [mappingText, setMappingText] = useState(data.mapping);
  const [name, setName] = useState(data.quiz.name);
  const [placement, setPlacement] = useState(data.quiz.placement);
  const [status, setStatus] = useState(data.quiz.status);
  const [showJson, setShowJson] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<StepDraft | null>(null);
  const [qa, setQa] = useState({ copy: false, links: false, klaviyo: false, mobile: false });

  const parsed = useMemo(() => {
    try {
      return { def: JSON.parse(definitionText) as QuizDefinition, error: null as string | null };
    } catch (e) {
      return { def: null, error: e instanceof Error ? e.message : "Invalid JSON" };
    }
  }, [definitionText]);

  const def = parsed.def;
  const dirty = definitionText !== data.definition || mappingText !== data.mapping;
  const metaDirty = name !== data.quiz.name || placement !== data.quiz.placement;
  const busy = fetcher.state !== "idle";
  const submittingIntent = fetcher.formData?.get("intent");

  const mutate = (fn: (d: QuizDefinition) => void): void => {
    if (!def) return;
    const next = JSON.parse(JSON.stringify(def)) as QuizDefinition;
    fn(next);
    setDefinitionText(JSON.stringify(next, null, 2));
  };

  useEffect(() => {
    const d = fetcher.data;
    if (!d) return;
    if ("saved" in d && d.saved) shopify.toast.show("Draft saved");
    if ("metaSaved" in d && d.metaSaved) shopify.toast.show("Details saved");
  }, [fetcher.data, shopify]);

  // Reset local form state when the loader data changes (after publish etc.).
  useEffect(() => {
    setDefinitionText(data.definition);
    setMappingText(data.mapping);
    setName(data.quiz.name);
    setPlacement(data.quiz.placement);
    setStatus(data.quiz.status);
    setQa({ copy: false, links: false, klaviyo: false, mobile: false });
  }, [data.definition, data.mapping, data.quiz.name, data.quiz.placement, data.quiz.status, data.version]);

  /* ---------------------------- step operations ---------------------------- */

  const moveStep = (index: number, delta: number): void =>
    mutate((d) => {
      const target = index + delta;
      if (target < 0 || target >= d.steps.length) return;
      const [step] = d.steps.splice(index, 1);
      d.steps.splice(target, 0, step!);
    });

  const duplicateStep = (index: number): void =>
    mutate((d) => {
      const source = d.steps[index];
      if (!source) return;
      const suffix = `_copy${Date.now().toString(36).slice(-4)}`;
      const copy = JSON.parse(JSON.stringify(source)) as AnyStep;
      copy.id = `${copy.id}${suffix}`;
      if (copy.type === "question") copy.questionId = `${copy.questionId}${suffix}`;
      d.steps.splice(index + 1, 0, copy as QuizDefinition["steps"][number]);
    });

  const deleteStep = (index: number): void =>
    mutate((d) => {
      const step = d.steps[index];
      if (!step) return;
      d.steps.splice(index, 1);
      d.logic = d.logic.filter(
        (r) => r.stepId !== step.id && !(r.action.type === "goto" && r.action.stepId === step.id),
      );
    });

  const addQuestion = (): void =>
    mutate((d) => {
      const n = d.steps.filter((s) => s.type === "question").length + 1;
      const id = `q${Date.now().toString(36).slice(-4)}`;
      const step = {
        id,
        type: "question",
        questionId: id,
        questionType: "single",
        title: `New question ${n}`,
        required: false,
        options: [
          { id: "option_a", label: "Option A" },
          { id: "option_b", label: "Option B" },
        ],
      } as unknown as QuizDefinition["steps"][number];
      const leadIdx = d.steps.findIndex((s) => s.type === "lead");
      if (leadIdx === -1) d.steps.push(step);
      else d.steps.splice(leadIdx, 0, step);
    });

  const openEditor = (index: number): void => {
    const step = def?.steps[index] as AnyStep | undefined;
    if (!step) return;
    setEditing(index);
    setDraft({
      type: step.type,
      questionType: step.questionType ?? "",
      title: step.title ?? "",
      subtitle: step.subtitle ?? "",
      helpText: step.helpText ?? "",
      required: Boolean(step.required),
      options: ((step.options ?? []) as { id: string; label: string }[]).map((o, k) => ({
        k,
        id: o.id,
        label: o.label,
      })),
      placeholder: step.placeholder ?? "",
      ctaLabel: step.ctaLabel ?? "",
      submitLabel: step.submitLabel ?? "",
      skipLabel: step.skipLabel ?? "",
      askPhone: Boolean(step.askPhone),
      otherOn: Boolean(step.otherOption),
      otherLabel: step.otherOption?.label ?? "Other",
    });
  };

  const applyDraft = (): void => {
    if (editing == null || !draft) return;
    mutate((d) => {
      const step = d.steps[editing] as unknown as AnyStep | undefined;
      if (!step) return;
      step.title = draft.title;
      if (step.type === "intro") {
        step.subtitle = draft.subtitle || undefined;
        step.ctaLabel = draft.ctaLabel || undefined;
      }
      if (step.type === "lead") {
        step.helpText = draft.helpText || undefined;
        step.submitLabel = draft.submitLabel || undefined;
        step.skipLabel = draft.skipLabel || undefined;
        step.askPhone = draft.askPhone;
      }
      if (step.type === "question") {
        step.helpText = draft.helpText || undefined;
        step.required = draft.required;
        const qt = EDITABLE_TYPES.includes(draft.questionType) ? draft.questionType : step.questionType;
        step.questionType = qt;
        if (OPTION_TYPES.includes(qt)) {
          const old = (step.options ?? []) as AnyStep[];
          const oldById = new Map(old.map((o) => [o.id as string, o]));
          const used = new Set<string>(draft.options.filter((o) => o.id).map((o) => o.id as string));
          step.options = draft.options
            .filter((o) => o.label.trim())
            .map((o, i) => {
              const label = o.label.trim();
              if (o.id) return { ...(oldById.get(o.id) ?? {}), id: o.id, label };
              let id = slugify(label);
              while (used.has(id)) id = `${id}_${i}`;
              used.add(id);
              return { id, label };
            });
          step.otherOption = draft.otherOn ? { label: draft.otherLabel || "Other" } : null;
        } else {
          step.options = undefined;
          step.otherOption = undefined;
        }
        if (TEXT_TYPES.includes(qt)) step.placeholder = draft.placeholder || undefined;
      }
    });
  };

  /* ------------------------------- settings ------------------------------- */

  const settings = def?.settings;
  const setSetting = (fn: (s: QuizDefinition["settings"]) => void): void =>
    mutate((d) => fn(d.settings));

  const save = (): void => {
    void fetcher.submit(
      { intent: "save_draft", definition: definitionText, mapping: mappingText },
      { method: "POST" },
    );
  };
  const saveMeta = (): void => {
    void fetcher.submit({ intent: "update_meta", name, placement }, { method: "POST" });
  };

  const qaAll = qa.copy && qa.links && qa.klaviyo && qa.mobile;
  const publish = (): void => {
    void fetcher.submit(
      { intent: "publish", qa_copy: "on", qa_links: "on", qa_klaviyo: "on", qa_mobile: "on" },
      { method: "POST" },
    );
  };

  const error = fetcher.data && "error" in fetcher.data ? fetcher.data.error : null;
  const qBase = `/app/quizzes/${data.quiz.id}`;

  return (
    <s-page heading={data.quiz.name}>
      <s-link slot="breadcrumb-actions" href="/app/quizzes">
        Quizzes &amp; Surveys
      </s-link>
      <s-button slot="secondary-actions" icon="view" href={`${qBase}/preview`}>
        Preview
      </s-button>
      <s-button
        slot="secondary-actions"
        icon="save"
        disabled={!dirty || !def ? true : undefined}
        loading={busy && submittingIntent === "save_draft" ? true : undefined}
        onClick={save}
      >
        Save draft
      </s-button>
      <s-button
        slot="primary-action"
        variant="primary"
        disabled={dirty || !data.isDraft ? true : undefined}
        commandFor="publish-modal"
        command="--show"
      >
        {data.liveVersion ? "Publish new version" : "Publish"}
      </s-button>

      {error ? (
        <s-banner tone="critical" heading="Something needs attention" dismissible>
          {error}
        </s-banner>
      ) : null}
      {dirty ? (
        <s-banner tone="warning" heading="You have unsaved changes">
          Save the draft to keep your edits. Publishing uses the last saved draft.
        </s-banner>
      ) : data.liveVersion == null ? (
        <s-banner tone="info" heading="This is a draft">
          Nothing is visible to customers until you publish. Review the steps and
          settings below, preview it, then publish.
        </s-banner>
      ) : null}
      {parsed.error ? (
        <s-banner tone="critical" heading="Definition JSON error">
          {parsed.error}
        </s-banner>
      ) : null}

      {/* ------------------------------ aside ------------------------------ */}
      <s-section slot="aside" heading="Status">
        <s-stack gap="base">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            <s-badge tone={STATUS_TONE[data.quiz.status] ?? "neutral"}>
              {data.quiz.status.charAt(0).toUpperCase() + data.quiz.status.slice(1)}
            </s-badge>
            <s-text color="subdued">
              {data.liveVersion ? `Live: v${data.liveVersion}` : "Never published"}
            </s-text>
          </s-stack>
          <s-select
            label="Change status"
            value={status}
            onChange={(e: Event) => setStatus(valueOf(e))}
          >
            <s-option value="draft">Draft</s-option>
            <s-option value="live">Live</s-option>
            <s-option value="paused">Paused</s-option>
            <s-option value="archived">Archived</s-option>
          </s-select>
          <s-button
            disabled={status === data.quiz.status ? true : undefined}
            loading={busy && submittingIntent === "status" ? true : undefined}
            onClick={() => fetcher.submit({ intent: "status", status }, { method: "POST" })}
          >
            Update status
          </s-button>
          {/* Rollback needs a version-history UI; the server-side intent is Admin-only. */}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Details">
        <s-stack gap="small-200">
          <s-stack direction="inline" gap="small-200" justifyContent="space-between">
            <s-text color="subdued">Type</s-text>
            <s-text>{isQuiz ? "Quiz" : "Survey"}</s-text>
          </s-stack>
          <s-stack direction="inline" gap="small-200" justifyContent="space-between">
            <s-text color="subdued">Slug</s-text>
            <s-text>{data.quiz.slug}</s-text>
          </s-stack>
          <s-stack direction="inline" gap="small-200" justifyContent="space-between">
            <s-text color="subdued">Editing</s-text>
            <s-text>
              {data.isDraft ? `v${data.version} draft` : `v${data.version} (live, edits start a new draft)`}
            </s-text>
          </s-stack>
          <s-stack direction="inline" gap="small-200" justifyContent="space-between">
            <s-text color="subdued">Steps</s-text>
            <s-text>{def?.steps.length ?? "—"}</s-text>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Reports">
        <s-stack gap="small-200">
          <s-link href={`${qBase}/analytics`}>Analytics</s-link>
          <s-link onClick={() => void csv.run("plain", `${qBase}/export`, "export.csv")}>{csv.busy === "plain" ? "Exporting…" : "Download CSV (no PII)"}</s-link>
          <s-link onClick={() => void csv.run("pii", `${qBase}/export?pii=1`, "export-pii.csv")}>{csv.busy === "pii" ? "Exporting…" : "Download CSV (with PII)"}</s-link>
        </s-stack>
      </s-section>

      {/* ------------------------------- main ------------------------------ */}
      <s-section heading="Steps">
        {def ? (
          <s-stack gap="base">
            <s-paragraph color="subdued">
              Customers see these in order. Use the arrows to reorder, and Edit to
              change the wording and answer options.
            </s-paragraph>
            <s-table>
              <s-table-header-row>
                <s-table-header>#</s-table-header>
                <s-table-header listSlot="primary">Step</s-table-header>
                <s-table-header>Actions</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {def.steps.map((step, index) => {
                  const s = step as unknown as AnyStep;
                  return (
                    <s-table-row key={step.id}>
                      <s-table-cell>{index + 1}</s-table-cell>
                      <s-table-cell>
                        <s-stack gap="small-300">
                          <s-text type="strong">{s.title || "(untitled)"}</s-text>
                          <s-stack direction="inline" gap="small-200" alignItems="center">
                            <s-badge>
                              {s.type === "question"
                                ? (QUESTION_TYPE_LABEL[s.questionType] ?? s.questionType)
                                : (STEP_LABEL[s.type] ?? s.type)}
                            </s-badge>
                            {s.type === "question" ? (
                              s.required ? (
                                <s-badge tone="success">Required</s-badge>
                              ) : (
                                <s-text color="subdued">Optional</s-text>
                              )
                            ) : null}
                            {s.type === "question" && OPTION_TYPES.includes(s.questionType) ? (
                              <s-text color="subdued">
                                {(s.options ?? []).length} options
                                {s.otherOption ? " + Other" : ""}
                              </s-text>
                            ) : null}
                          </s-stack>
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" gap="none">
                          <s-button
                            variant="tertiary"
                            icon="arrow-up"
                            accessibilityLabel="Move up"
                            disabled={index === 0 ? true : undefined}
                            onClick={() => moveStep(index, -1)}
                          />
                          <s-button
                            variant="tertiary"
                            icon="arrow-down"
                            accessibilityLabel="Move down"
                            disabled={index === def.steps.length - 1 ? true : undefined}
                            onClick={() => moveStep(index, 1)}
                          />
                          <s-button
                            variant="tertiary"
                            icon="edit"
                            accessibilityLabel="Edit step"
                            commandFor="step-modal"
                            command="--show"
                            onClick={() => openEditor(index)}
                          />
                          <s-button
                            variant="tertiary"
                            icon="duplicate"
                            accessibilityLabel="Duplicate step"
                            onClick={() => duplicateStep(index)}
                          />
                          <s-button
                            variant="tertiary"
                            tone="critical"
                            icon="delete"
                            accessibilityLabel="Delete step"
                            disabled={s.type === "lead" ? true : undefined}
                            onClick={() => deleteStep(index)}
                          />
                        </s-stack>
                      </s-table-cell>
                    </s-table-row>
                  );
                })}
              </s-table-body>
            </s-table>
            <s-stack direction="inline">
              <s-button icon="plus" onClick={addQuestion}>
                Add question
              </s-button>
            </s-stack>
          </s-stack>
        ) : (
          <s-paragraph>
            The definition JSON is invalid, so steps can&apos;t be shown. Fix it in
            the Advanced section below.
          </s-paragraph>
        )}
      </s-section>

      {settings ? (
        <s-section heading="Behaviour">
          <s-stack gap="base">
            <s-grid gridTemplateColumns="1fr 1fr" gap="base">
              <s-select
                label="Progress indicator"
                value={settings.progressStyle}
                onChange={(e: Event) =>
                  setSetting((s) => {
                    s.progressStyle = valueOf(e) as typeof s.progressStyle;
                  })
                }
              >
                <s-option value="bar">Progress bar</s-option>
                <s-option value="text">Text (Question 1 of 3)</s-option>
                <s-option value="none">None</s-option>
              </s-select>
              {isQuiz ? (
                <s-text-field
                  label="Discount code"
                  placeholder="e.g. PETQUIZ10"
                  value={settings.discountCode ?? ""}
                  onInput={(e: Event) =>
                    setSetting((s) => {
                      s.discountCode = valueOf(e) || undefined;
                    })
                  }
                />
              ) : (
                <s-text-field
                  label="Minimum order total"
                  placeholder="No minimum"
                  value={String(settings.targeting?.minOrderTotal ?? "")}
                  onInput={(e: Event) =>
                    setSetting((s) => {
                      const n = parseFloat(valueOf(e));
                      s.targeting = {
                        ...(s.targeting ?? {}),
                        minOrderTotal: Number.isFinite(n) ? n : undefined,
                      };
                    })
                  }
                />
              )}
            </s-grid>
            <s-stack gap="small-200">
              <s-checkbox
                label="Let customers go back to the previous question"
                checked={settings.allowBack ? true : undefined}
                onChange={(e: Event) =>
                  setSetting((s) => {
                    s.allowBack = checkedOf(e);
                  })
                }
              />
              <s-checkbox
                label="Send GA4 events (dataLayer)"
                checked={settings.ga4 ? true : undefined}
                onChange={(e: Event) =>
                  setSetting((s) => {
                    s.ga4 = checkedOf(e);
                  })
                }
              />
              {!isQuiz ? (
                <>
                  <s-checkbox
                    label="Only show to first-time customers"
                    checked={settings.targeting?.firstOrderOnly ? true : undefined}
                    onChange={(e: Event) =>
                      setSetting((s) => {
                        s.targeting = { ...(s.targeting ?? {}), firstOrderOnly: checkedOf(e) };
                      })
                    }
                  />
                  <s-checkbox
                    label="Only show to returning customers"
                    checked={settings.targeting?.returningOnly ? true : undefined}
                    onChange={(e: Event) =>
                      setSetting((s) => {
                        s.targeting = { ...(s.targeting ?? {}), returningOnly: checkedOf(e) };
                      })
                    }
                  />
                </>
              ) : null}
            </s-stack>
          </s-stack>
        </s-section>
      ) : null}

      {settings && isQuiz ? (
        <s-section heading="Email &amp; SMS capture">
          <s-stack gap="base">
            <s-select
              label="Capture step"
              value={settings.capture.mode}
              onChange={(e: Event) =>
                setSetting((s) => {
                  s.capture.mode = valueOf(e) as typeof s.capture.mode;
                })
              }
            >
              <s-option value="gate">Required before results</s-option>
              <s-option value="gate_skip">Before results, with a skip link</s-option>
              <s-option value="soft">On the results screen</s-option>
              <s-option value="off">Off</s-option>
            </s-select>
            {settings.capture.mode !== "off" ? (
              <>
                <s-checkbox
                  label="Email is required"
                  checked={settings.capture.emailRequired ? true : undefined}
                  onChange={(e: Event) =>
                    setSetting((s) => {
                      s.capture.emailRequired = checkedOf(e);
                    })
                  }
                />
                <s-text-field
                  label="Klaviyo public API key"
                  value={settings.capture.klaviyo.publicKey ?? ""}
                  onInput={(e: Event) =>
                    setSetting((s) => {
                      s.capture.klaviyo.publicKey = valueOf(e);
                    })
                  }
                />
                <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                  <s-text-field
                    label="Email list ID"
                    value={settings.capture.klaviyo.emailListId ?? ""}
                    onInput={(e: Event) =>
                      setSetting((s) => {
                        s.capture.klaviyo.emailListId = valueOf(e);
                      })
                    }
                  />
                  <s-text-field
                    label="SMS list ID"
                    value={settings.capture.klaviyo.smsListId ?? ""}
                    onInput={(e: Event) =>
                      setSetting((s) => {
                        s.capture.klaviyo.smsListId = valueOf(e);
                      })
                    }
                  />
                </s-grid>
                <s-text-area
                  label="Email consent text"
                  rows={2}
                  value={settings.capture.consentText}
                  onInput={(e: Event) =>
                    setSetting((s) => {
                      s.capture.consentText = valueOf(e);
                    })
                  }
                />
                <s-text-area
                  label="SMS consent text"
                  rows={3}
                  value={settings.capture.smsConsentText}
                  onInput={(e: Event) =>
                    setSetting((s) => {
                      s.capture.smsConsentText = valueOf(e);
                    })
                  }
                />
              </>
            ) : null}
          </s-stack>
        </s-section>
      ) : null}

      <s-section heading="Name &amp; placement">
        <s-stack gap="base">
          <s-text-field
            label="Name"
            details="Only shown in this admin."
            value={name}
            onInput={(e: Event) => setName(valueOf(e))}
          />
          <s-select
            label="Where it appears"
            value={placement}
            onChange={(e: Event) => setPlacement(valueOf(e))}
          >
            <s-option value="page">Storefront page (theme block)</s-option>
            <s-option value="thank_you">Thank-you page (checkout extension)</s-option>
            <s-option value="order_status">Order status page</s-option>
          </s-select>
          <s-stack direction="inline">
            <s-button
              disabled={!metaDirty || !name.trim() ? true : undefined}
              loading={busy && submittingIntent === "update_meta" ? true : undefined}
              onClick={saveMeta}
            >
              Save details
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>

      <s-section heading="Advanced">
        <s-stack gap="base">
          <s-paragraph color="subdued">
            Edit the raw definition
            {isQuiz ? " and results mapping" : ""} JSON. Logic rules, variants,
            theme and Klaviyo property names live here.
          </s-paragraph>
          <s-stack direction="inline">
            <s-button
              icon={showJson ? "chevron-up" : "code"}
              onClick={() => setShowJson((v) => !v)}
            >
              {showJson ? "Hide JSON" : "Edit JSON"}
            </s-button>
          </s-stack>
          {showJson ? (
            <s-stack gap="base">
              <s-text-area
                label="Definition"
                rows={22}
                value={definitionText}
                onInput={(e: Event) => setDefinitionText(valueOf(e))}
              />
              {isQuiz ? (
                <s-text-area
                  label="Results mapping"
                  rows={12}
                  value={mappingText}
                  onInput={(e: Event) => setMappingText(valueOf(e))}
                />
              ) : null}
            </s-stack>
          ) : null}
        </s-stack>
      </s-section>

      {/* ----------------------------- step editor ----------------------------- */}
      <s-modal id="step-modal" heading="Edit step">
        {draft ? (
          <s-stack gap="base" key={editing ?? "none"}>
            <s-text-field
              label={draft.type === "question" ? "Question" : "Title"}
              value={draft.title}
              onInput={(e: Event) => setDraft({ ...draft, title: valueOf(e) })}
            />
            {draft.type === "intro" ? (
              <>
                <s-text-field
                  label="Subtitle"
                  value={draft.subtitle}
                  onInput={(e: Event) => setDraft({ ...draft, subtitle: valueOf(e) })}
                />
                <s-text-field
                  label="Button label"
                  placeholder="Start"
                  value={draft.ctaLabel}
                  onInput={(e: Event) => setDraft({ ...draft, ctaLabel: valueOf(e) })}
                />
              </>
            ) : null}
            {draft.type === "lead" ? (
              <>
                <s-text-field
                  label="Help text"
                  value={draft.helpText}
                  onInput={(e: Event) => setDraft({ ...draft, helpText: valueOf(e) })}
                />
                <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                  <s-text-field
                    label="Submit button"
                    value={draft.submitLabel}
                    onInput={(e: Event) =>
                      setDraft({ ...draft, submitLabel: valueOf(e) })
                    }
                  />
                  <s-text-field
                    label="Skip link"
                    value={draft.skipLabel}
                    onInput={(e: Event) =>
                      setDraft({ ...draft, skipLabel: valueOf(e) })
                    }
                  />
                </s-grid>
                <s-checkbox
                  label="Also ask for a phone number (SMS)"
                  checked={draft.askPhone ? true : undefined}
                  onChange={(e: Event) =>
                    setDraft({ ...draft, askPhone: checkedOf(e) })
                  }
                />
              </>
            ) : null}
            {draft.type === "question" ? (
              <>
                <s-text-field
                  label="Help text"
                  value={draft.helpText}
                  onInput={(e: Event) => setDraft({ ...draft, helpText: valueOf(e) })}
                />
                {EDITABLE_TYPES.includes(draft.questionType) ? (
                  <s-select
                    label="Answer type"
                    value={draft.questionType}
                    onChange={(e: Event) =>
                      setDraft({ ...draft, questionType: valueOf(e) })
                    }
                  >
                    {EDITABLE_TYPES.map((t) => (
                      <s-option key={t} value={t}>
                        {QUESTION_TYPE_LABEL[t]}
                      </s-option>
                    ))}
                  </s-select>
                ) : (
                  <s-banner tone="info">
                    This is a {QUESTION_TYPE_LABEL[draft.questionType] ?? draft.questionType}{" "}
                    question. Its type and images are managed in the Advanced JSON.
                  </s-banner>
                )}
                {OPTION_TYPES.includes(draft.questionType) ? (
                  <>
                    <s-stack gap="small-200">
                      <s-text type="strong">Answer options</s-text>
                      {draft.options.map((o, i) => (
                        <s-grid
                          key={o.k}
                          gridTemplateColumns="1fr auto"
                          gap="small-200"
                          alignItems="center"
                        >
                          <s-text-field
                            label={`Option ${i + 1}`}
                            labelAccessibilityVisibility="exclusive"
                            placeholder={`Option ${i + 1}`}
                            value={o.label}
                            onInput={(e: Event) =>
                              setDraft({
                                ...draft,
                                options: draft.options.map((x) =>
                                  x.k === o.k ? { ...x, label: valueOf(e) } : x,
                                ),
                              })
                            }
                          />
                          <s-stack direction="inline" gap="none">
                            <s-button
                              variant="tertiary"
                              icon="arrow-up"
                              accessibilityLabel="Move option up"
                              disabled={i === 0 ? true : undefined}
                              onClick={() => {
                                const next = [...draft.options];
                                [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                                setDraft({ ...draft, options: next });
                              }}
                            />
                            <s-button
                              variant="tertiary"
                              icon="arrow-down"
                              accessibilityLabel="Move option down"
                              disabled={i === draft.options.length - 1 ? true : undefined}
                              onClick={() => {
                                const next = [...draft.options];
                                [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
                                setDraft({ ...draft, options: next });
                              }}
                            />
                            <s-button
                              variant="tertiary"
                              tone="critical"
                              icon="delete"
                              accessibilityLabel="Remove option"
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  options: draft.options.filter((x) => x.k !== o.k),
                                })
                              }
                            />
                          </s-stack>
                        </s-grid>
                      ))}
                      <s-stack direction="inline">
                        <s-button
                          icon="plus"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              options: [
                                ...draft.options,
                                {
                                  k: Math.max(-1, ...draft.options.map((x) => x.k)) + 1,
                                  label: "",
                                },
                              ],
                            })
                          }
                        >
                          Add option
                        </s-button>
                      </s-stack>
                    </s-stack>
                    <s-checkbox
                      label="Add a free-text “Other” option"
                      checked={draft.otherOn ? true : undefined}
                      onChange={(e: Event) =>
                        setDraft({ ...draft, otherOn: checkedOf(e) })
                      }
                    />
                    {draft.otherOn ? (
                      <s-text-field
                        label="“Other” label"
                        value={draft.otherLabel}
                        onInput={(e: Event) =>
                          setDraft({ ...draft, otherLabel: valueOf(e) })
                        }
                      />
                    ) : null}
                  </>
                ) : null}
                {TEXT_TYPES.includes(draft.questionType) ? (
                  <s-text-field
                    label="Placeholder"
                    value={draft.placeholder}
                    onInput={(e: Event) =>
                      setDraft({ ...draft, placeholder: valueOf(e) })
                    }
                  />
                ) : null}
                <s-checkbox
                  label="Customers must answer this question"
                  checked={draft.required ? true : undefined}
                  onChange={(e: Event) =>
                    setDraft({ ...draft, required: checkedOf(e) })
                  }
                />
              </>
            ) : null}
          </s-stack>
        ) : null}
        <s-button slot="secondary-actions" commandFor="step-modal" command="--hide">
          Cancel
        </s-button>
        <s-button
          slot="primary-action"
          variant="primary"
          commandFor="step-modal"
          command="--hide"
          disabled={!draft?.title.trim() ? true : undefined}
          onClick={applyDraft}
        >
          Apply
        </s-button>
      </s-modal>

      {/* ------------------------------ publish ------------------------------ */}
      <s-modal id="publish-modal" heading={`Publish v${data.version}`}>
        <s-stack gap="base">
          <s-paragraph>
            Publishing freezes the current draft as an immutable version and sets
            the {isQuiz ? "quiz" : "survey"} live. You can keep editing the draft
            afterwards and roll back if needed. Confirm the QA checklist:
          </s-paragraph>
          <s-stack gap="small-200">
            <s-checkbox
              label="Copy reviewed for brand claims (no fit claims)"
              checked={qa.copy ? true : undefined}
              onChange={(e: Event) => setQa({ ...qa, copy: checkedOf(e) })}
            />
            <s-checkbox
              label="Links tested"
              checked={qa.links ? true : undefined}
              onChange={(e: Event) => setQa({ ...qa, links: checkedOf(e) })}
            />
            <s-checkbox
              label="Klaviyo list set for this quiz"
              checked={qa.klaviyo ? true : undefined}
              onChange={(e: Event) => setQa({ ...qa, klaviyo: checkedOf(e) })}
            />
            <s-checkbox
              label="Mobile check passed"
              checked={qa.mobile ? true : undefined}
              onChange={(e: Event) => setQa({ ...qa, mobile: checkedOf(e) })}
            />
          </s-stack>
        </s-stack>
        <s-button slot="secondary-actions" commandFor="publish-modal" command="--hide">
          Cancel
        </s-button>
        <s-button
          slot="primary-action"
          variant="primary"
          commandFor="publish-modal"
          command="--hide"
          disabled={!qaAll ? true : undefined}
          onClick={publish}
        >
          Publish
        </s-button>
      </s-modal>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
