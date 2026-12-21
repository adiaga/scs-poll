/**
 * Canonical quiz/survey definition schema (SCS Quiz Builder).
 *
 * This file is the single source of truth for the JSON stored in
 * `quiz_version.definition_json` and `quiz_version.mapping_json`.
 *
 * Copies consumed by the storefront runtime and the checkout extension
 * (which are bundled separately) must be kept in sync with this file:
 *   - extensions/scs-quiz-block/src/types.ts
 *   - extensions/scs-thankyou-survey/src/types.ts (survey subset)
 */

export interface AnswerRecord {
  questionId: string;
  answer: AnswerValue;
}

export type QuizType = "quiz" | "survey";
export type QuizStatus = "draft" | "live" | "paused" | "archived";
export type QuizPlacement = "page" | "section" | "thank_you" | "order_status";

export const DEFINITION_SCHEMA_VERSION = 1;

/* ------------------------------------------------------------------ */
/* Definition                                                          */
/* ------------------------------------------------------------------ */

export interface QuizDefinition {
  schemaVersion: number;

  steps: Step[];
  /** Branching rules, evaluated in order after a step is answered. First match wins. */
  logic: LogicRule[];

  endScreens: EndScreen[];

  settings: QuizSettings;
  theme: ThemeSettings;
}

export type Step =
  | IntroStep
  | QuestionStep
  | LeadStep;

interface StepBase {
  id: string;
  /** Copy supports answer piping: "{{q:<questionId>}}" is replaced with an earlier answer. */
  title: string;
}

export interface IntroStep extends StepBase {
  type: "intro";
  subtitle?: string;
  media?: Media;
  ctaLabel?: string;
  offerBanner?: string;
  trustBadges?: string[];
}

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

export interface Media {
  type: "image" | "video";
  url: string;
  posterUrl?: string;
  altText?: string;
}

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

export interface YmmConfig {
  /**
   * "static": years/makes/models supplied inline in the definition.
   * "api": fetched from the backend fitment endpoint:
   *   GET /api/public/fitment/years | /makes?year= | /models?year=&make=
   */
  source: "static" | "api";
  data?: {
    years: number[];
    makesByYear?: Record<number, string[]>;
    modelsByYearMake?: Record<string, string[]>;
  };
  /** Pre-fill from a vehicle the shopper already picked (localStorage key). */
  prefillStorageKey?: string;
}

export interface QuestionStep extends StepBase {
  type: "question";
  questionId: string;
  questionType: QuestionType;
  helpText?: string;
  required: boolean;
  options?: QuestionOption[];
  /** Free-text "Other" option, pinned last, not randomized. */
  otherOption?: { label: string; placeholder?: string } | null;
  minSelections?: number;
  maxSelections?: number;
  autoAdvance?: boolean;
  randomizeOptions?: boolean;
  placeholder?: string;
  multiline?: boolean;
  ymm?: YmmConfig;
  media?: Media;
}

export interface LeadStep extends StepBase {
  type: "lead";
  helpText?: string;
  askPhone: boolean;
  skipLabel?: string; // e.g. "Skip, just show my results"
  submitLabel?: string;
}

export interface QuizSettings {
  progressStyle: "bar" | "text" | "none";
  allowBack: boolean;
  /** Resume window in days for localStorage sessions. */
  resumeDays: number;
  /**
   * Klaviyo profile property names per question. Maps questionId -> property
   * (e.g. { buy_reason: "ZigPoll_Buy_Reason" }) so legacy Zigpoll segments
   * keep working; unmapped questions use SCS_Quiz_<quiz>_<field>.
   */
  propertyNames?: Record<string, string>;
  /** Who sees the survey (thank-you extension evaluates these). */
  targeting?: {
    firstOrderOnly?: boolean;
    returningOnly?: boolean;
    minOrderTotal?: number;
    maxOrderTotal?: number | null;
  };
  /** Optional Shopify customer tag applied on attributed orders (e.g. quiz:pet-suite). */
  customerTag?: string;
  capture: {
    /**
     * gate: lead step must be completed before end screen.
     * gate_skip: lead step shown with a skip link.
     * soft: lead step rendered on the end screen.
     * off: no capture.
     */
    mode: "gate" | "gate_skip" | "soft" | "off";
    emailRequired: boolean;
    klaviyo: {
      /** Klaviyo public (site) API key, used from the browser. */
      publicKey?: string;
      /** Klaviyo list id for email subscriptions. */
      emailListId?: string;
      /** Klaviyo list id for SMS subscriptions. */
      smsListId?: string;
    };
    consentText: string;
    smsConsentText: string;
  };
  /** GA4 events pushed to window.dataLayer. */
  ga4: boolean;
  discountCode?: string;
  /** Fallback end screen when no mapping rule matches / surveys with no logic. */
  defaultEndScreenId: string;
  /** A/B variants; sticky per visitor, percent-based. */
  variants: VariantConfig[];
}

export interface VariantConfig {
  id: string;
  label: string;
  splitPct: number; // must sum to <= 100 across variants; remainder gets variant[0]
}

export interface ThemeSettings {
  primaryColor?: string;
  backgroundColor?: string;
  textColor?: string;
  fontFamily?: string;
  /** Admin-only raw CSS override. */
  customCss?: string;
}

/* ------------------------------------------------------------------ */
/* Logic                                                               */
/* ------------------------------------------------------------------ */

