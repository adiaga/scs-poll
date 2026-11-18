/**
 * Question renderers — one per QuestionType (docs.md §4.2).
 *
 * Each renderer returns a QuestionControl the engine uses to read,
 * validate, restore and observe the answer. All controls:
 *   - use semantic HTML (radio/checkbox inputs, fieldset/legend, <select>)
 *   - keep every tap target >= 44px
 *   - work at 320px width
 *   - provide a full keyboard path via native inputs
 */

import { fitmentMakes, fitmentModels, fitmentYears } from "./api";
import { readJSON, uuid, writeJSON } from "./storage";
import { h } from "./ui";
import type { AnswerValue, QuestionOption, QuestionStep, QuestionType, YmmConfig } from "./types";

export interface QuestionControl {
  /** Interactive group placed under the step heading. */
  group: HTMLElement;
  /** First focusable input — focused when validation fails. */
  focusTarget: HTMLElement;
  getAnswer(): AnswerValue | null;
  /** Error message, or null when the answer is valid. */
  validate(): string | null;
  /** Restore a previously given answer (resume / back navigation). */
  setAnswer(answer: AnswerValue): void;
  /** Fired whenever the selection changes (NOT on text keystrokes). */
  changed(cb: () => void): void;
}

export interface QuestionCtx {
  step: QuestionStep;
  /** Seed for stable per-session option shuffling. */
  seed: string;
  appUrl: string;
}

/** Sentinel value stored when the "Other" option is selected. */
export const OTHER_VALUE = "__other__";

/* ------------------------------------------------------------------ */
/* Answer display values (used for piping and progress copy)          */
/* ------------------------------------------------------------------ */

function labelForOption(step: QuestionStep | undefined, id: string): string {
  const option = step?.options?.find((o) => o.id === id);
  if (option) return option.label;
  if (id === "yes") return "Yes";
  if (id === "no") return "No";
  return id;
}

/** Human-readable answer: option labels, joined list, or YMM string. */
export function displayAnswer(
  step: QuestionStep | undefined,
  answer: AnswerValue | undefined | null
): string {
  if (!answer) return "";
  if (answer.otherText && answer.otherText.trim() !== "") return answer.otherText.trim();
  const v = answer.value;
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return labelForOption(step, v);
  if (Array.isArray(v)) return v.map((id) => labelForOption(step, id)).join(", ");
  // YMM structured value
  const parts = [v.year, v.make, v.model].filter(
    (x) => x !== undefined && x !== null && String(x) !== ""
  );
  return parts.map(String).join(" ");
}

