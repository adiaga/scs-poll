/**
 * Type-only links to the per-target API definitions shipped by
 * `@shopify/ui-extensions`.
 *
 * Resolving these types also registers the `s-*` web component JSX types
 * (preact `IntrinsicElements` augmentation) for the whole program, which is
 * what makes `<s-box>`, `<s-choice-list>`, `<s-text-field>`, ... type-check.
 *
 * This file emits nothing at runtime.
 *
 * Docs:
 *  - https://shopify.dev/docs/api/checkout-ui-extensions/latest/targets/thank-you/block
 *  - https://shopify.dev/docs/api/customer-account-ui-extensions/latest/targets/order-status
 */

export type ThankYouBlockApi = import("@shopify/ui-extensions/purchase.thank-you.block.render").Api;
export type OrderStatusBlockApi = import("@shopify/ui-extensions/customer-account.order-status.block.render").Api;
