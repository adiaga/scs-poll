import crypto from "node:crypto";
import db from "../db.server";
import shopify from "../shopify.server";
import type {
  CreateSessionRequest,
  QuizDefinition,
  QuizResultsResponse,
  ResultsMapping,
  ResultsProduct,
  SurveyDefinition,
  SurveyQuestion,
} from "../types/quiz";
import type { Quiz, QuizSession, QuizVersion } from "@prisma/client";
import { encryptPII, hashPII } from "./pii";
import type { OrderMeta } from "./orderMeta";
import { normalizeOrderId, orderIdVariants } from "./orderId";

/**
 * Shared helpers for the public storefront API (no admin auth).
 */

export async function getLiveQuiz(slug: string): Promise<{
  quiz: Quiz;
  version: QuizVersion;
} | null> {
  const quiz = await db.quiz.findUnique({ where: { slug } });
  if (!quiz || quiz.status !== "live") return null;
  const version = await db.quizVersion.findFirst({
    where: { quizId: quiz.id, publishedAt: { not: null } },
    orderBy: { version: "desc" },
  });
  if (!version) return null;
  return { quiz, version };
}

/**
 * Sticky variant assignment (docs.md §4.7): deterministic from the anon id,
 * respecting split percentages. Remainder goes to the first variant.
 */
export function assignVariant(
  def: QuizDefinition,
  anonId: string,
  requestedVariantId?: string,
): string | null {
  const variants = def.settings?.variants ?? [];
  if (variants.length === 0) return null;
  if (requestedVariantId && variants.some((v) => v.id === requestedVariantId)) {
    return requestedVariantId;
  }
  const total = variants.reduce((s, v) => s + v.splitPct, 0);
  if (total <= 0) return variants[0]!.id;
  const hash = crypto
    .createHash("sha256")
    .update(`${anonId}`)
    .digest()
    .readUInt32BE(0);
  const roll = (hash % 10000) / 100; // 0-99.99
  let cumulative = 0;
  for (const v of variants) {
    cumulative += v.splitPct;
    if (roll < cumulative) return v.id;
  }
  return variants[0]!.id;
}

export interface CreatedSession {
  session: QuizSession;
  resumed: boolean;
}

export async function findOrCreateSession(
  body: CreateSessionRequest,
  def: QuizDefinition,
  quiz: Quiz,
  version: QuizVersion,
): Promise<CreatedSession> {
  // Resume within the resume window.
  if (body.resumeSessionId) {
    const existing = await db.quizSession.findUnique({
      where: { id: body.resumeSessionId },
      include: { answers: true },
    });
    if (
      existing &&
      existing.quizId === quiz.id &&
      !existing.completedAt &&
      Date.now() - existing.startedAt.getTime() <=
        (def.settings.resumeDays ?? 7) * 86400_000
    ) {
      return { session: existing, resumed: true };
    }
  }

  const variantId = assignVariant(def, body.anonId, body.variantId);
  const variantLabel =
    def.settings?.variants?.find((v) => v.id === variantId)?.label ?? null;

  const session = await db.quizSession.create({
    data: {
      quizId: quiz.id,
      quizVersionId: version.id,
      variantId,
      variantLabel,
      anonId: body.anonId,
      shop: body.shop,
      shopifyCustomerId: body.context?.shopifyCustomerId ?? null,
      klaviyoProfileId: body.context?.klaviyoProfileId ?? null,
      orderId: body.context?.orderId ?? null,
      utmSource: body.context?.utmSource ?? null,
      utmMedium: body.context?.utmMedium ?? null,
      utmCampaign: body.context?.utmCampaign ?? null,
      utmContent: body.context?.utmContent ?? null,
      utmTerm: body.context?.utmTerm ?? null,
      referrer: body.context?.referrer ?? null,
      landingUrl: body.context?.landingUrl ?? null,
      device: body.context?.device ?? null,
    },
  });
  return { session, resumed: false };
}

/** For surveys answered from the checkout extension: one session per order. */
export async function findOrCreateSurveySession(
  quiz: Quiz,
  version: QuizVersion,
  def: QuizDefinition,
  shop: string,
  orderId: string,
): Promise<QuizSession> {
  const existing = await db.quizSession.findFirst({
    where: { quizId: quiz.id, orderId: { in: orderIdVariants(orderId) } },
  });
  if (existing) return existing;
  return db.quizSession.create({
    data: {
      quizId: quiz.id,
      quizVersionId: version.id,
      shop,
      orderId,
      anonId: `order:${orderId}`,
    },
  });
}

/**
 * Saves the buyer's customer id, email, phone and order details on a survey
 * session (looked up from the order via the Admin API; email/phone stored
 * encrypted). Best effort: never throws, and runs once per session.
 */
