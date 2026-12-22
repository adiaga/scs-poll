import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hashPII } from "../lib/pii";
import { orderIdVariants } from "../lib/orderId";

/**
 * customers/redact (mandatory privacy webhook — docs.md §5.10).
 * Remove PII and answers stored for this customer.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop } = await authenticate.webhook(request);

  const body = payload as {
    customer?: { email?: string } | null;
    orders_to_redact?: Array<number | string> | null;
  };
  const email = body.customer?.email;
  if (email) {
    const emailHash = hashPII(email);
    // PII removal: answers are cascade-deleted with the session (spec §5.10
    // "remove PII and answers"). Attribution rows are kept anonymous.
    await db.quizSession.deleteMany({ where: { shop, emailHash } });
  }

  // Survey sessions are keyed by order and may carry no email (phone only).
  const orderIds = (body.orders_to_redact ?? []).flatMap((id) =>
    orderIdVariants(`gid://shopify/Order/${id}`),
  );
  if (orderIds.length > 0) {
    await db.quizSession.deleteMany({ where: { shop, orderId: { in: orderIds } } });
  }

  return new Response();
};
