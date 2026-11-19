import type { LoaderFunctionArgs } from "react-router";
import { json, preflight, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { makes } from "../lib/fitment";

/** GET /api/public/fitment/makes?year=2021 */
export async function loader({ request }: LoaderFunctionArgs) {
  const pre = preflight(request);
  if (pre) return pre;

  const rl = await limitByIp(request, "fitment", 120, 4);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const url = new URL(request.url);
  const year = parseInt(url.searchParams.get("year") ?? "", 10);
  return json({ makes: Number.isNaN(year) ? [] : makes(year) }, { cacheSec: 3600 });
}
