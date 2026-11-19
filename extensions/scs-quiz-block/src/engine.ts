/**
 * QuizEngine — drives one [data-scs-quiz] container end to end.
 *
 * Flow: fetch definition → session bootstrap (resume within
 * settings.resumeDays) → step loop (one step per screen, logic branching,
 * answer piping, active-branch progress, browser history) → capture gate →
 * end screen (server-evaluated mapping).
 *
 * Failure rule: any error leaves the container untouched — the runtime
 * must never break the page it is embedded in.
 */

import { completeSession, createSession, fetchQuiz, postAnswer, resolveAppUrl, sessionEndpoint, setPreviewMode } from "./api";
import { Tracker } from "./analytics";
import { renderLeadForm } from "./lead";
import { AUTO_ADVANCE_TYPES, displayAnswer, renderQuestion } from "./questions";
import { renderEndScreen } from "./results";
import {
  clearStoredSession,
  getAnonId,
  getStickyVariant,
  getStoredSession,
  pushOutbox,
  setStickyVariant,
  setStoredSession,
} from "./storage";
import type {
  AnswerValue,
  Condition,
  CreateSessionRequest,
  EndScreen,
  IntroStep,
  LeadStep,
  LogicRule,
  Media,
  PublicQuizResponse,
  QuestionStep,
  QuizDefinition,
  QuizResultsResponse,
  RecordAnswerRequest,
  SessionContext,
  SessionResponse,
  Step,
} from "./types";
import { applyTheme, debugLog, focusHeading, h, injectStyles, prefersReducedMotion } from "./ui";
import css from "./styles.css";

/** One history entry per step: { scsQuizInst, scsDepth }. */
interface QuizHistoryState {
  scsQuizInst?: number;
  scsDepth?: number;
}

interface AnswerView {
  present: boolean;
  text: string;
  list: string[];
  num: number | null;
}

