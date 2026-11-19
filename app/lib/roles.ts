import { authenticate } from "../shopify.server";

/**
 * Roles (docs.md §5.11): Admin and Viewer in MVP.
 *
 * Staff identity comes from the validated App Bridge session token
 * (`sessionToken.sub`, a stable per-user id). Admins are configured via the
 * ADMIN_STAFF_IDS env var (comma-separated sub values, found in Shopify
 * admin under the staff user; the app owner's sub is logged on first
 * publish). When ADMIN_STAFF_IDS is unset, everyone is an Admin — that keeps
 * dev simple; set it in production.
 *
 * Admins: publish, change status, export with PII.
 * Viewers: everything else (reports, export without PII).
 */

export async function staffId(
  request: Request,
): Promise<string | null> {
  const { sessionToken } = await authenticate.admin(request);
  return sessionToken?.sub ?? null;
}

export async function isAdmin(request: Request): Promise<boolean> {
  const allowlist = (process.env.ADMIN_STAFF_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowlist.length === 0) return true;
  const sub = await staffId(request);
  return sub != null && allowlist.includes(sub);
}

export async function requireAdmin(
  request: Request,
): Promise<void> {
  if (!(await isAdmin(request))) {
    throw new Response("Admin role required", { status: 403 });
  }
}
