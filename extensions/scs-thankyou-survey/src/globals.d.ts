/**
 * Ambient declarations for the checkout extension sandbox.
 *
 * `process` does not exist at runtime in the extension sandbox; the Shopify
 * CLI may nevertheless bake `process.env.APP_PUBLIC_BASE_URL` at build time
 * (esbuild `define`). Declaring it here lets src/SurveyForm.tsx reference it
 * type-safely behind a `typeof` guard (so the code never throws when the
 * build does not replace it).
 */
declare const process: { env: Record<string, string | undefined> } | undefined;
