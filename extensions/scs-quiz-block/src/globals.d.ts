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
  /**
   * Preview definition, injected by the admin preview page
   * (docs.md §5.1). Present only in preview mode.
   */
  __SCS_QUIZ_PREVIEW_DEFINITION__?: import("./types").QuizDefinition;
  /** Forces preview mode without the data attribute. */
  __SCS_QUIZ_PREVIEW__?: boolean;
  /** Meta Pixel, when the shop has it installed (docs.md §5.8). */
  fbq?: ((...args: unknown[]) => void) & { queue?: unknown[]; callMethod?: (...args: unknown[]) => void };
}
