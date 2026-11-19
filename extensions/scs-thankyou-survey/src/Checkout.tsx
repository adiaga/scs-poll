/**
 * Entry module for the `purchase.thank-you.block.render` target (Thank you
 * page), configured in shopify.extension.toml.
 *
 * NOTE on the code pattern: as of the 2026-04+ / 2026-10 API versions,
 * Shopify replaced the old `reactExtension(Target, Root)` + `useOrder()` /
 * `useSettings()` / `useShop()` React-hook API with a global `shopify` object
 * consumed from Preact function components
 * (https://shopify.dev/docs/api/checkout-ui-extensions/latest). Order data
 * on this target is `shopify.orderConfirmation`
 * (https://shopify.dev/docs/api/checkout-ui-extensions/latest/target-apis/checkout-apis/order-api);
 * shop data is `shopify.shop`.
 */

import "@shopify/ui-extensions/preact";
import { render } from "preact";
import type { ThankYouShopify } from "./api";
import { formatMoney, getGlobalShopify } from "./api";
import { SurveyForm } from "./SurveyForm";
import { useSignalValue } from "./useSignal";

export default function extension(): void {
  render(<ThankYouSurvey />, document.body);
}

function ThankYouSurvey() {
  const shopify = getGlobalShopify<ThankYouShopify>();
  const confirmation = useSignalValue(shopify.orderConfirmation);
  const totalAmount = useSignalValue(shopify.cost.totalAmount);
  const settings = useSignalValue(shopify.settings) ?? {};

  // The order confirmation can arrive after first render; until then the
  // survey stays invisible rather than blocking the Thank you page.
  if (!confirmation) return null;

  return (
    <SurveyForm
      context={{
        shopDomain: shopify.shop.myshopifyDomain,
        orderId: confirmation.order.id,
        orderTotal: formatMoney(totalAmount),
        // First-order signal for targeting (docs.md §6); the order-status
        // target passes null instead (signal not available there).
        isFirstOrder: confirmation.isFirstOrder,
        settings,
        storage: shopify.storage,
      }}
    />
  );
}
