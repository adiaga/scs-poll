/**
 * Choice handling: deterministic option shuffling plus "Other" pinning.
 *
 * `randomizeOptions` is a survey bias control. Shuffles must be stable for a
 * given order — the same buyer must not see options jump between reloads —
 * so the PRNG is seeded with a hash of the order GID + step id.
 */

import type { QuestionOption, SurveyQuestion } from "./types";

/** Pseudo-option id used for the free-text "Other" answer. */
export const OTHER_ID = "__other__";

export interface SurveyChoice {
  readonly id: string;
  readonly label: string;
  readonly isOther: boolean;
}

/** FNV-1a 32-bit string hash — tiny and stable across runtimes. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Fisher–Yates shuffle driven by a mulberry32 PRNG. Returns a copy. */
export function stableShuffle<T>(items: readonly T[], seed: number): T[] {
  const shuffled = [...items];
  let state = seed || 1;
  const random = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const held = shuffled[index] as T;
    shuffled[index] = shuffled[swap] as T;
    shuffled[swap] = held;
  }
  return shuffled;
}

function mapChoices(options: readonly QuestionOption[]): SurveyChoice[] {
  return options
    .filter((option) => typeof option.id === "string" && typeof option.label === "string")
    .map((option) => ({ id: option.id, label: option.label, isOther: false }));
}

function scaleChoices(from: number, to: number): SurveyChoice[] {
  const choices: SurveyChoice[] = [];
  for (let value = from; value <= to; value += 1) {
    choices.push({ id: String(value), label: String(value), isOther: false });
  }
  return choices;
}

/**
 * Choices for one question, in display order. Synthesizes Yes/No, NPS (0-10)
 * and CSAT/star (1-5) option sets when the definition does not provide them.
 * When `randomizeOptions` is set the base choices are shuffled (stable per
 * order); the "Other" choice is always pinned last and never randomized
 * (docs.md §4.3).
 */
export function getChoices(question: SurveyQuestion, seed: number): SurveyChoice[] {
  const options = question.options ?? [];
  let base: SurveyChoice[];

  switch (question.questionType) {
    case "yesno":
      base =
        options.length > 0
          ? mapChoices(options)
          : [
              { id: "yes", label: "Yes", isOther: false },
              { id: "no", label: "No", isOther: false },
            ];
      break;
    case "nps":
      base = options.length > 0 ? mapChoices(options) : scaleChoices(0, 10);
      break;
    case "csat":
    case "stars":
      base = options.length > 0 ? mapChoices(options) : scaleChoices(1, 5);
      break;
    default:
      base = mapChoices(options);
  }

  if (question.randomizeOptions) {
    base = stableShuffle(base, seed);
  }

  if (question.otherOption) {
    base = base.filter((choice) => choice.id !== OTHER_ID);
    base = [
      ...base,
      { id: OTHER_ID, label: question.otherOption.label, isOther: true },
    ];
  }

  return base;
}
