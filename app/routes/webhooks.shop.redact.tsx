import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

/**
 * shop/redact (mandatory privacy webhook — docs.md §5.10).
 * The shop is deleted from Shopify: drop all data we hold for it.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);

  await db.quizSession.deleteMany({ where: { shop } });
  await db.quiz.deleteMany({ where: { shop } });

  return new Response();
};
