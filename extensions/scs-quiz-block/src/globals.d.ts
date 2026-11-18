/**
 * Ambient declarations for the storefront runtime bundle.
 * Enables `import css from "./styles.css"` (bundled as a string by esbuild)
 * and types the window hooks the liquid block may set.
 */

declare module "*.css" {
  const contents: string;
  export default contents;
}

interface Window {
  /**
   * App base URL override — set by the quiz liquid block when the merchant
   * configures an App URL, or manually for debugging.
   */
  __SCS_QUIZ_APP_URL__?: string;
  /** Enables console diagnostics for the quiz runtime. */
  __SCS_QUIZ_DEBUG__?: boolean;
  /** GA4 / GTM data layer. */
  dataLayer?: Array<Record<string, unknown>>;
}
