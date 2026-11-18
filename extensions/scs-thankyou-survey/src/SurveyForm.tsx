/**
 * Shared post-purchase survey UI + logic, used by both extension targets
 * (Thank you page and Order status page).
 *
 * Data flow (docs/contracts.md, "Survey responses from the checkout
 * extension"):
 *
 *   1. Fetch the live survey definition:
 *        GET <appUrl>/api/public/surveys/<slug>?shop=<myshopifyDomain>
 *   2. Render one question at a time ("Question 1 of 2" progress).
 *   3. Submit each answer immediately as it is given (partial capture):
 *        POST <appUrl>/api/public/survey/answers
 *      with the SurveyAnswerSubmission payload (shop, quizSlug, orderId,
 *      questionId, stepId, answer, orderTotal).
 *   4. After the last answer, show definition.thankYouText.
 *
 * The component renders NOTHING while loading and on any failure (backend
 * unreachable, survey not live, missing configuration) — the survey must
 * never block or break the page it is embedded in.
 *
 * Beyond the answer submissions the extension fires no events; the backend
 * owns session creation and all Klaviyo side effects.
 */

import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { VNode } from "preact";
import type { SettingsRecord, SurveyContext } from "./api";
import { getChoices, hashString, OTHER_ID } from "./choices";
import { fetchSurveyDefinition, submitSurveyAnswer } from "./surveyClient";
import type { AnswerValue, SurveyAnswerSubmission, SurveyDefinition, SurveyQuestion } from "./types";

/** The s-choice-list element exposes a `values` array (Polaris docs). */
interface ChoiceListElement extends HTMLElement {
  values: string[];
}

/** Fallback survey slug (the HDYHAU post-purchase survey). */
const DEFAULT_SLUG = "hdyhau";
const DEFAULT_THANK_YOU_TEXT = "Thank you for your feedback!";
const STORAGE_KEY_PREFIX = "scs-survey-done:";

/**
 * Build-time app base URL. The Shopify CLI may bake
 * `process.env.APP_PUBLIC_BASE_URL` via esbuild `define`; `process` does not
 * exist in the sandbox at runtime, hence the typeof guard.
 */
const BUILD_APP_URL: string =
  typeof process !== "undefined" && typeof process.env !== "undefined"
    ? String(process.env.APP_PUBLIC_BASE_URL ?? "")
    : "";

type Phase = "waiting" | "active" | "done";

/** Transient per-question answer state. */
interface QuestionDraft {
  selectedValues: string[];
  textValue: string;
  otherText: string;
}

function emptyDraft(): QuestionDraft {
  return { selectedValues: [], textValue: "", otherText: "" };
}

type QuestionKind = "choice-single" | "choice-multi" | "text";

/**
 * Maps the canonical question types onto the three control styles the
 * checkout web components support. Unknown/future question types degrade to
 * a plain text answer so a definition can never crash the page.
 */
function classifyQuestion(question: SurveyQuestion): QuestionKind {
  switch (question.questionType) {
    case "multi":
      return "choice-multi";
    case "text":
    case "email":
    case "phone":
      return "text";
    case "single":
    case "radio":
    case "dropdown":
    case "image":
    case "yesno":
    case "nps":
    case "csat":
    case "stars":
      return "choice-single";
    default:
      return "text";
  }
}

