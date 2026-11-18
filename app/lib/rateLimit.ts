/**
 * Simple in-memory token bucket rate limiter (docs.md §5.11).
 *
 * Good enough for MVP dev usage. On Vercel/multi-instance deployments this
 * should be moved to a shared store (Upstash Redis is the usual choice) —
 * each serverless instance gets its own buckets today.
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

export function rateLimit(
  key: string,
  opts: { capacity: number; refillPerSec: number },
): RateLimitResult {
  const now = Date.now() / 1000;
  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size > MAX_KEYS) buckets.clear();
    bucket = { tokens: opts.capacity, updatedAt: now };
    buckets.set(key, bucket);
  }

  // refill
  bucket.tokens = Math.min(
    opts.capacity,
    bucket.tokens + (now - bucket.updatedAt) * opts.refillPerSec,
  );
  bucket.updatedAt = now;

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { ok: true, retryAfterSec: 0 };
  }
  return {
    ok: false,
    retryAfterSec: Math.ceil((1 - bucket.tokens) / opts.refillPerSec),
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

/** Public API limits: per IP. */
export function limitByIp(
  request: Request,
  route: string,
  capacity = 30,
  refillPerSec = 1,
): RateLimitResult {
  return rateLimit(`ip:${clientIp(request)}:${route}`, { capacity, refillPerSec });
}

/** Per-session limit for answer/event submission bursts. */
export function limitBySession(
  sessionId: string,
  route: string,
  capacity = 240,
  refillPerSec = 8,
): RateLimitResult {
  return rateLimit(`s:${sessionId}:${route}`, { capacity, refillPerSec });
}
