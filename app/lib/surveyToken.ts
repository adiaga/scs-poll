import crypto from "node:crypto";

/**
 * Signed submit tokens for thank-you survey requests (docs.md §5.11):
 * "order id must match the checkout session".
 *
 * Stateless HMAC over shop|quizSlug|orderId, keyed with the app secret.
 * Issued by POST /api/public/survey/token only after verifying the order
 * exists in that shop via the Admin API.
 */

const key = () =>
  process.env.SHOPIFY_API_SECRET || "dev-only-insecure-secret";

export function signSurveyToken(
  shop: string,
  quizSlug: string,
  orderId: string,
): string {
  return crypto
    .createHmac("sha256", key())
    .update(`${shop}|${quizSlug}|${orderId}`)
    .digest("base64url");
}

export function verifySurveyToken(
  shop: string,
  quizSlug: string,
  orderId: string,
  token: string,
): boolean {
  const expected = signSurveyToken(shop, quizSlug, orderId);
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