export async function enrichSessionFromOrder(
  session: QuizSession,
  shop: string,
  orderId: string,
): Promise<QuizSession> {
  if (session.shopifyCustomerId && session.emailEnc && session.phoneEnc && session.orderMeta) {
    return session;
  }
  try {
    const { admin } = await shopify.unauthenticated.admin(shop);
    const response = await admin.graphql(
      `#graphql
        query orderContact($id: ID!) {
          order(id: $id) {
            name
            confirmationNumber
            createdAt
            email
            phone
            tags
            discountCodes
            sourceName
            totalPriceSet { shopMoney { amount currencyCode } }
            totalShippingPriceSet { shopMoney { amount } }
            lineItems(first: 20) { nodes { title quantity sku } }
            shippingAddress { name phone city province provinceCode zip country countryCodeV2 }
            customer { id email phone firstName lastName numberOfOrders amountSpent { amount } }
            customerJourneySummary {
              daysToConversion
              firstVisit {
                landingPage referrerUrl source sourceType sourceDescription
                utmParameters { source medium campaign content term }
              }
            }
          }
        }`,
      // Checkout extensions give gid://shopify/OrderIdentity/<n>; Admin wants Order.
      { variables: { id: normalizeOrderId(orderId) } },
    );
    const body = (await response.json()) as { data?: { order?: AdminOrderContact | null } };
    const order = body.data?.order;
    if (!order) return session;

    const email = (order.email || order.customer?.email || "").trim().toLowerCase();
    const phone = (order.phone || order.customer?.phone || order.shippingAddress?.phone || "").trim();
    const visit = order.customerJourneySummary?.firstVisit;
    const utm = visit?.utmParameters;
    const meta: OrderMeta = {
      orderNumber: order.name,
      confirmationNumber: order.confirmationNumber ?? undefined,
      orderTotal: order.totalPriceSet?.shopMoney?.amount,
      currencyCode: order.totalPriceSet?.shopMoney?.currencyCode,
      shippingPaid: order.totalShippingPriceSet?.shopMoney?.amount,
      discountCodes: order.discountCodes ?? [],
      tags: order.tags ?? [],
      source: order.sourceName ?? undefined,
      lineItems: (order.lineItems?.nodes ?? []).map((l) => ({
        title: l.title,
        quantity: l.quantity,
        sku: l.sku,
      })),
      name: order.shippingAddress?.name ?? undefined,
      firstName: order.customer?.firstName ?? undefined,
      lastName: order.customer?.lastName ?? undefined,
      city: order.shippingAddress?.city ?? undefined,
      province: order.shippingAddress?.province ?? undefined,
      provinceCode: order.shippingAddress?.provinceCode ?? undefined,
      zip: order.shippingAddress?.zip ?? undefined,
      country: order.shippingAddress?.country ?? undefined,
      countryCode: order.shippingAddress?.countryCodeV2 ?? undefined,
      ordersCount: order.customer?.numberOfOrders ? Number(order.customer.numberOfOrders) : undefined,
      totalSpent: order.customer?.amountSpent?.amount,
      daysToConversion: order.customerJourneySummary?.daysToConversion ?? undefined,
      attributionSource: visit?.source ?? undefined,
      attributionSourceType: visit?.sourceType ?? undefined,
      attributionSourceDescription: visit?.sourceDescription ?? undefined,
      landingPage: visit?.landingPage ?? undefined,
      referrerUrl: visit?.referrerUrl ?? undefined,
      placedAt: order.createdAt,
    };
    return await db.quizSession.update({
      where: { id: session.id },
      data: {
        shopifyCustomerId: order.customer?.id ?? session.shopifyCustomerId,
        emailEnc: email ? encryptPII(email) : session.emailEnc,
        emailHash: email ? hashPII(email) : session.emailHash,
        phoneEnc: phone ? encryptPII(phone) : session.phoneEnc,
        orderMeta: meta as unknown as object,
        country: session.country ?? meta.countryCode ?? null,
        utmSource: session.utmSource ?? utm?.source ?? null,
        utmMedium: session.utmMedium ?? utm?.medium ?? null,
        utmCampaign: session.utmCampaign ?? utm?.campaign ?? null,
        utmContent: session.utmContent ?? utm?.content ?? null,
        utmTerm: session.utmTerm ?? utm?.term ?? null,
        landingUrl: session.landingUrl ?? visit?.landingPage ?? null,
        referrer: session.referrer ?? visit?.referrerUrl ?? null,
      },
    });
  } catch {
    return session;
  }
}

interface AdminOrderContact {
  name?: string;
  confirmationNumber?: string | null;
  createdAt?: string;
  email?: string | null;
  phone?: string | null;
  tags?: string[];
  discountCodes?: string[];
  sourceName?: string | null;
  totalPriceSet?: { shopMoney?: { amount: string; currencyCode: string } };
  totalShippingPriceSet?: { shopMoney?: { amount: string } };
  lineItems?: { nodes: { title: string; quantity: number; sku?: string | null }[] };
  shippingAddress?: {
    name?: string | null;
    phone?: string | null;
    city?: string | null;
    province?: string | null;
    provinceCode?: string | null;
    zip?: string | null;
    country?: string | null;
    countryCodeV2?: string | null;
  } | null;
  customer?: {
    id: string;
    email?: string | null;
    phone?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    numberOfOrders?: string | number | null;
    amountSpent?: { amount: string } | null;
  } | null;
  customerJourneySummary?: {
    daysToConversion?: number | null;
    firstVisit?: {
      landingPage?: string | null;
      referrerUrl?: string | null;
      source?: string | null;
      sourceType?: string | null;
      sourceDescription?: string | null;
      utmParameters?: {
        source?: string | null;
        medium?: string | null;
        campaign?: string | null;
        content?: string | null;
        term?: string | null;
      } | null;
    } | null;
  } | null;
}

