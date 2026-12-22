/**
 * The Thank you page extension reports gid://shopify/OrderIdentity/<n>, while
 * the Order status page, Admin API and webhooks use gid://shopify/Order/<n>.
 */
export function normalizeOrderId(orderId: string): string {
  return orderId.replace("/OrderIdentity/", "/Order/");
}

/** Both spellings, to find sessions stored before ids were normalized. */
export function orderIdVariants(orderId: string): string[] {
  const id = normalizeOrderId(orderId);
  return [id, id.replace("/Order/", "/OrderIdentity/")];
}
