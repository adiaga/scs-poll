import type { ActionFunctionArgs } from "react-router";
import { authenticate, default as shopify } from "../shopify.server";
import db from "../db.server";
import { hashPII, encryptPII } from "../lib/pii";
import { fromJson } from "../lib/prismaJson";
import {
  answerProperties,
  klaviyoEventNames,
  sessionRef,
  trackEvent,
  updateProfileProperties,
} from "../lib/klaviyo";
import type { QuizDefinition } from "../types/quiz";

/**
 * orders/create webhook — attribution + survey email match (docs.md §5.5).
 *
 * Primary attribution:   line item properties / cart attributes carry
 *                         _quiz_session.
 * Secondary attribution:  match by hashed buyer email within a 14-day window.
 *
 * Surveys: the checkout extension never learns the buyer email, so this is
 * where survey sessions (matched by order id) get the buyer email encrypted,
 * which is what makes "Completed SCS Survey" + profile properties fire.
 *
 * Also writes scs_quiz.* order metafields and, when the customer is known,
 * customer metafields for the latest quiz answers + the optional per-quiz
 * customer tag (settings.customerTag).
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

async function syncSurveySessionEmail(
  orderGid: string,
  shop: string,
  email: string,
): Promise<void> {
  // Survey sessions keyed by order id; fill in the buyer email if missing.
  const sessions = await db.quizSession.findMany({
    where: { orderId: orderGid, shop },
    include: { answers: true },
  });
  for (const session of sessions) {
    if (session.emailEnc) continue;
    await db.quizSession.update({
      where: { id: session.id },
      data: { emailEnc: encryptPII(email), emailHash: hashPII(email) },
    });

    if (!session.completedAt || !process.env.KLAVIYO_PRIVATE_API_KEY) continue;

    const quiz = await db.quiz.findUnique({ where: { id: session.quizId } });
    const version = await db.quizVersion.findUnique({
      where: { id: session.quizVersionId ?? "" },
    });
    const def = version
      ? fromJson<QuizDefinition>(version.definition)
      : null;
    const answerRecords = session.answers.map((a) => ({
      questionId: a.questionId,
      answer: { value: a.value as never },
    }));
    void updateProfileProperties(
      email,
      answerProperties(quiz?.name ?? "survey", answerRecords, def?.settings?.propertyNames),
    ).catch(() => {});
    void trackEvent({
      name: klaviyoEventNames.surveyComplete,
      email,
      properties: {
        survey: quiz?.slug,
        order_id: orderGid,
        session_ref: sessionRef(session.id),
      },
    }).catch(() => {});
  }
}

async function writeCustomerMetafields(
  customerId: string | undefined,
  sessionId: string,
  quizId: string,
): Promise<void> {
  if (!customerId) return;
  const session = await db.quizSession.findUnique({
    where: { id: sessionId },
    include: { answers: true },
  });
  const quiz = await db.quiz.findUnique({ where: { id: quizId } });
  const version = quiz
    ? await db.quizVersion.findFirst({
        where: { quizId, publishedAt: { not: null } },
        orderBy: { version: "desc" },
      })
    : null;
  if (!session || !quiz || !version) return;

  const def = fromJson<QuizDefinition>(version.definition);
  // Latest quiz answers as customer metafields (docs.md §5.5), one per
  // question, namespace scs_quiz.
  const metafields = session.answers.map((a) => {
    const v = a.value as { value?: unknown; otherText?: string };
    const text = Array.isArray(v.value)
      ? v.value.join(",")
      : typeof v.value === "string"
        ? v.value
        : v.value && typeof v.value === "object"
          ? JSON.stringify(v.value)
          : (v.otherText ?? "");
    return {
      ownerId: `gid://shopify/Customer/${customerId}`,
      namespace: "scs_quiz",
      key: a.questionId,
      type: "single_line_text_field",
      value: String(text).slice(0, 500),
    };
  });
  if (metafields.length === 0) return;

  const { admin } = await shopify.unauthenticated.admin(session.shop);
  await admin
    .graphql(
      `#graphql
        mutation customerMetafieldsSet($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            userErrors { field message }
          }
        }`,
      { variables: { metafields } },
    )
    .catch(() => {});

  // Optional per-quiz customer tag (docs.md §5.7), e.g. quiz:pet-suite.
  const tag = def.settings?.customerTag;
  if (tag) {
    await admin
      .graphql(
        `#graphql
          mutation customerTagsAdd($customerId: ID!, $tags: [String!]!) {
            tagsAdd(id: $customerId, tags: $tags) {
              userErrors { field message }
            }
          }`,
        { variables: { customerId: `gid://shopify/Customer/${customerId}`, tags: [tag] } },
      )
      .catch(() => {});
  }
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
    const matchedSession = await db.quizSession.update({
      where: { id: matched.sessionId },
      data: { orderId: orderGid },
    });

    // Order metafields for scs_quiz attribution (docs.md §5.5).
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
                  value: matchedSession.id,
                },
                {
                  ownerId: orderGid,
                  namespace: "scs_quiz",
                  key: "quiz_id",
                  type: "single_line_text_field",
                  value: matchedSession.quizId,
                },
              ],
            },
          },
        ),
      )
      .catch(() => {});

    // Customer metafields for the latest answers + optional tag (§5.5/§5.7).
    void writeCustomerMetafields(
      order.customer?.id ? String(order.customer.id) : undefined,
      matchedSession.id,
      matchedSession.quizId,
    ).catch(() => {});
  }

  // Survey sessions tied to this order get the buyer email (encrypted) so
  // Klaviyo sync works — the checkout extension never sees the email.
  if (order.email) {
    await syncSurveySessionEmail(orderGid, shop, order.email).catch((err) => {
      console.error(
        "[orders/create] survey email match failed:",
        err instanceof Error ? err.message : err,
      );
    });
  }

  return new Response();
};
