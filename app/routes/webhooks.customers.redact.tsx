import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hashPII } from "../lib/pii";

/**
 * customers/redact (mandatory privacy webhook — docs.md §5.10).
 * Remove PII and answers stored for this customer.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload } = await authenticate.webhook(request);

  const body = payload as { customer?: { email?: string } | null };
  const email = body.customer?.email;
  if (email) {
    const emailHash = hashPII(email);
    // PII removal: answers are cascade-deleted with the session (spec §5.10
    // "remove PII and answers"). Attribution rows are kept anonymous.
    await db.quizSession.deleteMany({ where: { emailHash } });
  }

  return new Response();
};
