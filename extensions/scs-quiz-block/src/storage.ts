/**
 * localStorage helpers — all wrapped in try/catch so private-mode browsers,
 * disabled storage or quota errors never break the quiz.
 *
 * Keys:
 *   scs_anon_id                     anonymous visitor id (uuid v4)
 *   scs_quiz_session_<slug>         { sessionId, variantId, savedAt } resume pointer
 *   scs_quiz_variant_<slug>         sticky A/B variant id
 *   scs_quiz_outbox                 failed fire-and-forget POSTs, retried on next load
 */

const ANON_KEY = "scs_anon_id";
const SESSION_KEY_PREFIX = "scs_quiz_session_";
const VARIANT_KEY_PREFIX = "scs_quiz_variant_";
const OUTBOX_KEY = "scs_quiz_outbox";
const OUTBOX_MAX = 40;

export function readJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode / quota — ignore */
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** UUID v4 (crypto.randomUUID with a manual fallback). */
export function uuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Reuse-or-create the anonymous visitor id. */
export function getAnonId(): string {
  const existing = readJSON<string>(ANON_KEY);
  if (typeof existing === "string" && existing.length >= 8) return existing;
  const id = uuid();
  writeJSON(ANON_KEY, id);
  return id;
}

export interface StoredSession {
  sessionId: string;
  variantId: string | null;
  savedAt: number;
}

export function getStoredSession(slug: string): StoredSession | null {
  return readJSON<StoredSession>(SESSION_KEY_PREFIX + slug);
}

export function setStoredSession(slug: string, session: StoredSession): void {
  writeJSON(SESSION_KEY_PREFIX + slug, session);
}

export function clearStoredSession(slug: string): void {
  removeKey(SESSION_KEY_PREFIX + slug);
}

export function getStickyVariant(slug: string): string | null {
  return readJSON<string>(VARIANT_KEY_PREFIX + slug);
}

export function setStickyVariant(slug: string, variantId: string): void {
  writeJSON(VARIANT_KEY_PREFIX + slug, variantId);
}

/* ------------------------------------------------------------------ */
/* Outbox — fire-and-forget POSTs that failed (offline, 5xx, rate     */
/* limit). Replayed on next page load; capped to keep storage small.   */
/* ------------------------------------------------------------------ */

export interface OutboxItem {
  url: string;
  body: string;
  savedAt: number;
}

export function pushOutbox(item: OutboxItem): void {
  const items = readJSON<OutboxItem[]>(OUTBOX_KEY) ?? [];
  items.push(item);
  while (items.length > OUTBOX_MAX) items.shift();
  writeJSON(OUTBOX_KEY, items);
}

/** Remove and return everything in the outbox (callers re-push failures). */
export function drainOutbox(): OutboxItem[] {
  const items = readJSON<OutboxItem[]>(OUTBOX_KEY) ?? [];
  if (items.length > 0) writeJSON(OUTBOX_KEY, []);
  return items;
}