/* ------------------------------------------------------------------ */
/* Stable per-session option shuffling                                */
/* ------------------------------------------------------------------ */

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], seed: string): T[] {
  const rand = mulberry32(hashSeed(seed));
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

interface OrderedOptions {
  options: QuestionOption[];
  otherLabel: string | null;
  otherPlaceholder: string;
}

/**
 * Options in display order: shuffled when randomizeOptions (stable per
 * session), "None" answers pinned last, the free-text "Other" option
 * always rendered after everything else.
 */
function orderedOptions(ctx: QuestionCtx): OrderedOptions {
  const step = ctx.step;
  const all = step.options ?? [];
  const pinLast: QuestionOption[] = [];
  const rest: QuestionOption[] = [];
  for (const option of all) {
    if (option.label.trim().toLowerCase().startsWith("none")) pinLast.push(option);
    else rest.push(option);
  }
  const shuffled = step.randomizeOptions ? shuffle(rest, ctx.seed) : rest;
  return {
    options: [...shuffled, ...pinLast],
    otherLabel: step.otherOption ? step.otherOption.label : null,
    otherPlaceholder: step.otherOption?.placeholder ?? "",
  };
}

/* ------------------------------------------------------------------ */
/* Shared plumbing                                                    */
/* ------------------------------------------------------------------ */

type ChangeCallback = () => void;

function makeNotifier(): { fire: () => void; onChange: (cb: ChangeCallback) => void } {
  const cbs: ChangeCallback[] = [];
  return {
    fire: () => {
      for (const cb of cbs) cb();
    },
    onChange: (cb: ChangeCallback) => {
      cbs.push(cb);
    },
  };
}

function firstId(answer: AnswerValue | null): string | null {
  if (!answer) return null;
  if (typeof answer.value === "string") return answer.value;
  if (Array.isArray(answer.value)) return answer.value[0] ?? null;
  return null;
}

/* ------------------------------------------------------------------ */
/* single / image / yesno — radio groups styled as buttons or cards   */
/* ------------------------------------------------------------------ */

function renderChoice(ctx: QuestionCtx, kind: "list" | "cards"): QuestionControl {
  const step = ctx.step;
  const { options, otherLabel, otherPlaceholder } = orderedOptions(ctx);
  const notifier = makeNotifier();
  const groupName = `scs-q-${step.id}-${uuid().slice(0, 6)}`;

  const fieldset = h(
    "fieldset",
    { class: `scs-choices ${kind === "cards" ? "scs-choices--cards" : "scs-choices--list"}` },
    h("legend", { class: "scs-visually-hidden", text: step.title })
  );

  const inputs = new Map<string, HTMLInputElement>();
  const labels = new Map<string, HTMLLabelElement>();

  for (const option of options) {
    const input = h("input", {
      type: "radio",
      name: groupName,
      value: option.id,
      class: "scs-input-hidden",
    });
    const label = h("label", { class: "scs-opt" });
    if (kind === "cards" && option.imageUrl) {
      label.classList.add("scs-opt--card");
      label.append(
        h("img", {
          class: "scs-opt__img",
          src: option.imageUrl,
          alt: option.imageAltText || option.label,
          loading: "lazy",
          width: "320",
          height: "200",
        })
      );
    }
    label.append(input, h("span", { class: "scs-opt__label", text: option.label }));
    inputs.set(option.id, input);
    labels.set(option.id, label);
    fieldset.append(label);
  }

  // Free-text "Other": radio pinned last + revealed text input below.
  let otherRadio: HTMLInputElement | null = null;
  let otherWrap: HTMLLabelElement | null = null;
  let otherText: HTMLInputElement | null = null;
  if (otherLabel) {
    otherRadio = h("input", {
      type: "radio",
      name: groupName,
      value: OTHER_VALUE,
      class: "scs-input-hidden",
    });
    otherWrap = h(
      "label",
      { class: "scs-opt scs-opt--other" },
      otherRadio,
      h("span", { class: "scs-opt__label", text: otherLabel })
    );
    otherText = h("input", {
      type: "text",
      class: "scs-field scs-other-input",
      placeholder: otherPlaceholder || "Type your answer…",
      hidden: "",
      "aria-label": otherLabel,
    });
    otherRadio.addEventListener("change", () => {
      // Focus the text field only on a real user click, not on restore.
      if (otherRadio && otherRadio.checked && otherText) {
        otherText.hidden = false;
        otherText.focus();
      }
    });
    fieldset.append(otherWrap, otherText);
  }

  function refresh(): void {
    for (const [id, label] of labels) {
      label.classList.toggle("scs-opt--selected", inputs.get(id)?.checked ?? false);
    }
    if (otherWrap && otherRadio && otherText) {
      otherWrap.classList.toggle("scs-opt--selected", otherRadio.checked);
      otherText.hidden = !otherRadio.checked;
    }
  }

  fieldset.addEventListener("change", () => {
    refresh();
    notifier.fire();
  });

  function selected(): HTMLInputElement | null {
    for (const input of inputs.values()) if (input.checked) return input;
    return null;
  }

  return {
    group: fieldset,
    focusTarget: inputs.values().next().value ?? fieldset,
    getAnswer() {
      if (otherRadio?.checked) {
        return { value: OTHER_VALUE, otherText: otherText?.value.trim() || undefined };
      }
      const sel = selected();
      return sel ? { value: sel.value } : null;
    },
    validate() {
      if (otherRadio?.checked) {
        const text = otherText?.value.trim() ?? "";
        if (!text) return "Please tell us a little more.";
        return null;
      }
      if (step.required && !selected()) return "Please choose an option.";
      return null;
    },
    setAnswer(answer: AnswerValue) {
      const id = firstId(answer);
      if (!id) return;
      if (id === OTHER_VALUE) {
        if (otherRadio && otherText) {
          otherRadio.checked = true;
          otherText.hidden = false;
          if (answer.otherText) otherText.value = answer.otherText;
        }
      } else {
        const input = inputs.get(id);
        if (input) input.checked = true;
      }
      refresh();
    },
    changed: (cb: ChangeCallback) => {
      notifier.onChange(cb);
    },
  };
}

function renderYesNo(ctx: QuestionCtx): QuestionControl {
  const step = ctx.step;
  const effective: QuestionStep = {
    ...step,
    otherOption: step.otherOption ?? null,
    options:
      step.options && step.options.length >= 2
        ? step.options.slice(0, 2)
        : [
            { id: "yes", label: "Yes" },
            { id: "no", label: "No" },
          ],
    randomizeOptions: false,
  };
  return renderChoice({ ...ctx, step: effective }, "list");
}

/* ------------------------------------------------------------------ */
/* multi — checkbox group with min/max selections                     */
/* ------------------------------------------------------------------ */

function renderMulti(ctx: QuestionCtx): QuestionControl {
  const step = ctx.step;
  const { options, otherLabel, otherPlaceholder } = orderedOptions(ctx);
  const notifier = makeNotifier();

  const fieldset = h(
    "fieldset",
    { class: "scs-choices scs-choices--list" },
    h("legend", { class: "scs-visually-hidden", text: step.title })
  );

  const boxes = new Map<string, HTMLInputElement>();
  const labels = new Map<string, HTMLLabelElement>();

  for (const option of options) {
    const input = h("input", {
      type: "checkbox",
      name: `scs-q-${step.id}-${uuid().slice(0, 6)}`,
      value: option.id,
      class: "scs-input-hidden",
    });
    const label = h(
      "label",
      { class: "scs-opt" },
      input,
      h("span", { class: "scs-opt__label", text: option.label })
    );
    boxes.set(option.id, input);
    labels.set(option.id, label);
    fieldset.append(label);
  }

  let otherBox: HTMLInputElement | null = null;
  let otherWrap: HTMLLabelElement | null = null;
  let otherText: HTMLInputElement | null = null;
  if (otherLabel) {
    otherBox = h("input", { type: "checkbox", value: OTHER_VALUE, class: "scs-input-hidden" });
    otherWrap = h(
      "label",
      { class: "scs-opt scs-opt--other" },
      otherBox,
      h("span", { class: "scs-opt__label", text: otherLabel })
    );
    otherText = h("input", {
      type: "text",
      class: "scs-field scs-other-input",
      placeholder: otherPlaceholder || "Type your answer…",
      hidden: "",
      "aria-label": otherLabel,
    });
    otherBox.addEventListener("change", () => {
      if (otherBox && otherBox.checked && otherText) {
        otherText.hidden = false;
        otherText.focus();
      }
    });
    fieldset.append(otherWrap, otherText);
  }

  function refresh(): void {
    for (const [id, label] of labels) {
      label.classList.toggle("scs-opt--selected", boxes.get(id)?.checked ?? false);
    }
    if (otherWrap && otherBox && otherText) {
      otherWrap.classList.toggle("scs-opt--selected", otherBox.checked);
      otherText.hidden = !otherBox.checked;
    }
  }

  fieldset.addEventListener("change", () => {
    refresh();
    notifier.fire();
  });

  function checkedIds(): string[] {
    const ids: string[] = [];
    for (const [id, box] of boxes) if (box.checked) ids.push(id);
    if (otherBox?.checked) ids.push(OTHER_VALUE);
    return ids;
  }

  return {
    group: fieldset,
    focusTarget: boxes.values().next().value ?? fieldset,
    getAnswer() {
      const ids = checkedIds();
      if (!ids.length) return null;
      return {
        value: ids,
        otherText: otherBox?.checked ? otherText?.value.trim() || undefined : undefined,
      };
    },
    validate() {
      const n = checkedIds().length;
      if (step.required && n === 0) return "Please pick at least one.";
      if (step.minSelections !== undefined && n > 0 && n < step.minSelections) {
        return `Please pick at least ${step.minSelections}.`;
      }
      if (step.maxSelections !== undefined && n > step.maxSelections) {
        return `Please pick no more than ${step.maxSelections}.`;
      }
      if (otherBox?.checked && !(otherText?.value.trim() ?? "")) {
        return "Please tell us a little more.";
      }
      return null;
    },
    setAnswer(answer: AnswerValue) {
      const value = answer.value;
      if (!Array.isArray(value)) return;
      for (const id of value) {
        if (id === OTHER_VALUE) {
          if (otherBox && otherText) {
            otherBox.checked = true;
            otherText.hidden = false;
            if (answer.otherText) otherText.value = answer.otherText;
          }
        } else {
          const box = boxes.get(id);
          if (box) box.checked = true;
        }
      }
      refresh();
    },
    changed: (cb: ChangeCallback) => {
      notifier.onChange(cb);
    },
  };
}

/* ------------------------------------------------------------------ */
/* dropdown                                                           */
/* ------------------------------------------------------------------ */

function renderDropdown(ctx: QuestionCtx): QuestionControl {
  const step = ctx.step;
  const notifier = makeNotifier();
  const select = h("select", { class: "scs-field" });
  select.append(h("option", { value: "", text: step.placeholder || "Please select" }));
  for (const option of step.options ?? []) {
    select.append(h("option", { value: option.id, text: option.label }));
  }
  select.addEventListener("change", () => notifier.fire());

  return {
    group: select,
    focusTarget: select,
    getAnswer() {
      return select.value ? { value: select.value } : null;
    },
    validate() {
      if (step.required && !select.value) return "Please choose an option.";
      return null;
    },
    setAnswer(answer: AnswerValue) {
      const id = firstId(answer);
      if (id !== null) select.value = id;
    },
    changed: (cb: ChangeCallback) => {
      notifier.onChange(cb);
    },
  };
}

/* ------------------------------------------------------------------ */
/* text / email / phone                                               */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[1-9][0-9]{6,14}$/;

function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-().]/g, "");
}

