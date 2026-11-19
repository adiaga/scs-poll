/**
 * Rate limiting (docs.md §5.11).
 *
 * Two backends behind the same async API:
 *  - Upstash Redis REST (when UPSTASH_REDIS_REST_URL/TOKEN are set) — the
 *    right choice for serverless/multi-instance deployments, fixed-window
 *    counters via INCR/EXPIRE.
 *  - In-memory token buckets — dev fallback; each process gets its own
 *    buckets, which is documented behavior for local runs.
 */

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 50_000;

export interface RateLimitResult {
  ok: boolean;
  retryAfterSec: number;
}

const upstashUrl = () => process.env.UPSTASH_REDIS_REST_URL;
const upstashToken = () => process.env.UPSTASH_REDIS_REST_TOKEN;
const usingUpstash = () => Boolean(upstashUrl() && upstashToken());

async function upstashFixedWindow(
  key: string,
  capacity: number,
  windowSec: number,
): Promise<RateLimitResult> {
  try {
    const res = await fetch(`${upstashUrl()}/incr`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${upstashToken()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([`rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`]),
    });
    if (!res.ok) return { ok: true, retryAfterSec: 0 }; // fail open
    const body = (await res.json()) as { result: string };
    const count = parseInt(body.result, 10);
    if (count === 1) {
      // Set the window expiry once per window.
      void fetch(`${upstashUrl()}/expire`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${upstashToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(["rl:${key}", String(windowSec * 2)]),
      }).catch(() => {});
    }
    if (count > capacity) {
      return { ok: false, retryAfterSec: windowSec };
    }
    return { ok: true, retryAfterSec: 0 };
  } catch {
    return { ok: true, retryAfterSec: 0 }; // fail open, never block shoppers
  }
}

function memoryTokenBucket(
  key: string,
  capacity: number,
  refillPerSec: number,
): RateLimitResult {
  const now = Date.now() / 1000;
  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size > MAX_KEYS) buckets.clear();
    bucket = { tokens: capacity, updatedAt: now };
    buckets.set(key, bucket);
  }
  bucket.tokens = Math.min(
    capacity,
    bucket.tokens + (now - bucket.updatedAt) * refillPerSec,
  );
  bucket.updatedAt = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { ok: true, retryAfterSec: 0 };
  }
  return {
    ok: false,
    retryAfterSec: Math.ceil((1 - bucket.tokens) / refillPerSec),
  };
}

export function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return (
    request.headers.get("x-real-ip") ??
    request.headers.get("cf-connecting-ip") ??
    "unknown"
  );
}

/**
 * Per-IP limit for public endpoints. `windowSec` only applies to the
 * Upstash backend (fixed window); the memory backend refills continuously.
 */
export async function limitByIp(
  request: Request,
  route: string,
  capacity = 30,
  windowSec = 60,
): Promise<RateLimitResult> {
  if (usingUpstash()) {
    return upstashFixedWindow(`ip:${clientIp(request)}:${route}`, capacity, windowSec);
  }
  return memoryTokenBucket(
    `ip:${clientIp(request)}:${route}`,
    capacity,
    Math.max(0.5, capacity / windowSec),
  );
}

/** Per-session limit for answer/event submission bursts. */
export async function limitBySession(
  sessionId: string,
  route: string,
  capacity = 240,
  windowSec = 60,
): Promise<RateLimitResult> {
  if (usingUpstash()) {
    return upstashFixedWindow(`s:${sessionId}:${route}`, capacity, windowSec);
  }
  return memoryTokenBucket(
    `s:${sessionId}:${route}`,
    capacity,
    Math.max(1, capacity / windowSec),
  );
}
