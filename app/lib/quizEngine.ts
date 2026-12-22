import type { AnswerValue, Condition } from "../types/quiz";
import {
  type AnswerRecord,
  type EndScreen,
  type LogicRule,
  type QuizDefinition,
  type ResultRule,
  type ResultsMapping,
} from "../types/quiz";

/**
 * Shared engine used by the public API:
 * - definition validation (draft/publish gate)
 * - branching logic evaluation (same semantics the storefront runtime uses)
 * - results mapping evaluation (rules + scoring modes)
 * - answer piping
 */

type AnswersByQuestion = Map<string, AnswerValue>;

/**
 * Stored Answer rows → engine records. `Answer.value` already holds the whole
 * AnswerValue ({ value, otherText }), so it must not be wrapped again.
 */
export function toAnswerRecords(rows: { questionId: string; value: unknown }[]): AnswerRecord[] {
  return rows.map((r) => ({
    questionId: r.questionId,
    answer: (r.value ?? { value: null }) as AnswerValue,
  }));
}

function toMap(answers: AnswerRecord[]): AnswersByQuestion {
  return new Map(answers.map((a) => [a.questionId, a.answer]));
}

function optionValues(a: AnswerValue | undefined): string[] {
  if (!a) return [];
  if (typeof a.value === "string") return [a.value];
  if (Array.isArray(a.value)) return a.value;
  return [];
}

function answerText(a: AnswerValue | undefined): string {
  if (!a) return "";
  if (typeof a.value === "string") return a.value;
  if (Array.isArray(a.value)) return a.value.join(", ");
  if (a.value && typeof a.value === "object") {
    const { year, make, model } = a.value as { year?: number; make?: string; model?: string };
    return [year, make, model].filter(Boolean).join(" ");
  }
  if (a.otherText) return a.otherText;
  return "";
}

export function evalCondition(answers: AnswersByQuestion, cond: Condition): boolean {
  const a = answers.get(cond.questionId);
  const chosen = optionValues(a);
  const text = answerText(a);

  switch (cond.op) {
    case "answered":
      return a != null && (chosen.length > 0 || text.length > 0);
    case "unanswered":
      return a == null || (chosen.length === 0 && text.length === 0);
    case "eq":
      return chosen.includes(String(cond.value)) || text === String(cond.value);
    case "neq":
      return !(chosen.includes(String(cond.value)) || text === String(cond.value));
    case "in": {
      const values = Array.isArray(cond.value) ? cond.value.map(String) : [String(cond.value)];
      return values.some((v) => chosen.includes(v));
    }
    case "nin": {
      const values = Array.isArray(cond.value) ? cond.value.map(String) : [String(cond.value)];
      return !values.some((v) => chosen.includes(v));
    }
    case "contains":
      return typeof cond.value === "string" && text.toLowerCase().includes(cond.value.toLowerCase());
    case "gt": {
      const num = parseFloat(text);
      return !Number.isNaN(num) && typeof cond.value === "number" && num > cond.value;
    }
    case "lt": {
      const num = parseFloat(text);
      return !Number.isNaN(num) && typeof cond.value === "number" && num < cond.value;
    }
    default:
      return false;
  }
}

function conditionsMet(answers: AnswersByQuestion, when: Condition[]): boolean {
  return when.every((c) => evalCondition(answers, c));
}

/** Where to go after `currentStepId` was answered. */
export function nextAfterStep(
  definition: QuizDefinition,
  currentStepId: string,
  answers: AnswerRecord[],
): { type: "step"; stepId: string } | { type: "end"; endScreenId: string } | null {
  const byQ = toMap(answers);
  const rules: LogicRule[] = definition.logic.filter((r) => r.stepId === currentStepId);
  for (const rule of rules) {
    if (conditionsMet(byQ, rule.when)) {
      if (rule.action.type === "goto") return { type: "step", stepId: rule.action.stepId };
      return { type: "end", endScreenId: rule.action.endScreenId };
    }
  }
  const idx = definition.steps.findIndex((s) => s.id === currentStepId);
  if (idx === -1 || idx === definition.steps.length - 1) return null;
  const next = definition.steps[idx + 1]!;
  return { type: "step", stepId: next.id };
}

/** The end screen a completed flow lands on (explicit routing or default). */
export function resolveEndScreen(
  definition: QuizDefinition,
  endScreenId: string | null,
): EndScreen | null {
  const id = endScreenId ?? definition.settings.defaultEndScreenId;
  return definition.endScreens.find((e) => e.id === id) ?? null;
}

