/**
 * SCS Quiz storefront runtime — entry point (IIFE bundle, no framework).
 *
 * Finds every [data-scs-quiz] container on the page and mounts a QuizEngine
 * per container. Also replays the localStorage outbox (answers/events that
 * failed to POST while offline) once per page load.
 *
 * Failure rule: if a quiz is unavailable the container stays empty — the
 * page itself is never affected.
 */

import { QuizEngine } from "./engine";
import { drainOutbox, pushOutbox } from "./storage";
import { debugLog } from "./ui";

/** Replay failed fire-and-forget POSTs; failures go back in the outbox. */
function retryOutbox(): void {
  const items = drainOutbox();
  if (items.length === 0) return;
  debugLog(`retrying ${items.length} queued request(s)`);
  for (const item of items) {
    void fetch(item.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: item.body,
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`retry failed with ${res.status}`);
      })
      .catch(() => {
        pushOutbox(item);
      });
  }
}

function boot(): void {
  const containers = Array.from(document.querySelectorAll<HTMLElement>("[data-scs-quiz]"));
  debugLog(`boot: ${containers.length} quiz container(s)`);
  for (const el of containers) {
    void new QuizEngine(el).init();
  }
  retryOutbox();
}

// The liquid block renders the container BEFORE the script tag, but be
// defensive about script placement and load order either way.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
