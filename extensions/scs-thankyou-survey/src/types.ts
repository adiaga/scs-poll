/**
 * Copied from app/types/quiz.ts — keep in sync.
 *
 * Survey subset consumed by the checkout extension (bundled separately from
 * the web app). Only the types the extension needs are included here.
 */

export type QuizType = "quiz" | "survey";

export type QuestionType =
  | "single" // buttons, auto-advance optional
  | "multi" // checkbox, min/max selections
  | "image" // image cards (single choice)
  | "dropdown"
  | "yesno"
  | "text" // short or long text
  | "email"
  | "phone" // E.164 check
  | "nps" // 0-10
  | "csat" // 1-5
  | "stars" // 1-5 stars
  | "ymm"; // Year > Make > Model picker (SCS fitment)

export interface QuestionOption {
  id: string;
  label: string;
  imageUrl?: string;
  imageAltText?: string;
  /** Auto-advance to the next step when this option is picked (single choice). */
  autoAdvance?: boolean;
  /** Scoring mode: points awarded to product IDs when this option is chosen. */
  scores?: Record<string, number>;
}

export interface AnswerValue {
  /** Selected option ids, or free text, or structured value (ymm: {year,make,model}). */
  value: string | string[] | { year?: number; make?: string; model?: string } | null;
  otherText?: string;
}

export interface SurveyDefinition {
  schemaVersion: number;
  title?: string;
  description?: string;
  questions: SurveyQuestion[];
  /** Shown after the last answer is submitted. */
  thankYouText?: string;
  /** Branching rules; first match after a question is answered wins. */
  logic?: SurveyLogicRule[];
  /** Optional render gate evaluated by the checkout extension (docs.md §6). */
  targeting?: {
    firstOrderOnly?: boolean;
    returningOnly?: boolean;
    minOrderTotal?: number;
    maxOrderTotal?: number | null;
  };
}

export interface SurveyQuestion {
  id: string;
  questionId: string;
  title: string;
  questionType: Exclude<QuestionType, "ymm"> | "radio";
  required: boolean;
  options?: QuestionOption[];
  otherOption?: { label: string; placeholder?: string } | null;
  randomizeOptions?: boolean;
  placeholder?: string;
  multiline?: boolean;
  helpText?: string;
}

/** Submitted by the checkout UI extension, one call per answer (partial capture). */
export interface SurveyAnswerSubmission {
  shop: string;
  quizSlug: string;
  orderId: string;
  /** HMAC from POST /api/public/survey/token (docs.md §5.11). */
  token: string;
  questionId: string;
  stepId: string;
  answer: AnswerValue;
  orderTotal?: string;
}

export type LogicOperator =
  | "eq"
  | "neq"
  | "in"
  | "nin"
  | "contains"
  | "answered"
  | "unanswered"
  | "gt"
  | "lt";

export interface Condition {
  questionId: string;
  op: LogicOperator;
  value?: string | number | string[];
}

export interface SurveyLogicRule {
  /** Question `id` (step id) after which the rule is evaluated. */
  stepId: string;
  when: Condition[];
  action: { type: "goto"; stepId: string } | { type: "end"; endScreenId: string };
}