function renderTextual(ctx: QuestionCtx, kind: "text" | "email" | "phone"): QuestionControl {
  const step = ctx.step;
  let input: HTMLInputElement | HTMLTextAreaElement;
  if (kind === "text" && step.multiline) {
    input = h("textarea", {
      class: "scs-field",
      rows: "3",
      placeholder: step.placeholder || "",
    });
  } else {
    input = h("input", {
      class: "scs-field",
      type: kind === "email" ? "email" : kind === "phone" ? "tel" : "text",
      placeholder: step.placeholder || "",
      autocomplete:
        kind === "email" ? "email" : kind === "phone" ? "tel" : undefined,
      inputmode: kind === "email" ? "email" : kind === "phone" ? "tel" : "text",
    });
  }

  function value(): string {
    return input.value.trim();
  }

  function validate(): string | null {
    const v = value();
    if (kind === "email") {
      if (step.required && !v) return "Please enter your email address.";
      if (v && !EMAIL_RE.test(v)) return "That email address doesn't look right.";
      return null;
    }
    if (kind === "phone") {
      if (step.required && !v) return "Please enter your phone number.";
      if (v && !PHONE_RE.test(normalizePhone(v))) {
        return "Please enter a valid phone number, e.g. +1 555 123 4567.";
      }
      return null;
    }
    if (step.required && !v) return "Please answer this question.";
    return null;
  }

  return {
    group: input,
    focusTarget: input,
    getAnswer() {
      const v = value();
      return v ? { value: v } : null;
    },
    validate,
    setAnswer(answer: AnswerValue) {
      if (typeof answer.value === "string") input.value = answer.value;
    },
    changed: () => {
      /* text controls never auto-advance */
    },
  };
}