/* ------------------------------------------------------------------ */
/* Product data via Admin API (docs.md §5.2: price/stock stays live)   */
/* ------------------------------------------------------------------ */

interface ProductNode {
  id: string;
  handle: string;
  title: string;
  availableForSale: boolean;
  url?: string;
  onlineStoreUrl?: string | null;
  featuredImage?: { url: string; altText?: string } | null;
  variants?: {
    nodes: Array<{
      id: string;
      price: { amount: string; currencyCode: string };
      compareAtPrice?: { amount: string; currencyCode: string } | null;
      availableForSale: boolean;
    }>;
  };
}

const PRODUCT_FIELDS = `
  id
  handle
  title
  availableForSale
  onlineStoreUrl
  featuredImage { url altText }
  variants(first: 1) {
    nodes {
      id
      price { amount currencyCode }
      compareAtPrice { amount }
      availableForSale
    }
  }
`;

function mapProduct(node: ProductNode, shop: string): ResultsProduct {
  const variant = node.variants?.nodes.find((v) => v.availableForSale) ??
    node.variants?.nodes[0];
  return {
    id: node.id,
    handle: node.handle,
    title: node.title,
    imageUrl: node.featuredImage?.url,
    price: variant?.price.amount,
    compareAtPrice: variant?.compareAtPrice?.amount ?? undefined,
    variantId: variant?.id,
    available: node.availableForSale,
    url:
      node.onlineStoreUrl ??
      `https://${shop}/products/${node.handle}`,
  };
}

export async function fetchProducts(
  shop: string,
  productIds: string[],
): Promise<ResultsProduct[]> {
  if (productIds.length === 0) return [];
  const { admin } = await shopify.unauthenticated.admin(shop);
  const response = await admin.graphql(
    `#graphql
      query productsByIds($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product {
            ${PRODUCT_FIELDS}
          }
        }
      }`,
    { variables: { ids: productIds } },
  );
  const body = (await response.json()) as {
    data?: { nodes?: Array<ProductNode | null> };
  };
  return (body.data?.nodes ?? [])
    .filter((n): n is ProductNode => Boolean(n))
    .map((n) => mapProduct(n, shop));
}

export async function fetchFallbackCollectionProducts(
  shop: string,
  collectionId: string,
  limit = 3,
): Promise<ResultsProduct[]> {
  const { admin } = await shopify.unauthenticated.admin(shop);
  const response = await admin.graphql(
    `#graphql
      query collectionProducts($id: ID!, $first: Int!) {
        collection(id: $id) {
          products(first: $first) {
            nodes {
              ${PRODUCT_FIELDS}
            }
          }
        }
      }`,
    { variables: { id: collectionId, first: limit } },
  );
  const body = (await response.json()) as {
    data?: { collection?: { products?: { nodes?: ProductNode[] } } | null };
  };
  return (body.data?.collection?.products?.nodes ?? []).map((n) =>
    mapProduct(n, shop),
  );
}

export function surveyDefinitionFrom(def: QuizDefinition): SurveyDefinition | null {
  const questions = def.steps
    .filter((s) => s.type === "question")
    .map((s) => (s.type === "question" ? s : null))
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map((s) => ({
      id: s.id,
      questionId: s.questionId,
      title: s.title,
      // YMM pickers don't apply in checkout; degrade to radio options.
      questionType: (s.questionType === "ymm" ? "radio" : s.questionType) as SurveyQuestion["questionType"],
      required: s.required,
      options: s.options,
      otherOption: s.otherOption ?? null,
      randomizeOptions: s.randomizeOptions ?? false,
      placeholder: s.placeholder,
      multiline: s.multiline ?? false,
      helpText: s.helpText,
    })) as SurveyQuestion[];
  if (questions.length === 0) return null;
  const intro = def.steps.find((s) => s.type === "intro");
  return {
    schemaVersion: 1,
    title: intro && intro.type === "intro" ? intro.title : undefined,
    description: intro && intro.type === "intro" ? intro.subtitle : undefined,
    questions,
    targeting: def.settings?.targeting,
    logic: (def.logic ?? []).filter((r) => r.action.type === "goto" || r.action.type === "end"),
    thankYouText:
      def.endScreens.find((e) => e.type === "thankyou")?.subtitle ?? "Thanks for your feedback!",
  };
}

export function resultsUrl(sessionId: string): string | null {
  const base = process.env.APP_PUBLIC_BASE_URL;
  return base ? `${base.replace(/\/$/, "")}/r/${sessionId}` : null;
}
