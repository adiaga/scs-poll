import type { LoaderFunctionArgs } from "react-router";
import { json, preflight, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { models } from "../lib/fitment";

/** GET /api/public/fitment/models?year=2021&make=Ford */
export async function loader({ request }: LoaderFunctionArgs) {
  const pre = preflight(request);
  if (pre) return pre;

  const rl = await limitByIp(request, "fitment", 120, 4);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const url = new URL(request.url);
  const year = parseInt(url.searchParams.get("year") ?? "", 10);
  const make = url.searchParams.get("make") ?? "";
  return json(
    { models: Number.isNaN(year) ? [] : models(year, make) },
    { cacheSec: 3600 },
  );
}
