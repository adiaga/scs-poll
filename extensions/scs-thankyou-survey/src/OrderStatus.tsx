/**
 * Entry module for the `customer-account.order-status.block.render` target
 * (Order status page), configured in shopify.extension.toml.
 *
 * NOTE on the target: the Order status page is NO LONGER part of the
 * checkout UI extension targets. `purchase.order-status.block.render` has
 * been removed from the current checkout API; Shopify moved the Order status
 * surface to customer account UI extensions. Order data on this target is
 * `shopify.order`
 * (https://shopify.dev/docs/api/customer-account-ui-extensions/latest/target-apis/order-apis/order-api).
 */

import "@shopify/ui-extensions/preact";
import { render } from "preact";
import type { OrderStatusShopify } from "./api";
import { formatMoney, getGlobalShopify } from "./api";
import { SurveyForm } from "./SurveyForm";
import { useSignalValue } from "./useSignal";

export default function extension(): void {
  render(<OrderStatusSurvey />, document.body);
}

function OrderStatusSurvey() {
  const shopify = getGlobalShopify<OrderStatusShopify>();
  const order = useSignalValue(shopify.order);
  const totalAmount = useSignalValue(shopify.cost.totalAmount);
  const settings = useSignalValue(shopify.settings) ?? {};

  // The order can be briefly unavailable right after checkout; the survey
  // stays invisible until it is, never blocking the Order status page.
  if (!order) return null;

  return (
    <SurveyForm
      context={{
        shopDomain: shopify.shop.myshopifyDomain,
        orderId: order.id,
        orderTotal: formatMoney(totalAmount),
        // The first-order signal is not available on this target
        // (docs.md §6): firstOrderOnly/returningOnly targeting rules are
        // ignored and only the order-total bounds apply.
        isFirstOrder: null,
        settings,
        storage: shopify.storage,
      }}
    />
  );
}
