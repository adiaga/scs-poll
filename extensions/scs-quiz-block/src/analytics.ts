/**
 * Event tracking: public session events (fire-and-forget, outbox-queued on
 * failure) and GA4 pushes to window.dataLayer.
 */

import { postEvent, sessionEndpoint } from "./api";
import { pushOutbox } from "./storage";
import type { PublicEventRequest, PublicEventType, QuizSettings } from "./types";

declare const window: Window & typeof globalThis;

export function pushDataLayer(payload: Record<string, unknown>): void {
  try {
    (window.dataLayer = window.dataLayer ?? []).push(payload);
  } catch {
    /* never break the page for analytics */
  }
}

export type GA4EventName = "quiz_start" | "quiz_step" | "quiz_email" | "quiz_complete";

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
    const body: PublicEventRequest = { type, stepId, clientTs: Date.now() };
    const u = sessionEndpoint(this.appUrl, this.sessionId, "events");
    void postEvent(this.appUrl, this.sessionId, body).then((ok) => {
      if (!ok) pushOutbox({ url: u, body: JSON.stringify(body), savedAt: Date.now() });
    });
  }

  /** GA4 dataLayer push (only when settings.ga4 is enabled). */
  public ga4Event(name: GA4EventName, stepId?: string): void {
    if (!this.ga4) return;
    pushDataLayer({
      event: name,
      quiz_slug: this.slug,
      ...(stepId !== undefined ? { step_id: stepId } : {}),
    });
  }
}