export type LogicOperator =
  | "eq"
  | "neq"
  | "in" // answer intersects value[]
  | "nin"
  | "contains" // open-text contains value (case-insensitive)
  | "answered"
  | "unanswered"
  | "gt"
  | "lt";

export interface Condition {
  questionId: string;
  op: LogicOperator;
  value?: string | number | string[];
}

export interface LogicRule {
  /** Rule is evaluated right after this step is answered. */
  stepId: string;
  /** AND-ed conditions. */
  when: Condition[];
  action:
    | { type: "goto"; stepId: string }
    | { type: "end"; endScreenId: string };
}

/* ------------------------------------------------------------------ */
/* End screens                                                         */
/* ------------------------------------------------------------------ */

export type EndScreen =
  | ResultsEndScreen
  | ThankYouEndScreen
  | RewardEndScreen
  | RedirectEndScreen;

interface EndScreenBase {
  id: string;
  title: string;
  subtitle?: string;
}

export interface ResultsEndScreen extends EndScreenBase {
  type: "results";
  /** Overrides mapping discount for this screen. */
  discountCode?: string;
  addToCartLabel?: string;
  alternatesLabel?: string;
}

export interface ThankYouEndScreen extends EndScreenBase {
  type: "thankyou";
}

export interface RewardEndScreen extends EndScreenBase {
  type: "reward";
  /** e.g. discount code display. */
  rewardHtml?: string;
  discountCode?: string;
}

export interface RedirectEndScreen extends EndScreenBase {
  type: "redirect";
  url: string;
}

/* ------------------------------------------------------------------ */
/* Results mapping (mapping_json)                                       */
/* ------------------------------------------------------------------ */

export interface ResultsMapping {
  mode: "rules" | "scoring";
  /** Rules mode: evaluated top to bottom, first match wins. */
  rules: ResultRule[];
  /** Scoring mode: sum option.scores across answers, top N by score. */
  maxResults: number;
  /** Tie-break: "bestseller" | "manual" (rule order / product order). */
  tieBreak: "bestseller" | "manual";
  fallbackCollectionId?: string;
}

export interface ResultRule {
  id: string;
  when: Condition[];
  /** Shopify product gid(s) or numeric id(s), ordered best first. */
  productIds: string[];
  /** Optional collection to pull alternates from. */
  collectionId?: string;
  /** "Why we picked this" lines; supports answer piping. */
  whyPicked: string[];
  discountCode?: string;
}

/* ------------------------------------------------------------------ */
/* Runtime API payloads (storefront runtime <-> backend)               */
/* ------------------------------------------------------------------ */

export interface SessionContext {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  referrer?: string;
  landingUrl?: string;
  klaviyoProfileId?: string;
  shopifyCustomerId?: string;
  /** Surveys on thank-you / order status pages. */
  orderId?: string;
  device?: string;
}

export interface CreateSessionRequest {
  quizSlug: string;
  shop: string;
  anonId: string;
  context?: SessionContext;
  /** Resume: pass the sessionId stored in localStorage to pick up answers. */
  resumeSessionId?: string;
  variantId?: string;
}

export interface AnswerValue {
  /** Selected option ids, or free text, or structured value (ymm: {year,make,model}). */
  value: string | string[] | { year?: number; make?: string; model?: string } | null;
  otherText?: string;
}

export interface RecordAnswerRequest {
  stepId: string;
  questionId: string;
  answer: AnswerValue;
  timeOnStepMs?: number;
  variantId?: string;
}

export type PublicEventType =
  | "quiz_view"
  | "view_step"
  | "answer"
  | "back"
  | "email_captured"
  | "sms_captured"
  | "results_viewed"
  | "add_to_cart"
  | "discount_copied"
  | "completed"
  | "resumed";

export interface PublicEventRequest {
  type: PublicEventType;
  stepId?: string;
  clientTs?: number;
}

export interface LeadSubmissionRequest {
  stepId: string;
  email?: string;
  phone?: string;
  smsOptIn: boolean;
  consentTextVersion: string;
}

export interface QuizResultsResponse {
  endScreen: EndScreen;
  products: ResultsProduct[];
  whyPicked: string[];
  discountCode?: string;
  /** Shareable/recoverable results URL (?qr=<session>). */
  resultsUrl?: string;
}

export interface ResultsProduct {
  id: string; // Shopify gid
  handle: string;
  title: string;
  imageUrl?: string;
  price?: string;
  compareAtPrice?: string;
  rating?: string;
  variantId?: string; // first available variant
  available: boolean;
  url: string;
}

/* ------------------------------------------------------------------ */
/* Survey definition (checkout extension subset)                       */
/* ------------------------------------------------------------------ */

export interface SurveyDefinition {
  schemaVersion: number;
  title?: string;
  description?: string;
  questions: SurveyQuestion[];
  /** Shown after the last answer is submitted. */
  thankYouText?: string;
  /**
   * Branching rules (same shape as QuizDefinition.logic; stepId = question
   * `id`, conditions use `questionId`). First matching rule wins; otherwise
   * the next question in order is shown.
   */
  logic?: LogicRule[];
  /** Optional render gate evaluated by the checkout extension. */
  targeting?: {
    firstOrderOnly?: boolean;
    returningOnly?: boolean;
    minOrderTotal?: number;
    maxOrderTotal?: number | null;
  };
}

/** Ordered question list served to the checkout extension. */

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
