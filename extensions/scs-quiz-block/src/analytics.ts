/**
 * Event tracking: public session events (fire-and-forget, outbox-queued on
 * failure), GA4 pushes to window.dataLayer and Meta Pixel browser events
 * (docs.md §5.8 — Pixel events fire only when the shop's Pixel is present).
 *
 * Preview mode (docs.md §5.1) suppresses every write: no session events, no
 * GA4, no Pixel — a preview must never touch production analytics.
 */

import { isPreviewMode, postEvent, sessionEndpoint } from "./api";
import { pushOutbox } from "./storage";
import type { PublicEventRequest, PublicEventType, QuizSettings } from "./types";

declare const window: Window & typeof globalThis;

/** Meta Pixel push — a no-op unless the shop has the Pixel installed. */
export function pushPixel(
  kind: "track" | "trackCustom",
  name: string,
  params: Record<string, unknown> = {},
): void {
  try {
    // The Pixel stub queues calls until the real library loads, so calling
    // it when present (even pre-load) is safe and standard.
    window.fbq?.(kind, name, params);
  } catch {
    /* never break the page for analytics */
  }
}

export function pushDataLayer(payload: Record<string, unknown>): void {
  try {
    (window.dataLayer = window.dataLayer ?? []).push(payload);
  } catch {
    /* never break the page for analytics */
  }
}

export type GA4EventName = "quiz_start" | "quiz_step" | "quiz_email" | "quiz_complete";

/** Meta Pixel event names used by the quiz runtime. */
export type PixelEventName = "Lead" | "QuizStart" | "QuizComplete";

export class Tracker {
  private readonly appUrl: string;
  private readonly sessionId: string;
  private readonly slug: string;
  private readonly ga4: boolean;

  constructor(appUrl: string, sessionId: string, slug: string, settings: QuizSettings) {
    this.appUrl = appUrl;
    this.sessionId = sessionId;
    this.slug = slug;
    this.ga4 = settings.ga4;
  }

  /**
   * Fire-and-forget session event. On failure the payload is queued in the
   * localStorage outbox and retried on the next page load.
   */
  public event(type: PublicEventType, stepId?: string): void {
    if (isPreviewMode()) return;
    const body: PublicEventRequest = { type, stepId, clientTs: Date.now() };
    const u = sessionEndpoint(this.appUrl, this.sessionId, "events");
    void postEvent(this.appUrl, this.sessionId, body).then((ok) => {
      if (!ok) pushOutbox({ url: u, body: JSON.stringify(body), savedAt: Date.now() });
    });
  }

  /** GA4 dataLayer push (only when settings.ga4 is enabled). */
  public ga4Event(name: GA4EventName, stepId?: string): void {
    if (!this.ga4 || isPreviewMode()) return;
    pushDataLayer({
      event: name,
      quiz_slug: this.slug,
      ...(stepId !== undefined ? { step_id: stepId } : {}),
    });
  }

  /** Meta Pixel browser event (no-op without the shop Pixel). */
  public pixelEvent(name: PixelEventName, params: Record<string, unknown> = {}): void {
    if (isPreviewMode()) return;
    if (name === "Lead") {
      pushPixel("track", "Lead", { content_name: this.slug, ...params });
      return;
    }
    pushPixel("trackCustom", name, { quiz_slug: this.slug, ...params });
  }
}
