/**
 * Survey targeting (docs.md §6, docs/contracts.md "Survey targeting").
 *
 * A SurveyDefinition may carry an optional `targeting` object restricting
 * when the survey renders. The extension evaluates it against signals
 * resolved from the target's runtime APIs — never against the
 * undefined-on-first-render values — so the survey never flashes before
 * targeting is known and never renders when the order is out of scope.
 *
 * Signals and their sources:
 *  - first-order flag: `shopify.orderConfirmation.isFirstOrder`
 *    (Thank you target only; the Order status target does not expose it,
 *    so firstOrderOnly/returningOnly are ignored there and only the
 *    order-total bounds apply).
 *  - order total: `shopify.cost.totalAmount` via formatMoney (decimal
 *    number comparison).
 */

import type { SurveyDefinition } from "./types";

/** Targeting signals resolved from the target's runtime APIs. */
export interface TargetingSignals {
  /**
   * `shopify.orderConfirmation.isFirstOrder` on the Thank you target.
   * `null` on the Order status target — the signal is not available there,
   * so the firstOrderOnly/returningOnly rules are ignored.
   */
  readonly isFirstOrder: boolean | null;
  /** Order total as a decimal number; undefined until `cost.totalAmount` resolves. */
  readonly orderTotal: number | undefined;
}

export type TargetingResult =
  /** All applicable rules pass (or no targeting is set) — render. */
  | "match"
  /** A resolved rule fails — render nothing, same as survey-unavailable. */
  | "hidden"
  /** A rule needs a signal that has not resolved yet — keep waiting, render nothing. */
  | "waiting";

/** Parses the decimal order-total string ("129.00" → 129); undefined when unparseable. */
export function parseOrderTotal(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number.parseFloat(value);
  // A NaN total would silently pass both bounds, so treat it as unknown.
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Evaluates SurveyDefinition.targeting against the resolved signals.
 *
 * Malformed rule values (wrong types from a bad definition) simply never
 * match the strict `typeof` checks, so they degrade to "no rule set" rather
 * than crashing or hiding a survey that should render.
 */
export function evaluateTargeting(
  definition: SurveyDefinition,
  signals: TargetingSignals,
): TargetingResult {
  const targeting = definition.targeting;
  if (!targeting) return "match";

  const { firstOrderOnly, returningOnly, minOrderTotal, maxOrderTotal } = targeting;

  // First-order rules apply only where the signal exists (Thank you target).
  if (signals.isFirstOrder !== null) {
    if (firstOrderOnly === true && signals.isFirstOrder !== true) return "hidden";
    if (returningOnly === true && signals.isFirstOrder !== false) return "hidden";
  }

  const hasMin = typeof minOrderTotal === "number";
  const hasMax = typeof maxOrderTotal === "number";
  if (hasMin || hasMax) {
    // Do not render on an unresolved total: the survey would flash and the
    // bounds could not be trusted. Stay hidden until the cost signal lands.
    if (signals.orderTotal === undefined) return "waiting";
    if (hasMin && signals.orderTotal < minOrderTotal) return "hidden";
    if (hasMax && signals.orderTotal > maxOrderTotal) return "hidden";
  }

  return "match";
}
