import crypto from "node:crypto";

/**
 * Verifies the Shopify session token a checkout / customer account UI
 * extension sends (HS256, signed with the app secret), so survey submit
 * tokens are only issued to a real extension running on that shop.
 */
export function verifyExtensionToken(request: Request, shop: string): boolean {
  const secret = process.env.SHOPIFY_API_SECRET;
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!secret || !token) return false;
  const [header, payload, signature] = token.split(".");
  if (!header || !payload || !signature) return false;

  const expected = crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;

  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      aud?: string;
      dest?: string;
      exp?: number;
    };
    const dest = (claims.dest ?? "").replace(/^https:\/\//, "").replace(/\/.*$/, "");
    const apiKey = process.env.SHOPIFY_API_KEY;
    return (
      dest === shop &&
      (!apiKey || claims.aud === apiKey) &&
      typeof claims.exp === "number" &&
      claims.exp * 1000 > Date.now() - 10_000
    );
  } catch {
    return false;
  }
}