function getSettingString(settings: SettingsRecord, key: string): string | undefined {
  const value = settings[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** App URL precedence: `app_url` setting → build-time APP_PUBLIC_BASE_URL. */
function resolveAppUrl(settings: SettingsRecord): string | undefined {
  const fromSettings = getSettingString(settings, "app_url");
  const base = fromSettings ?? BUILD_APP_URL;
  return base ? base.replace(/\/+$/, "") : undefined;
}

function storageKey(slug: string, orderId: string): string {
  return `${STORAGE_KEY_PREFIX}${slug}:${orderId}`;
}

export function SurveyForm({ context }: { readonly context: SurveyContext }) {
  const slug = useMemo(
    () => getSettingString(context.settings, "survey_slug") ?? DEFAULT_SLUG,
    [context.settings],
  );
  const appUrl = useMemo(() => resolveAppUrl(context.settings), [context.settings]);

  const [phase, setPhase] = useState<Phase>("waiting");
  const [survey, setSurvey] = useState<SurveyDefinition | null>(null);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<QuestionDraft>(emptyDraft);

  const { orderId, shopDomain, storage } = context;

  /**
   * Definition fetch + one-per-order dedupe check. Stays in "waiting"
   * (renders nothing) unless a live definition is fetched and this order has
   * not already completed the survey. Deps are stable primitives plus the
   * runtime-owned storage object, so the effect never loops on re-renders.
   */
  useEffect(() => {
    if (!appUrl || !orderId) return;

    let cancelled = false;

    const load = async (): Promise<void> => {
      const alreadyDone = await storage.read<boolean>(storageKey(slug, orderId));
      if (cancelled || alreadyDone === true) return;

      try {
        const definition = await fetchSurveyDefinition(appUrl, slug, shopDomain);
        if (cancelled) return;
        setSurvey(definition);
        setPhase("active");
      } catch {
        // Unreachable backend, non-live survey or invalid payload: hide.
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [appUrl, slug, orderId, shopDomain, storage]);

  // Reset the transient answer state whenever the question changes.
  useEffect(() => {
    setDraft(emptyDraft());
  }, [index]);

  /** Partial capture: fire-and-forget, never blocks the buyer's progress. */
  const recordAnswer = useCallback(
    (question: SurveyQuestion, answer: AnswerValue) => {
      if (!appUrl || !context.orderId) return;
      const submission: SurveyAnswerSubmission = {
        shop: context.shopDomain,
        quizSlug: slug,
        orderId: context.orderId,
        questionId: question.questionId,
        stepId: question.id,
        answer,
        orderTotal: context.orderTotal,
      };
      submitSurveyAnswer(appUrl, submission).catch(() => {
        // Intentionally silent: no payload or personal data in logs.
      });
    },
    [appUrl, slug, context.orderId, context.orderTotal, context.shopDomain],
  );

  const finish = useCallback(() => {
    setPhase("done");
    if (context.orderId) {
      // Best-effort local dedupe flag. Storage is session-scoped and not
      // guaranteed to persist; the backend's one-survey-per-order check
      // (POST answering 409 once complete) is the authoritative guard.
      void context.storage.write(storageKey(slug, context.orderId), true);
    }
  }, [context.orderId, context.storage, slug]);

  const advance = useCallback(() => {
    const questions = survey?.questions ?? [];
    if (index + 1 < questions.length) {
      setIndex(index + 1);
    } else {
      finish();
    }
  }, [index, survey, finish]);

  const questions = survey?.questions ?? [];
  const question: SurveyQuestion | undefined = questions[index];
  const kind = question ? classifyQuestion(question) : "text";
  const choices = useMemo(
    () =>
      question
        ? getChoices(question, hashString(`${context.orderId ?? ""}:${question.id}`))
        : [],
    [question, context.orderId],
  );

  if (phase === "done") {
    return (
      <s-box border="base" padding="base" borderRadius="base">
        <s-stack gap="base">
          <s-heading>{survey?.thankYouText || DEFAULT_THANK_YOU_TEXT}</s-heading>
        </s-stack>
      </s-box>
    );
  }

  if (phase !== "active" || !survey || !question) {
    // Loading, misconfigured, survey not live, or fetch failed: render null.
    return null;
  }

  const isLast = index + 1 >= questions.length;
  const otherSelected = draft.selectedValues.includes(OTHER_ID);

  const submitChoiceAnswer = (optionId: string): void => {
    recordAnswer(question, { value: optionId });
    advance();
  };

  const submitOtherAnswer = (): void => {
    const otherText = draft.otherText.trim();
    recordAnswer(question, { value: OTHER_ID, otherText: otherText || undefined });
    advance();
  };

  const submitMultiAnswer = (): void => {
    const selected = draft.selectedValues;
    const otherText = draft.otherText.trim();
    recordAnswer(question, {
      value: selected,
      otherText: selected.includes(OTHER_ID) ? otherText || undefined : undefined,
    });
    advance();
  };

  const submitTextAnswer = (): void => {
    recordAnswer(question, { value: draft.textValue.trim() });
    advance();
  };

  const handleContinue = (): void => {
    if (kind === "text") submitTextAnswer();
    else if (kind === "choice-multi") submitMultiAnswer();
    else submitOtherAnswer();
  };

  const needsSubmitButton =
    kind === "text" || kind === "choice-multi" || (kind === "choice-single" && otherSelected);
  const canSubmit =
    kind === "text"
      ? !question.required || draft.textValue.trim() !== ""
      : kind === "choice-multi"
        ? !question.required || draft.selectedValues.length > 0
        : true; // single choice + "Other": free text is optional

  let input: VNode;
  if (kind === "text") {
    const fieldLabel = question.title;
    input = question.multiline ? (
      <s-text-area
        name={`scs-${question.id}`}
        label={fieldLabel}
        labelAccessibilityVisibility="exclusive"
        value={draft.textValue}
        rows={3}
        onInput={(event) => {
          setDraft((current) => ({ ...current, textValue: (event.currentTarget as HTMLInputElement | HTMLTextAreaElement)?.value ?? "" }));
        }}
      />
    ) : (
      <s-text-field
        name={`scs-${question.id}`}
        label={fieldLabel}
        labelAccessibilityVisibility="exclusive"
        value={draft.textValue}
        onInput={(event) => {
          setDraft((current) => ({ ...current, textValue: (event.currentTarget as HTMLInputElement | HTMLTextAreaElement)?.value ?? "" }));
        }}
      />
    );
  } else if (kind === "choice-multi") {
    input = (
      <s-choice-list
        name={`scs-${question.id}`}
        label={question.title}
        labelAccessibilityVisibility="exclusive"
        multiple
        values={draft.selectedValues}
        onChange={(event) => {
          const target = event.currentTarget as ChoiceListElement | null;
          setDraft((current) => ({
            ...current,
            selectedValues: [...(target?.values ?? [])],
          }));
        }}
      >
        {choices.map((choice) => (
          <s-choice key={choice.id} value={choice.id}>
            {choice.label}
          </s-choice>
        ))}
      </s-choice-list>
    );
  } else {
    input = (
      <s-choice-list
        name={`scs-${question.id}`}
        label={question.title}
        labelAccessibilityVisibility="exclusive"
        variant={question.questionType === "nps" ? "inline" : undefined}
        onChange={(event) => {
          const target = event.currentTarget as ChoiceListElement | null;
          const picked = target?.values?.[0];
          if (!picked) return;
          if (picked === OTHER_ID) {
            // Reveal the free-text field; submit happens via Continue.
            setDraft((current) => ({ ...current, selectedValues: [OTHER_ID] }));
            return;
          }
          submitChoiceAnswer(picked);
        }}
      >
        {choices.map((choice) => (
          <s-choice key={choice.id} value={choice.id}>
            {choice.label}
          </s-choice>
        ))}
      </s-choice-list>
    );
  }

  return (
    <s-box border="base" padding="base" borderRadius="base">
      <s-stack gap="base">
        {/*
          Progress + live region: an `info`-toned banner is an informative
          live region per the Polaris web component docs, so screen readers
          announce each new question.
        */}
        <s-banner tone="info">
          <s-text>
            Question {index + 1} of {questions.length}
          </s-text>
        </s-banner>

        {index === 0 && survey.title ? <s-heading>{survey.title}</s-heading> : null}
        {index === 0 && survey.description ? (
          <s-text color="subdued">{survey.description}</s-text>
        ) : null}

        <s-heading>{question.title}</s-heading>
        {question.helpText ? (
          <s-text color="subdued" type="small">
            {question.helpText}
          </s-text>
        ) : null}

        {input}

        {/*
          The free-text "Other" field, revealed when the pinned "Other" choice
          is selected (single and multi choice questions alike). The field
          label is visually hidden because the choice is already announced.
        */}
        {otherSelected ? (
          <s-stack gap="small-200">
            <s-text-field
              name={`scs-${question.id}-other`}
              label={question.otherOption?.label ?? "Other"}
              labelAccessibilityVisibility="exclusive"
              value={draft.otherText}
              onInput={(event) => {
                setDraft((current) => ({
                  ...current,
                  otherText: (event.currentTarget as HTMLInputElement | HTMLTextAreaElement)?.value ?? "",
                }));
              }}
            />
            {question.otherOption?.placeholder ? (
              <s-text color="subdued" type="small">
                {question.otherOption.placeholder}
              </s-text>
            ) : null}
          </s-stack>
        ) : null}

        {needsSubmitButton ? (
          <s-button onClick={handleContinue} disabled={!canSubmit}>
            {isLast ? "Submit" : "Continue"}
          </s-button>
        ) : null}
      </s-stack>
    </s-box>
  );
}