/* ------------------------------------------------------------------ */
/* nps / csat / stars — numeric scales                                */
/* ------------------------------------------------------------------ */

const CSAT_LABELS: Record<number, string> = {
  1: "Very dissatisfied",
  2: "Dissatisfied",
  3: "Neutral",
  4: "Satisfied",
  5: "Very satisfied",
};

function renderScale(
  ctx: QuestionCtx,
  from: number,
  to: number,
  labelFor: (n: number) => string,
  cls: string,
  hint: [string, string] | null,
  displayFor?: (n: number) => string
): QuestionControl {
  const step = ctx.step;
  const notifier = makeNotifier();
  const groupName = `scs-q-${step.id}-${uuid().slice(0, 6)}`;
  const fieldset = h(
    "fieldset",
    { class: `scs-choices ${cls}` },
    h("legend", { class: "scs-visually-hidden", text: step.title })
  );
  const boxes: HTMLInputElement[] = [];

  for (let n = from; n <= to; n += 1) {
    const input = h("input", {
      type: "radio",
      name: groupName,
      value: String(n),
      class: "scs-input-hidden",
    });
    input.setAttribute("aria-label", labelFor(n));
    const label = h(
      "label",
      { class: "scs-opt scs-opt--scale" },
      input,
      h("span", {
        class: "scs-opt__label",
        text: displayFor ? displayFor(n) : String(n),
        "aria-hidden": "true",
      })
    );
    boxes.push(input);
    fieldset.append(label);
  }
  if (hint) {
    fieldset.append(
      h(
        "div",
        { class: "scs-scale-hint" },
        h("span", { text: hint[0] }),
        h("span", { text: hint[1] })
      )
    );
  }

  fieldset.addEventListener("change", () => {
    for (const label of Array.from(fieldset.querySelectorAll<HTMLLabelElement>("label.scs-opt"))) {
      const box = label.querySelector("input");
      label.classList.toggle("scs-opt--selected", box?.checked ?? false);
    }
    notifier.fire();
  });

  function selected(): HTMLInputElement | null {
    return boxes.find((b) => b.checked) ?? null;
  }

  return {
    group: fieldset,
    focusTarget: boxes[0] ?? fieldset,
    getAnswer() {
      const sel = selected();
      return sel ? { value: sel.value } : null;
    },
    validate() {
      if (step.required && !selected()) return "Please pick a score.";
      return null;
    },
    setAnswer(answer: AnswerValue) {
      const id = firstId(answer);
      const box = boxes.find((b) => b.value === id);
      if (box) box.checked = true;
      for (const label of Array.from(fieldset.querySelectorAll<HTMLLabelElement>("label.scs-opt"))) {
        const inner = label.querySelector("input");
        label.classList.toggle("scs-opt--selected", inner?.checked ?? false);
      }
    },
    changed: (cb: ChangeCallback) => {
      notifier.onChange(cb);
    },
  };
}

