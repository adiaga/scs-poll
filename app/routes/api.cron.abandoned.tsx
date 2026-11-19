import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { sweepAbandonedQuiz } from "../lib/abandoned";

/**
 * /api/cron/abandoned — abandoned-quiz sweep (docs.md §5.6).
 *
 * Vercel cron (vercel.json) hits this every 30 minutes with
 * `Authorization: Bearer $CRON_SECRET`. The same logic is available as a
 * manual button in the admin for stores without a cron.
 */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  return header === `Bearer ${secret}`;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  const swept = await sweepAbandonedQuiz();
  return new Response(JSON.stringify({ swept }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  return loader({ request } as LoaderFunctionArgs);
};