function numOrNull(raw: string): number | null {
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Normalize any AnswerValue for condition evaluation / comparisons. */
function answerView(answer: AnswerValue | undefined): AnswerView {
  if (!answer) return { present: false, text: "", list: [], num: null };
  const other = answer.otherText?.trim();
  const value = answer.value;
  if (value === null || value === undefined) {
    const text = other ?? "";
    return { present: text !== "", text, list: text ? [text] : [], num: null };
  }
  if (typeof value === "string") {
    return { present: true, text: value, list: [value], num: numOrNull(value) };
  }
  if (Array.isArray(value)) {
    const present = value.length > 0 || !!other;
    const text = value.join(", ");
    return { present, text, list: value, num: null };
  }
  // YMM structured value
  const text = [value.year, value.make, value.model]
    .filter((x) => x !== undefined && x !== null && String(x) !== "")
    .map(String)
    .join(" ");
  return {
    present: text !== "" || !!other,
    text,
    list: [text],
    num: typeof value.year === "number" ? value.year : numOrNull(String(value.year ?? "")),
  };
}

function readCookie(name: string): string | undefined {
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

function deviceType(): "mobile" | "desktop" | "tablet" {
  const width = window.innerWidth;
  if (width <= 767) return "mobile";
  if (width <= 1024) return "tablet";
  return "desktop";
}

function buildContext(): SessionContext {
  const params = new URLSearchParams(window.location.search);
  const read = (key: string): string | undefined => {
    const value = params.get(key);
    return value ? value.slice(0, 256) : undefined;
  };
  return {
    utmSource: read("utm_source"),
    utmMedium: read("utm_medium"),
    utmCampaign: read("utm_campaign"),
    utmContent: read("utm_content"),
    utmTerm: read("utm_term"),
    referrer: document.referrer || undefined,
    landingUrl: window.location.href.slice(0, 512),
    klaviyoProfileId: readCookie("_kx"),
    device: deviceType(),
  };
}

function mediaEl(media: Media): HTMLElement {
  if (media.type === "video") {
    // Lazy by design: poster first, nothing fetched until play.
    return h("video", {
      class: "scs-media",
      src: media.url,
      poster: media.posterUrl ?? undefined,
      controls: "",
      playsinline: "",
      preload: "none",
      "aria-label": media.altText || undefined,
    });
  }
  return h("img", {
    class: "scs-media",
    src: media.url,
    alt: media.altText ?? "",
    loading: "lazy",
  });
}

const STEP_TRANSITION_MS = 240;

export class QuizEngine {
  private static instanceCounter = 0;

  private readonly instId = ++QuizEngine.instanceCounter;
  private readonly root: HTMLElement;

  private slug = "";
  private shop = "";
  private appUrl = "";
  private themeMode: "light" | "dark" = "light";
  /** Preview mode (docs.md §5.1): no writes, no analytics, no PII. */
  private preview = false;
  /** Session id from an email resume link (data-resume-session). */
  private resumeSessionId = "";
  private quizId = "";
  private variantId: string | null = null;
  private sessionId = "";
  private definition: QuizDefinition | null = null;
  private tracker: Tracker | null = null;

  /** questionId → latest answer. */
  private readonly answers = new Map<string, AnswerValue>();
  /** Steps shown so far, in order — index is the history depth. */
  private stack: Step[] = [];
  private stepStartTs = 0;
  private started = false;
  private completed = false;

  private stage: HTMLElement | null = null;
  private progressEl: HTMLElement | null = null;
  private liveRegion: HTMLElement | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  public async init(): Promise<void> {
    this.slug = (this.root.dataset.slug ?? "").trim();
    if (!this.slug) {
      debugLog("missing data-slug — nothing rendered");
      return;
    }
    this.appUrl = resolveAppUrl(this.root.dataset.appUrl);
    this.shop = (this.root.dataset.shop ?? "").trim();
    this.themeMode = this.root.dataset.theme === "dark" ? "dark" : "light";
    this.preview =
      this.root.dataset.preview === "true" || window.__SCS_QUIZ_PREVIEW__ === true;
    this.resumeSessionId = (this.root.dataset.resumeSession ?? "").trim();
    setPreviewMode(this.preview);

    let payload: PublicQuizResponse | null;
    if (this.preview) {
      // Admin live preview: the definition is inlined by the preview page,
      // so drafts render without being published (docs.md §5.1).
      const draft = window.__SCS_QUIZ_PREVIEW_DEFINITION__;
      if (!draft || draft.steps.length === 0) {
        debugLog("preview: no draft definition injected — nothing rendered");
        return;
      }
      payload = {
        quiz: { id: "preview", slug: this.slug, type: "quiz", placement: "page" },
        definition: draft,
        variantId: null,
      };
    } else {
      payload = await fetchQuiz(this.appUrl, this.slug, this.shop);
    }
    if (!payload || !payload.definition) {
      // Not live / unreachable → leave the container empty, page stays intact.
      debugLog(`quiz "${this.slug}" unavailable — container left empty`);
      return;
    }
    this.definition = payload.definition;
    this.quizId = payload.quiz.id;
    if (this.definition.steps.length === 0) {
      debugLog(`quiz "${this.slug}" has no steps — container left empty`);
      return;
    }
    injectStyles(css);
    this.buildShell();
    await this.bootstrapSession(payload);
  }

  /* ---------------------------------------------------------------- */
  /* Shell + progress                                                  */
  /* ---------------------------------------------------------------- */

  private buildShell(): void {
    const definition = this.definition as QuizDefinition;
    this.root.classList.add("scs-quiz");
    applyTheme(this.root, this.themeMode, definition.theme);

    this.progressEl = h(
      "div",
      { class: "scs-progress" },
      h("div", { class: "scs-progress__track" }, h("div", { class: "scs-progress__fill" })),
      h("p", { class: "scs-progress__text" })
    );
    this.stage = h("div", { class: "scs-stage" });
    this.liveRegion = h("div", {
      class: "scs-visually-hidden",
      role: "status",
      "aria-live": "polite",
    });
    this.root.replaceChildren(this.progressEl, this.stage, this.liveRegion);

    if (definition.settings.progressStyle === "none") this.progressEl.hidden = true;
    if (definition.settings.allowBack) {
      window.addEventListener("popstate", this.onPopState);
    }
  }

  private updateProgress(info: { index: number; total: number }): void {
    if (!this.progressEl) return;
    const style = (this.definition as QuizDefinition).settings.progressStyle;
    if (style === "none") {
      this.progressEl.hidden = true;
      return;
    }
    const track = this.progressEl.querySelector<HTMLElement>(".scs-progress__track");
    const fill = this.progressEl.querySelector<HTMLElement>(".scs-progress__fill");
    const text = this.progressEl.querySelector<HTMLElement>(".scs-progress__text");
    if (!track || !fill || !text) return;
    this.progressEl.hidden = false;
    if (style === "bar") {
      track.hidden = false;
      text.hidden = true;
      const pct =
        info.total <= 1 ? 50 : Math.round((info.index / (info.total - 1)) * 100);
      fill.style.width = `${pct}%`;
      fill.setAttribute("aria-valuenow", String(pct));
    } else {
      track.hidden = true;
      text.hidden = false;
      text.textContent = `Step ${info.index + 1} of ${info.total}`;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Session bootstrap + resume                                       */
  /* ---------------------------------------------------------------- */

  private async bootstrapSession(payload: PublicQuizResponse): Promise<void> {
    const definition = this.definition as QuizDefinition;

    if (this.preview) {
      // Preview mode: no session, no writes, no storage (docs.md §5.1).
      this.sessionId = "preview";
      this.variantId = payload.variantId ?? null;
      this.tracker = new Tracker(this.appUrl, this.sessionId, this.slug, definition.settings);
      this.startFresh(this.firstStep());
      return;
    }

    const anonId = getAnonId();
    const stored = getStoredSession(this.slug);
    const resumeWindowMs = (definition.settings.resumeDays || 0) * 86400000;
    const canResume =
      !!stored &&
      resumeWindowMs > 0 &&
      Date.now() - stored.savedAt < resumeWindowMs;

    const sticky = getStickyVariant(this.slug);
    const request: CreateSessionRequest = {
      quizSlug: this.slug,
      shop: this.shop,
      anonId,
      context: buildContext(),
      // An email resume link (data-resume-session) wins over localStorage.
      resumeSessionId:
        this.resumeSessionId || (canResume ? stored?.sessionId : undefined),
      variantId: sticky ?? payload.variantId ?? undefined,
    };
    const res: SessionResponse | null = await createSession(this.appUrl, request);
    if (!res) {
      debugLog("session create failed — container left empty");
      this.root.replaceChildren();
      this.root.classList.remove("scs-quiz");
      return;
    }
    this.sessionId = res.sessionId;
    this.variantId = res.variantId;
    setStoredSession(this.slug, {
      sessionId: res.sessionId,
      variantId: res.variantId,
      savedAt: Date.now(),
    });
    if (res.variantId) setStickyVariant(this.slug, res.variantId);
    this.tracker = new Tracker(this.appUrl, this.sessionId, this.slug, definition.settings);

    const resumedAnswers = res.resumed && res.answers && res.answers.length > 0 ? res.answers : null;
    if (!resumedAnswers) {
      this.startFresh(this.firstStep());
      return;
    }
    for (const answer of resumedAnswers) {
      this.answers.set(answer.questionId, { value: answer.value, otherText: answer.otherText });
    }
    const replay = this.replayToResumeTarget();
    if (!replay || !replay.target) {
      this.startFresh(this.firstStep());
      return;
    }
    this.tracker.event("resumed");
    this.stack = replay.stack;
    if (replay.finished) {
      // Previously completed: show the end screen again.
      this.replaceHistoryDepth();
      void this.runComplete(replay.endScreenId);
      return;
    }
    this.renderResumeBanner(replay.target);
  }

  private startFresh(step: Step): void {
    this.stack = [step];
    this.replaceHistoryDepth();
    this.renderCurrent(1, false);
  }

  /**
   * Replay stored answers from the first step through the logic to find
   * where the shopper left off. Steps before the last answered question
   * (e.g. the intro) are walked past; the resume point is the first step
   * after it, with that step pushed onto the back stack.
   */
  private replayToResumeTarget(): {
    stack: Step[];
    target: Step | null;
    finished: boolean;
    endScreenId: string;
  } | null {
    const definition = this.definition as QuizDefinition;
    const stack: Step[] = [];
    let current: Step | null = this.firstStep();
    let passedAnswer = false;
    let guard = 0;
    while (current && guard++ < definition.steps.length * 2 + 4) {
      const answered = current.type === "question" && this.answers.has(current.questionId);
      if (answered) {
        passedAnswer = true;
        stack.push(current);
        const next = this.resolveNext(current);
        if (next.kind === "end") {
          return { stack, target: null, finished: true, endScreenId: next.endScreenId };
        }
        current = next.step;
        continue;
      }
      if (!passedAnswer) {
        // Not yet at the last answered question — keep walking forward.
        const next = this.resolveNext(current);
        if (next.kind === "end") {
          return { stack, target: null, finished: true, endScreenId: next.endScreenId };
        }
        current = next.step;
        continue;
      }
      // First unanswered step after the last answer — resume here.
      stack.push(current);
      return { stack, target: current, finished: false, endScreenId: "" };
    }
    return null;
  }

  /** Subtle "Pick up where you left off?" affordance. */
  private renderResumeBanner(target: Step): void {
    const resumeBtn = h("button", { class: "scs-btn", type: "button", text: "Resume" });
    const restartBtn = h("button", {
      class: "scs-btn scs-btn--ghost",
      type: "button",
      text: "Start over",
    });
    const banner = h(
      "div",
      { class: "scs-resume" },
      h("p", { class: "scs-resume__text", text: "Pick up where you left off?" }),
      h("div", { class: "scs-resume__actions" }, resumeBtn, restartBtn)
    );

    resumeBtn.addEventListener("click", () => {
      banner.remove();
      if (!this.started) {
        this.started = true;
        this.tracker?.ga4Event("quiz_start", target.id);
        this.tracker?.pixelEvent("QuizStart");
      }
      this.replaceHistoryDepth();
      this.renderCurrent(1, false);
    });

    restartBtn.addEventListener("click", () => {
      banner.remove();
      this.answers.clear();
      clearStoredSession(this.slug);
      void this.createFreshSession().then((ok) => {
        const first = this.firstStep();
        this.stack = [first];
        this.replaceHistoryDepth();
        this.renderCurrent(1, false);
        if (!ok) debugLog("restart: could not create a new session, continuing with the old one");
      });
    });

    this.stage?.replaceChildren(banner);
  }

  private async createFreshSession(): Promise<boolean> {
    const definition = this.definition as QuizDefinition;
    const res = await createSession(this.appUrl, {
      quizSlug: this.slug,
      shop: this.shop,
      anonId: getAnonId(),
      context: buildContext(),
      variantId: this.variantId ?? undefined,
    });
    if (!res) return false;
    this.sessionId = res.sessionId;
    this.variantId = res.variantId;
    setStoredSession(this.slug, {
      sessionId: res.sessionId,
      variantId: res.variantId,
      savedAt: Date.now(),
    });
    this.tracker = new Tracker(this.appUrl, this.sessionId, this.slug, definition.settings);
    return true;
  }

  /* ---------------------------------------------------------------- */
  /* Step navigation                                                  */
  /* ---------------------------------------------------------------- */

  private firstStep(): Step {
    const definition = this.definition as QuizDefinition;
    for (const step of definition.steps) {
      if (!this.isSkipped(step)) return step;
    }
    // Empty/unskippable definition: bail out via a completed no-op path is
    // impossible, so fall back to the raw first step (guarded by init()).
    return definition.steps[0];
  }

  /** Lead steps are excluded from the flow in "soft" and "off" modes. */
  private isSkipped(step: Step): boolean {
    const definition = this.definition as QuizDefinition;
    if (step.type !== "lead") return false;
    const mode = definition.settings.capture.mode;
    return mode === "soft" || mode === "off";
  }

  private isSkippedId(stepId: string): boolean {
    const definition = this.definition as QuizDefinition;
    const step = definition.steps.find((s) => s.id === stepId);
    return step ? this.isSkipped(step) : true;
  }

  /**
   * Logic resolution: rules whose stepId matches, in definition order,
   * first match wins (AND-ed conditions evaluated against answers so far).
   * No match → next step in order.
   */
  private resolveNext(step: Step): { kind: "step"; step: Step } | { kind: "end"; endScreenId: string } {
    const definition = this.definition as QuizDefinition;
    const rules: LogicRule[] = definition.logic.filter((rule) => rule.stepId === step.id);
    for (const rule of rules) {
      if (!rule.when.every((condition) => this.evalCondition(condition))) continue;
      if (rule.action.type === "goto") {
        const targetStepId = rule.action.stepId;
        if (!this.isSkippedId(targetStepId)) {
          const target = definition.steps.find((s) => s.id === targetStepId);
          if (target) return { kind: "step", step: target };
        }
        // Missing or skipped target → keep looking at later rules / fall through.
      } else {
        return { kind: "end", endScreenId: rule.action.endScreenId };
      }
    }
    return this.nextInOrder(step);
  }

  private nextInOrder(step: Step): { kind: "step"; step: Step } | { kind: "end"; endScreenId: string } {
    const definition = this.definition as QuizDefinition;
    const index = definition.steps.findIndex((s) => s.id === step.id);
    for (let i = index + 1; i < definition.steps.length; i += 1) {
      const candidate = definition.steps[i];
      if (!this.isSkipped(candidate)) return { kind: "step", step: candidate };
    }
    return { kind: "end", endScreenId: definition.settings.defaultEndScreenId };
  }

  private evalCondition(condition: Condition): boolean {
    const view = answerView(this.answers.get(condition.questionId));
    const value = condition.value;
    switch (condition.op) {
      case "answered":
        return view.present;
      case "unanswered":
        return !view.present;
      case "eq":
        return (
          view.text === String(value ?? "") ||
          view.list.includes(String(value ?? ""))
        );
      case "neq":
        return !(
          view.text === String(value ?? "") ||
          view.list.includes(String(value ?? ""))
        );
      case "in": {
        const values = Array.isArray(value) ? value.map(String) : [String(value ?? "")];
        return view.list.some((item) => values.includes(item));
      }
      case "nin": {
        const values = Array.isArray(value) ? value.map(String) : [String(value ?? "")];
        return !view.list.some((item) => values.includes(item));
      }
      case "contains":
        return view.text.toLowerCase().includes(String(value ?? "").toLowerCase());
      case "gt": {
        const num = numOrNull(String(value ?? ""));
        return view.num !== null && num !== null && view.num > num;
      }
      case "lt": {
        const num = numOrNull(String(value ?? ""));
        return view.num !== null && num !== null && view.num < num;
      }
      default:
        return false;
    }
  }

  /**
   * Progress on the ACTIVE branch: replay the definition from the first
   * step, following recorded answers through the logic and assuming the
   * default order for unanswered steps. Guards against rule cycles.
   */
  private branchInfo(current: Step): { index: number; total: number } {
    const definition = this.definition as QuizDefinition;
    const path: Step[] = [];
    const seen = new Set<string>();
    let step: Step | null = this.firstStep();
    let guard = 0;
    while (step && guard++ < definition.steps.length * 2 + 4) {
      if (seen.has(step.id)) break;
      seen.add(step.id);
      path.push(step);
      const next = this.resolveNext(step);
      if (next.kind === "end") break;
      step = next.step;
    }
    const idx = path.findIndex((s) => s.id === current.id);
    const index = idx === -1 ? 0 : idx;
    return { index, total: Math.max(path.length, index + 1) };
  }

  /* ---------------------------------------------------------------- */
  /* Browser history (one state per step)                             */
  /* ---------------------------------------------------------------- */

  private replaceHistoryDepth(): void {
    try {
      history.replaceState(
        { scsQuizInst: this.instId, scsDepth: this.stack.length - 1 } satisfies QuizHistoryState,
        ""
      );
    } catch {
      /* history unavailable — internal back button still works */
    }
  }

  private pushHistoryDepth(): void {
    try {
      history.pushState(
        { scsQuizInst: this.instId, scsDepth: this.stack.length - 1 } satisfies QuizHistoryState,
        ""
      );
    } catch {
      /* ignore */
    }
  }

  private readonly onPopState = (event: PopStateEvent): void => {
    const state = event.state as QuizHistoryState | null;
    if (!state || state.scsQuizInst !== this.instId || typeof state.scsDepth !== "number") return;
    if (state.scsDepth < 0 || state.scsDepth >= this.stack.length) return;
    this.gotoDepth(state.scsDepth);
  };

  /** Browser back / internal back: pop the step stack, answers preserved. */
  private gotoDepth(depth: number): void {
    if (depth >= this.stack.length - 1) return;
    this.stack.length = depth + 1;
    this.completed = false; // leaving the end screen makes completing possible again
    this.tracker?.event("back", this.stack[depth]?.id);
    this.renderCurrent(-1);
  }

  private back(): void {
    if (this.stack.length <= 1) return;
    if (this.historyWasPushed()) {
      history.back();
      return;
    }
    // History integration disabled (pushState failed or unsupported).
    this.gotoDepth(this.stack.length - 2);
  }

  private historyWasPushed(): boolean {
    try {
      const state = history.state as QuizHistoryState | null;
      return !!state && state.scsQuizInst === this.instId;
    } catch {
      return false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Rendering                                                        */
  /* ---------------------------------------------------------------- */

  private advanceTo(step: Step): void {
    this.stack.push(step);
    this.pushHistoryDepth();
    this.renderCurrent(1);
  }

  private proceedFrom(step: Step): void {
    const next = this.resolveNext(step);
    if (next.kind === "end") {
      void this.runComplete(next.endScreenId);
    } else {
      this.advanceTo(next.step);
    }
  }

  /** Render the top of the step stack with a slide/fade transition. */
  private renderCurrent(direction: 1 | -1, focus = true): void {
    const step = this.stack[this.stack.length - 1];
    if (!step || !this.stage) return;
    this.stepStartTs = Date.now();
    const nextEl = this.renderStepEl(step);
    const oldEl = this.stage.firstElementChild;

    if (!oldEl || prefersReducedMotion()) {
      // Reduced motion (or first paint): instant swap, no transform.
      this.stage.replaceChildren(nextEl);
    } else {
      nextEl.classList.add(direction === 1 ? "scs-step--in-fwd" : "scs-step--in-bwd");
      oldEl.classList.add(direction === 1 ? "scs-step--out-fwd" : "scs-step--out-bwd");
      this.stage.append(nextEl);
      window.setTimeout(() => {
        oldEl.remove();
        nextEl.classList.remove("scs-step--in-fwd", "scs-step--in-bwd");
      }, STEP_TRANSITION_MS);
    }

    const info = this.branchInfo(step);
    this.updateProgress(info);
    if (this.liveRegion) {
      this.liveRegion.textContent = `Step ${info.index + 1} of ${info.total}. ${this.pipe(step.title)}`;
    }
    if (focus) {
      const heading = nextEl.querySelector<HTMLElement>(".scs-step-title");
      if (heading) focusHeading(heading);
    }
    this.tracker?.event("view_step", step.id);
    if (step.type === "question") this.tracker?.ga4Event("quiz_step", step.id);
    if (!this.started && step.type !== "intro") {
      this.started = true;
      this.tracker?.ga4Event("quiz_start", step.id);
    }
  }

  private renderStepEl(step: Step): HTMLElement {
    switch (step.type) {
      case "intro":
        return this.renderIntro(step);
      case "question":
        return this.renderQuestionStep(step);
      case "lead":
        return this.renderLeadStep(step);
      default:
        return h("div", { class: "scs-step" });
    }
  }

  /** "{{q:<questionId>}}" → the answer's display value. */
  private pipe(text: string): string {
    return text.replace(/\{\{\s*q:([^}]+?)\s*\}\}/g, (_match, questionId: string) => {
      const step = (this.definition as QuizDefinition).steps.find(
        (s): s is QuestionStep => s.type === "question" && s.questionId === questionId
      );
      return displayAnswer(step, this.answers.get(questionId));
    });
  }

  private renderIntro(step: IntroStep): HTMLElement {
    const wrap = h("div", { class: "scs-step scs-intro" });
    wrap.append(
      h("h2", { class: "scs-step-title", id: `scs-heading-${step.id}`, text: this.pipe(step.title) })
    );
    if (step.subtitle) wrap.append(h("p", { class: "scs-subtitle", text: this.pipe(step.subtitle) }));
    if (step.media) wrap.append(mediaEl(step.media));
    if (step.offerBanner) {
      wrap.append(h("div", { class: "scs-offer", role: "note", text: step.offerBanner }));
    }
    if (step.trustBadges && step.trustBadges.length > 0) {
      wrap.append(
        h("ul", { class: "scs-trust" }, ...step.trustBadges.map((badge) => h("li", { text: badge })))
      );
    }
    const cta = h("button", {
      class: "scs-btn scs-btn--cta",
      type: "button",
      text: step.ctaLabel || "Start the quiz",
    });
    cta.addEventListener("click", () => {
      if (!this.started) {
        this.started = true;
        this.tracker?.ga4Event("quiz_start", step.id);
        this.tracker?.pixelEvent("QuizStart");
      }
      this.proceedFrom(step);
    });
    wrap.append(h("div", { class: "scs-actions scs-actions--center" }, cta));
    return wrap;
  }

  private renderQuestionStep(step: QuestionStep): HTMLElement {
    const definition = this.definition as QuizDefinition;
    const headingId = `scs-heading-${step.id}`;
    const wrap = h("div", { class: "scs-step" });
    wrap.append(h("h3", { class: "scs-step-title", id: headingId, text: this.pipe(step.title) }));
    if (step.helpText) wrap.append(h("p", { class: "scs-help", text: this.pipe(step.helpText) }));
    if (step.media) wrap.append(mediaEl(step.media));

    const control = renderQuestion({ step, seed: this.sessionId, appUrl: this.appUrl });
    control.group.setAttribute("aria-labelledby", headingId);
    const restored = this.answers.get(step.questionId);
    if (restored) control.setAnswer(restored);
    wrap.append(control.group);

    const errorEl = h("p", { class: "scs-error", id: `scs-err-${step.id}`, role: "alert", hidden: "" });
    wrap.append(errorEl);

    const autoType = AUTO_ADVANCE_TYPES.has(step.questionType);
    let nextBtn: HTMLButtonElement | null = null;

    const showError = (message: string): void => {
      errorEl.textContent = message;
      errorEl.hidden = false;
      control.focusTarget.setAttribute("aria-describedby", errorEl.id);
      control.focusTarget.focus();
    };
    const clearError = (): void => {
      errorEl.hidden = true;
      control.focusTarget.removeAttribute("aria-describedby");
    };

    const advance = (): void => {
      const error = control.validate();
      if (error) {
        // Auto-advance questions cannot recover on their own once the
        // "Other" text field is involved — reveal the explicit Next button.
        if (autoType && nextBtn) nextBtn.hidden = false;
        showError(error);
        return;
      }
      clearError();
      this.recordAnswer(step, control.getAnswer());
      this.proceedFrom(step);
    };

    // Footer: Back on every step after the first; Next unless auto-advance.
    const footer = h("div", { class: "scs-actions" });
    if (definition.settings.allowBack && this.stack.length > 1) {
      const backBtn = h("button", {
        class: "scs-btn scs-btn--ghost",
        type: "button",
        text: "← Back",
      });
      backBtn.addEventListener("click", () => this.back());
      footer.append(backBtn);
    }
    if (!autoType || step.otherOption) {
      nextBtn = h("button", { class: "scs-btn", type: "button", text: "Next" });
      // Hidden fallback for auto-advance questions with an "Other" option.
      if (autoType) nextBtn.hidden = true;
      nextBtn.addEventListener("click", advance);
      footer.append(nextBtn);
    }
    wrap.append(footer);

    control.changed(() => {
      if (!autoType) {
        clearError();
        return;
      }
      const answer = control.getAnswer();
      const selectedId =
        typeof answer?.value === "string"
          ? answer.value
          : Array.isArray(answer?.value)
            ? answer.value[0] ?? ""
            : "";
      const option = step.options?.find((o) => o.id === selectedId);
      if (step.autoAdvance || option?.autoAdvance) {
        advance();
      } else {
        clearError();
        if (nextBtn) nextBtn.hidden = false;
      }
    });

    return wrap;
  }

  private renderLeadStep(step: LeadStep): HTMLElement {
    const definition = this.definition as QuizDefinition;
    const capture = definition.settings.capture;
    const wrap = h("div", { class: "scs-step" });
    wrap.append(h("h3", { class: "scs-step-title", id: `scs-heading-${step.id}`, text: this.pipe(step.title) }));
    if (step.helpText) wrap.append(h("p", { class: "scs-help", text: this.pipe(step.helpText) }));

    // Session is created before any step renders — tracker is set.
    const tracker = this.tracker as Tracker;

    const proceed = (): void => this.proceedFrom(step);
    wrap.append(
      renderLeadForm({
        appUrl: this.appUrl,
        sessionId: this.sessionId,
        step,
        capture,
        tracker,
        onCaptured: proceed,
      })
    );

    if (capture.mode === "gate_skip" && step.skipLabel) {
      const skip = h("button", { class: "scs-link-btn", type: "button", text: step.skipLabel });
      skip.addEventListener("click", proceed);
      wrap.append(skip);
    }
    return wrap;
  }

  /* ---------------------------------------------------------------- */
  /* Answer capture (partial)                                         */
  /* ---------------------------------------------------------------- */

  private recordAnswer(step: QuestionStep, answer: AnswerValue | null): void {
    if (!answer) {
      this.answers.delete(step.questionId);
      return;
    }
    this.answers.set(step.questionId, answer);
    const request: RecordAnswerRequest = {
      stepId: step.id,
      questionId: step.questionId,
      answer,
      timeOnStepMs: Date.now() - this.stepStartTs,
      variantId: this.variantId ?? undefined,
    };
    // Fire-and-forget; queued in localStorage on failure, retried next load.
    const url = sessionEndpoint(this.appUrl, this.sessionId, "answers");
    void postAnswer(this.appUrl, this.sessionId, request).then((ok) => {
      if (!ok) {
        pushOutbox({ url, body: JSON.stringify(request), savedAt: Date.now() });
      }
    });
  }

  /* ---------------------------------------------------------------- */
  /* Completion + end screen                                           */
  /* ---------------------------------------------------------------- */

  private async runComplete(endScreenId: string): Promise<void> {
    if (this.completed) return;
    this.completed = true;
    this.started = true;

    const res: QuizResultsResponse | null = await completeSession(
      this.appUrl,
      this.sessionId,
      endScreenId
    );
    const fallback =
      res?.endScreen ??
      (this.definition as QuizDefinition).endScreens.find((e) => e.id === endScreenId) ??
      null;
    if (!fallback) {
      debugLog(`end screen "${endScreenId}" missing — container left unchanged`);
      return;
    }
    this.renderEnd(fallback, res);
    this.tracker?.event("results_viewed");
    this.tracker?.event("completed");
    this.tracker?.ga4Event("quiz_complete");
    this.tracker?.pixelEvent("QuizComplete");
  }

  private renderEnd(endScreen: EndScreen, res: QuizResultsResponse | null): void {
    if (!this.stage) return;
    const definition = this.definition as QuizDefinition;
    const tracker = this.tracker as Tracker;
    const nextEl = renderEndScreen({
      endScreen,
      res,
      quizId: this.quizId,
      sessionId: this.sessionId,
      tracker,
      pipe: (text: string) => this.pipe(text),
      softLead:
        definition.settings.capture.mode === "soft" ? () => this.softLeadNode() : null,
    });

    const oldEl = this.stage.firstElementChild;
    if (!oldEl || prefersReducedMotion()) {
      this.stage.replaceChildren(nextEl);
    } else {
      nextEl.classList.add("scs-step--in-fwd");
      oldEl.classList.add("scs-step--out-fwd");
      this.stage.append(nextEl);
      window.setTimeout(() => {
        oldEl.remove();
        nextEl.classList.remove("scs-step--in-fwd");
      }, STEP_TRANSITION_MS);
    }

    // Progress complete: bar → 100%, text → hidden.
    if (this.progressEl) {
      if (definition.settings.progressStyle === "bar") {
        this.progressEl.hidden = false;
        const fill = this.progressEl.querySelector<HTMLElement>(".scs-progress__fill");
        if (fill) fill.style.width = "100%";
      } else if (definition.settings.progressStyle === "text") {
        this.progressEl.hidden = true;
      } else {
        this.progressEl.hidden = true;
      }
    }
    if (this.liveRegion) this.liveRegion.textContent = "Quiz complete.";
    const heading = nextEl.querySelector<HTMLElement>(".scs-step-title");
    if (heading) focusHeading(heading);
  }

  /** capture mode "soft": lead form node for the results screen. */
  private softLeadNode(): Node {
    const definition = this.definition as QuizDefinition;
    const leadStep = definition.steps.find((s): s is LeadStep => s.type === "lead");
    if (!leadStep) return document.createComment("scs: no lead step");
    return renderLeadForm({
      appUrl: this.appUrl,
      sessionId: this.sessionId,
      step: leadStep,
      capture: definition.settings.capture,
      tracker: this.tracker as Tracker,
      inline: true,
    });
  }
}