/* ------------------------------------------------------------------ */
/* ymm — cascading Year → Make → Model                                */
/* ------------------------------------------------------------------ */

function staticYears(cfg: YmmConfig): number[] {
  return cfg.data?.years ?? [];
}

function staticMakes(cfg: YmmConfig, year: number): string[] {
  const byYear = cfg.data?.makesByYear?.[year];
  if (byYear) return byYear;
  const union = new Set<string>();
  for (const list of Object.values(cfg.data?.makesByYear ?? {})) {
    for (const make of list) union.add(make);
  }
  return [...union];
}

function staticModels(cfg: YmmConfig, year: number, make: string): string[] {
  const map = cfg.data?.modelsByYearMake ?? {};
  for (const key of [`${year}|${make}`, `${year}-${make}`, `${year} ${make}`, `${make}`]) {
    const list = map[key];
    if (list) return list;
  }
  return [];
}

interface YmmPick {
  year?: number;
  make?: string;
  model?: string;
}

function renderYmm(ctx: QuestionCtx): QuestionControl {
  const step = ctx.step;
  const cfg = step.ymm;
  const notifier = makeNotifier();

  const yearSel = h("select", { class: "scs-field", "aria-label": "Year" });
  const makeSel = h("select", { class: "scs-field", "aria-label": "Make", disabled: "" });
  const modelSel = h("select", { class: "scs-field", "aria-label": "Model", disabled: "" });

  const group = h(
    "div",
    { class: "scs-ymm", role: "group", "aria-label": step.title },
    h("label", { class: "scs-field-wrap" }, h("span", { class: "scs-field-label", text: "Year" }), yearSel),
    h("label", { class: "scs-field-wrap" }, h("span", { class: "scs-field-label", text: "Make" }), makeSel),
    h("label", { class: "scs-field-wrap" }, h("span", { class: "scs-field-label", text: "Model" }), modelSel)
  );

  function fillSelect(
    sel: HTMLSelectElement,
    values: Array<string | number>,
    placeholder: string,
    selected?: string
  ): void {
    sel.replaceChildren(h("option", { value: "", text: placeholder }));
    for (const v of values) {
      const option = h("option", { value: String(v), text: String(v) });
      if (selected !== undefined && String(v) === selected) option.selected = true;
      sel.append(option);
    }
    sel.disabled = values.length === 0;
  }

  async function loadYears(): Promise<void> {
    let years: number[] = [];
    if (cfg?.source === "api") {
      years = (await fitmentYears(ctx.appUrl)) ?? [];
    } else if (cfg) {
      years = staticYears(cfg);
    }
    fillSelect(yearSel, years, "Year");
  }

  async function loadMakes(year: string): Promise<void> {
    makeSel.replaceChildren(h("option", { value: "", text: "Loading…" }));
    modelSel.replaceChildren(h("option", { value: "", text: "Model" }));
    modelSel.disabled = true;
    let makes: string[] = [];
    if (cfg?.source === "api") {
      makes = (await fitmentMakes(ctx.appUrl, year)) ?? [];
    } else if (cfg) {
      makes = staticMakes(cfg, Number(year));
    }
    fillSelect(makeSel, makes, "Make");
  }

  async function loadModels(year: string, make: string): Promise<void> {
    modelSel.replaceChildren(h("option", { value: "", text: "Loading…" }));
    let models: string[] = [];
    if (cfg?.source === "api") {
      models = (await fitmentModels(ctx.appUrl, year, make)) ?? [];
    } else if (cfg) {
      models = staticModels(cfg, Number(year), make);
    }
    fillSelect(modelSel, models, "Model");
  }

  function persistPrefill(): void {
    const key = cfg?.prefillStorageKey;
    if (!key) return;
    if (!yearSel.value || !makeSel.value || !modelSel.value) return;
    const pick: YmmPick = {
      year: Number(yearSel.value),
      make: makeSel.value,
      model: modelSel.value,
    };
    writeJSON(key, pick);
  }

  async function applySelection(pick: YmmPick): Promise<void> {
    if (pick.year !== undefined && !yearSel.querySelector(`option[value="${pick.year}"]`)) {
      await loadYears();
    } else if (yearSel.options.length <= 1) {
      await loadYears();
    }
    if (pick.year !== undefined) yearSel.value = String(pick.year);
    if (pick.make === undefined) return;
    await loadMakes(String(pick.year ?? ""));
    makeSel.value = pick.make;
    if (pick.model === undefined) return;
    await loadModels(String(pick.year ?? ""), pick.make);
    modelSel.value = pick.model;
  }

  yearSel.addEventListener("change", () => {
    if (yearSel.value) void loadMakes(yearSel.value);
    else {
      makeSel.replaceChildren(h("option", { value: "", text: "Make" }));
      makeSel.disabled = true;
      modelSel.replaceChildren(h("option", { value: "", text: "Model" }));
      modelSel.disabled = true;
    }
    notifier.fire();
  });
  makeSel.addEventListener("change", () => {
    if (makeSel.value) void loadModels(yearSel.value, makeSel.value);
    else {
      modelSel.replaceChildren(h("option", { value: "", text: "Model" }));
      modelSel.disabled = true;
    }
    notifier.fire();
  });
  modelSel.addEventListener("change", () => {
    persistPrefill();
    notifier.fire();
  });

  // Pre-fill from a vehicle picked on a previous visit, then store the pick back.
  const prefillKey = cfg?.prefillStorageKey;
  const prefill = prefillKey ? readJSON<YmmPick>(prefillKey) : null;
  if (prefill) void applySelection(prefill);
  else void loadYears();

  return {
    group,
    focusTarget: yearSel,
    getAnswer() {
      if (!yearSel.value || !makeSel.value || !modelSel.value) return null;
      return { value: { year: Number(yearSel.value), make: makeSel.value, model: modelSel.value } };
    },
    validate() {
      if (step.required && (!yearSel.value || !makeSel.value || !modelSel.value)) {
        return "Please pick your Year, Make and Model.";
      }
      return null;
    },
    setAnswer(answer: AnswerValue) {
      const v = answer.value;
      if (typeof v === "object" && v !== null && !Array.isArray(v)) {
        void applySelection({ year: v.year, make: v.make, model: v.model });
      }
    },
    changed: (cb: ChangeCallback) => {
      notifier.onChange(cb);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                           */
/* ------------------------------------------------------------------ */

export function renderQuestion(ctx: QuestionCtx): QuestionControl {
  switch (ctx.step.questionType) {
    case "single":
      return renderChoice(ctx, "list");
    case "image":
      return renderChoice(ctx, "cards");
    case "yesno":
      return renderYesNo(ctx);
    case "multi":
      return renderMulti(ctx);
    case "dropdown":
      return renderDropdown(ctx);
    case "text":
      return renderTextual(ctx, "text");
    case "email":
      return renderTextual(ctx, "email");
    case "phone":
      return renderTextual(ctx, "phone");
    case "nps":
      return renderScale(ctx, 0, 10, (n) => `${n} out of 10`, "scs-choices--scale scs-choices--nps", [
        "Not at all likely",
        "Extremely likely",
      ]);
    case "csat":
      return renderScale(
        ctx,
        1,
        5,
        (n) => CSAT_LABELS[n] ?? String(n),
        "scs-choices--scale",
        null
      );
    case "stars":
      return renderScale(
        ctx,
        1,
        5,
        (n) => `${n} out of 5 stars`,
        "scs-choices--scale scs-choices--stars",
        null,
        (n) => "★".repeat(n)
      );
    case "ymm":
      return renderYmm(ctx);
    default: {
      // Unknown question type — degrade to a text question, never break.
      const fallback: QuestionStep = { ...ctx.step, questionType: "text" };
      return renderTextual({ ...ctx, step: fallback }, "text");
    }
  }
}

/** Question types that can auto-advance on selection. */
export const AUTO_ADVANCE_TYPES: ReadonlySet<QuestionType> = new Set<QuestionType>([
  "single",
  "image",
  "yesno",
  "nps",
  "csat",
  "stars",
]);
