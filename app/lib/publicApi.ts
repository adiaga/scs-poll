/**
 * Public API helpers: JSON responses with CORS (storefront runtime and the
 * checkout extension call these from the shop domain) + cache headers.
 *
 * GETs (definitions) are edge-cacheable; POSTs are never cached.
 */

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

export function json(
  data: unknown,
  opts: { status?: number; cacheSec?: number } = {},
): Response {
  const headers = new Headers({ "Content-Type": "application/json", ...CORS_HEADERS });
  if (opts.cacheSec) headers.set("Cache-Control", `public, max-age=${opts.cacheSec}`);
  return new Response(JSON.stringify(data), { status: opts.status ?? 200, headers });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function badRequest(message: string): Response {
  return json({ error: message }, { status: 400 });
}

export function notFound(message = "Not found"): Response {
  return json({ error: message }, { status: 404 });
}

export function tooManyRequests(retryAfterSec: number): Response {
  return new Response(null, {
    status: 429,
    headers: {
      ...CORS_HEADERS,
      "Retry-After": String(Math.max(1, retryAfterSec)),
    },
  });
}

/** Handle CORS preflight from a loader; returns null for normal requests. */
export function preflight(request: Request): Response | null {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  return null;
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}
