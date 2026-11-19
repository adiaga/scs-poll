import type { LoaderFunctionArgs } from "react-router";
import { json, preflight, tooManyRequests } from "../lib/publicApi";
import { limitByIp } from "../lib/rateLimit";
import { years } from "../lib/fitment";

/** GET /api/public/fitment/years */
export async function loader({ request }: LoaderFunctionArgs) {
  const pre = preflight(request);
  if (pre) return pre;

  const rl = await limitByIp(request, "fitment", 120, 4);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  return json({ years: years() }, { cacheSec: 3600 });
}
