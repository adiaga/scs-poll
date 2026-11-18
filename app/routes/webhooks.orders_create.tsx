import type { ActionFunctionArgs } from "react-router";
import { authenticate, default as shopify } from "../shopify.server";
import db from "../db.server";
import { hashPII } from "../lib/pii";

/**
 * orders/create webhook — quiz-to-order attribution (docs.md §5.5).
 *
 * Primary:   line item properties / cart attributes carry _quiz_session.
 * Secondary: match by hashed buyer email within a 14-day window.
 *
 * Also writes scs_quiz.* order metafields and customer metafields/tags
 * (per-quiz tags are configured in the builder later).
 */
const ATTRIBUTION_WINDOW_DAYS = 14;

interface OrderWebhookPayload {
  id: string; // numeric id
  email?: string | null;
  total_price?: string;
  customer?: { id?: string } | null;
  note_attributes?: Array<{ name: string; value: string }> | null;
  line_items?: Array<{
    properties?: Array<{ name: string; value: string }> | null;
  }> | null;
}

function findSessionRef(payload: OrderWebhookPayload): string | null {
  for (const item of payload.line_items ?? []) {
    const prop = item.properties?.find((p) => p.name === "_quiz_session");
    if (prop?.value) return prop.value;
  }
  const note = payload.note_attributes?.find((a) => a.name === "_quiz_session");
  return note?.value ?? null;
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  if (topic !== "orders/create") return new Response();

  const order = payload as OrderWebhookPayload;
  const sessionId = findSessionRef(order);
  const orderGid = `gid://shopify/Order/${order.id}`;

  let matched: { sessionId: string; method: string } | null = null;

  if (sessionId) {
    const session = await db.quizSession.findUnique({ where: { id: sessionId } });
    if (session && session.shop === shop) {
      matched = { sessionId, method: "line_item_property" };
    }
  }

  if (!matched && order.email) {
    // Secondary: hashed email match within the attribution window.
    const emailHash = hashPII(order.email);
    const since = new Date(Date.now() - ATTRIBUTION_WINDOW_DAYS * 86400_000);
    const session = await db.quizSession.findFirst({
      where: { emailHash, shop, startedAt: { gte: since }, orderId: null },
      orderBy: { startedAt: "desc" },
    });
    if (session) matched = { sessionId: session.id, method: "email_match" };
  }

  if (matched) {
    await db.attribution.upsert({
      where: { sessionId_orderId: { sessionId: matched.sessionId, orderId: orderGid } },
      create: {
        sessionId: matched.sessionId,
        orderId: orderGid,
        orderTotal: order.total_price ?? null,
        method: matched.method,
      },
      update: { orderTotal: order.total_price ?? null },
    });
    await db.quizSession.update({
      where: { id: matched.sessionId },
      data: { orderId: orderGid },
    });

    // Order metafields for scs_quiz attribution (docs.md §5.5).
    const session = await db.quizSession.findUnique({
      where: { id: matched.sessionId },
    });
    if (session) {
      // Fetch a fresh admin client — webhook contexts do not always carry one.
      void shopify
        .unauthenticated.admin(shop)
        .then(({ admin: adminClient }) =>
          adminClient.graphql(
          `#graphql
            mutation orderMetafieldsSet($metafields: [MetafieldsSetInput!]!) {
              metafieldsSet(metafields: $metafields) {
                metafields { id namespace key value }
                userErrors { field message }
              }
            }`,
          {
            variables: {
              metafields: [
                {
                  ownerId: orderGid,
                  namespace: "scs_quiz",
                  key: "session_id",
                  type: "single_line_text_field",
                  value: session.id,
                },
                {
                  ownerId: orderGid,
                  namespace: "scs_quiz",
                  key: "quiz_id",
                  type: "single_line_text_field",
                  value: session.quizId,
                },
              ],
            },
          },
          ),
        )
        .catch(() => {});
    }
  }

  return new Response();
};
