/**
 * Branching for the post-purchase survey. Same semantics as
 * app/lib/quizEngine.ts (evalCondition / nextAfterStep) — keep in sync.
 */
import type { AnswerValue, Condition, SurveyDefinition } from "./types";

export type AnswersByQuestion = Map<string, AnswerValue>;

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
  if (a.otherText) return a.otherText;
  return "";
}

function evalCondition(answers: AnswersByQuestion, cond: Condition): boolean {
  const a = answers.get(cond.questionId);
  const chosen = optionValues(a);
  const text = answerText(a);
  const list = (): string[] =>
    Array.isArray(cond.value) ? cond.value.map(String) : [String(cond.value)];

  switch (cond.op) {
    case "answered":
      return a != null && (chosen.length > 0 || text.length > 0);
    case "unanswered":
      return a == null || (chosen.length === 0 && text.length === 0);
    case "eq":
      return chosen.includes(String(cond.value)) || text === String(cond.value);
    case "neq":
      return !(chosen.includes(String(cond.value)) || text === String(cond.value));
    case "in":
      return list().some((v) => chosen.includes(v));
    case "nin":
      return !list().some((v) => chosen.includes(v));
    case "contains":
      return typeof cond.value === "string" && text.toLowerCase().includes(cond.value.toLowerCase());
    case "gt": {
      const n = parseFloat(text);
      return !Number.isNaN(n) && typeof cond.value === "number" && n > cond.value;
    }
    case "lt": {
      const n = parseFloat(text);
      return !Number.isNaN(n) && typeof cond.value === "number" && n < cond.value;
    }
    default:
      return false;
  }
}

/**
 * Index of the next question to show after `currentIndex` was answered, or
 * null when the survey is finished. A rule pointing at an unknown question is
 * ignored (falls through to the next question in order).
 */
export function nextQuestionIndex(
  survey: SurveyDefinition,
  currentIndex: number,
  answers: AnswersByQuestion,
): number | null {
  const current = survey.questions[currentIndex];
  if (!current) return null;
  for (const rule of survey.logic ?? []) {
    if (rule.stepId !== current.id) continue;
    if (!rule.when.every((c) => evalCondition(answers, c))) continue;
    if (rule.action.type === "end") return null;
    const target = rule.action.stepId;
    const idx = survey.questions.findIndex((q) => q.id === target);
    // Only move forward: protects against a rule loop re-showing questions.
    if (idx > currentIndex) return idx;
  }
  const next = currentIndex + 1;
  return next < survey.questions.length ? next : null;
}