/** Replace {{q:<questionId>}} with the answer's display value. */
export function pipeAnswers(text: string, answers: AnswerRecord[]): string {
  const byQ = toMap(answers);
  return text.replace(/\{\{q:([a-zA-Z0-9_-]+)\}\}/g, (_m, qid: string) => {
    const a = byQ.get(qid);
    if (!a) return "";
    // For option answers, prefer the human label from the definition.
    return answerText(a) || a.otherText || "";
  });
}

/* ------------------------------------------------------------------ */
/* Mapping evaluation                                                  */
/* ------------------------------------------------------------------ */

export interface MappingResult {
  productIds: string[];
  ruleId: string | null;
  whyPicked: string[];
  discountCode: string | null;
  fallback: boolean;
}

function evalRules(
  mapping: ResultsMapping,
  answers: AnswerRecord[],
): ResultRule | null {
  const byQ = toMap(answers);
  for (const rule of mapping.rules) {
    if (conditionsMet(byQ, rule.when)) return rule;
  }
  return null;
}

/** Scoring mode: sum option.scores across all answers. */
function evalScoring(
  definition: QuizDefinition,
  mapping: ResultsMapping,
  answers: AnswerRecord[],
): string[] {
  const byQ = toMap(answers);
  const scores = new Map<string, number>();
  for (const step of definition.steps) {
    if (step.type !== "question" || !step.options) continue;
    const a = byQ.get(step.questionId);
    const chosen = optionValues(a);
    for (const opt of step.options) {
      if (!opt.scores || !chosen.includes(opt.id)) continue;
      for (const [productId, pts] of Object.entries(opt.scores)) {
        scores.set(productId, (scores.get(productId) ?? 0) + pts);
      }
    }
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  return ranked.slice(0, Math.max(1, mapping.maxResults || 3)).map(([id]) => id);
}

export function evalMapping(
  definition: QuizDefinition,
  mapping: ResultsMapping | null,
  answers: AnswerRecord[],
): MappingResult {
  if (!mapping || mapping.mode === "rules") {
    const rule = mapping ? evalRules(mapping, answers) : null;
    if (rule) {
      return {
        productIds: rule.productIds,
        ruleId: rule.id,
        whyPicked: rule.whyPicked,
        discountCode: rule.discountCode ?? definition.settings.discountCode ?? null,
        fallback: false,
      };
    }
    return {
      productIds: [],
      ruleId: null,
      whyPicked: [],
      discountCode: definition.settings.discountCode ?? null,
      fallback: true,
    };
  }
  // scoring
  return {
    productIds: evalScoring(definition, mapping, answers),
    ruleId: "scoring",
    whyPicked: [],
    discountCode: definition.settings.discountCode ?? null,
    fallback: false,
  };
}

/* ------------------------------------------------------------------ */
/* Definition validation (publish gate)                                */
/* ------------------------------------------------------------------ */

export function validateDefinition(def: QuizDefinition): string[] {
  const errors: string[] = [];
  if (def.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!def.steps?.length) errors.push("steps must not be empty");

  const ids = new Set<string>();
  const questionIds = new Set<string>();
  for (const step of def.steps ?? []) {
    if (!step.id) errors.push("every step needs an id");
    if (ids.has(step.id)) errors.push(`duplicate step id: ${step.id}`);
    ids.add(step.id);
    if (step.type === "question") {
      if (!step.questionId) errors.push(`question step ${step.id} needs questionId`);
      if (questionIds.has(step.questionId))
        errors.push(`duplicate questionId: ${step.questionId}`);
      questionIds.add(step.questionId);
      if (["single", "multi", "image", "dropdown", "yesno", "nps", "csat", "stars", "ymm"].includes(step.questionType)) {
        // option-based types
        if (step.questionType !== "ymm" && (!step.options || step.options.length === 0))
          errors.push(`question ${step.questionId} needs options`);
      }
    }
  }
  for (const rule of def.logic ?? []) {
    if (!ids.has(rule.stepId)) errors.push(`logic rule references unknown step: ${rule.stepId}`);
    const action = rule.action;
    if (action.type === "goto" && !ids.has(action.stepId))
      errors.push(`logic goto references unknown step: ${action.stepId}`);
    if (action.type === "end" && !def.endScreens?.some((e) => e.id === action.endScreenId))
      errors.push(`logic end references unknown end screen: ${action.endScreenId}`);
  }
  const endIds = new Set((def.endScreens ?? []).map((e) => e.id));
  if (!endIds.has(def.settings?.defaultEndScreenId ?? ""))
    errors.push("settings.defaultEndScreenId must reference an end screen");
  if ((def.settings?.variants ?? []).length > 2)
    errors.push("MVP supports at most 2 variants");
  const split = (def.settings?.variants ?? []).reduce((s, v) => s + (v.splitPct ?? 0), 0);
  if (split > 100) errors.push("variant split percentages must sum to <= 100");
  return errors;
}
