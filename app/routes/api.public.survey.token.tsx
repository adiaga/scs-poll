import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { badRequest, json, notFound, preflight, readJson, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { signSurveyToken } from "../lib/surveyToken";
import shopify from "../shopify.server";

/**
 * POST /api/public/survey/token
 * Issues the HMAC submit token for one order's survey answers (docs.md §5.11).
 * Verifies the order exists in the shop via the Admin API before signing.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  return preflight(request);
}

export async function action({ request }: ActionFunctionArgs) {
  const rl = await limitByIp(request, "survey-token", 30, 1);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const body = await readJson<{
    shop: string;
    quizSlug: string;
    orderId: string;
  }>(request);
  if (!body?.shop || !body.quizSlug || !body.orderId) {
    return badRequest("shop, quizSlug and orderId are required");
  }

  // The order must exist in this shop — this is the "order id must match the
  // checkout session" check. If the app is not installed on the shop the
  // call throws; surface 404 rather than leaking existence information.
  try {
    const { admin } = await shopify.unauthenticated.admin(body.shop);
    const response = await admin.graphql(
      `#graphql
        query orderExists($id: ID!) {
          order(id: $id) {
            id
          }
        }`,
      // Checkout UI extensions expose gid://shopify/OrderIdentity/<n>; the Admin API
      // only resolves gid://shopify/Order/<n> (same numeric id).
      { variables: { id: body.orderId.replace("/OrderIdentity/", "/Order/") } },
    );
    const orderBody = (await response.json()) as {
      data?: { order?: { id: string } | null };
    };
    if (!orderBody.data?.order) return notFound("Order not found");
  } catch {
    return notFound("Order not found");
  }

  return json({
    token: signSurveyToken(body.shop, body.quizSlug, body.orderId),
  });
}
