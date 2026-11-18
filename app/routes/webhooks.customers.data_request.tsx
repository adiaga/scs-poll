import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

/**
 * customers/data_request (mandatory privacy webhook — docs.md §5.10).
 *
 * Acknowledge within the required window. The stored-data export itself is a
 * manual admin action (privacy spec): find sessions by email hash via the
 * admin "delete by email" tooling, and email the requester from there.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);

  const body = payload as { customer?: { email?: string } | null };
  if (body.customer?.email) {
    // Log the request without storing new PII; the ops task picks it up from
    // Shopify admin directly (the webhook contains the customer id/email there).
    console.log(`[privacy] customers/data_request received for shop ${shop}`);
  }

  return new Response();
};
