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
    where: { quizId: quiz.id, orderId },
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
    thankYouText:
      def.endScreens.find((e) => e.type === "thankyou")?.subtitle ?? "Thanks for your feedback!",
  };
}

export function resultsUrl(sessionId: string): string | null {
  const base = process.env.APP_PUBLIC_BASE_URL;
  return base ? `${base.replace(/\/$/, "")}/r/${sessionId}` : null;
}
