/**
 * Lead capture form (email, optional phone, SMS consent) — docs.md §4.4.
 *
 * Submit flow: POST /api/public/sessions/:id/lead → Klaviyo client subscribe
 * (best-effort, never blocks) → email_captured / sms_captured events.
 * The lead endpoint failure is also non-blocking: the shopper always moves on.
 */

import type { LeadStep, LeadSubmissionRequest, QuizSettings } from "./types";
import { klaviyoSubscribe, postLead } from "./api";
import type { Tracker } from "./analytics";
import { h } from "./ui";

export interface LeadFormOptions {
  appUrl: string;
  sessionId: string;
  step: LeadStep;
  capture: QuizSettings["capture"];
  tracker: Tracker;
  /** gate / gate_skip mode: called once captured so the engine can advance. */
  onCaptured?: () => void;
  /** soft mode: after capture, swap the form for a thank-you note in place. */
  inline?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[1-9][0-9]{6,14}$/;

function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-().]/g, "");
}

export function renderLeadForm(opts: LeadFormOptions): HTMLElement {
  const { step, capture } = opts;

  const form = h("form", { class: "scs-lead", novalidate: "true", "aria-label": step.title });
  const errorEl = h("p", {
    class: "scs-error",
    id: `scs-lead-err-${step.id}`,
    role: "alert",
    hidden: "",
  });

  const emailInput = h("input", {
    class: "scs-field",
    type: "email",
    name: "email",
    autocomplete: "email",
    placeholder: "you@example.com",
    "aria-label": "Email address",
  });
  form.append(
    h("label", { class: "scs-field-wrap" }, h("span", { class: "scs-field-label", text: "Email" }), emailInput)
  );

  let phoneInput: HTMLInputElement | null = null;
  let smsCheck: HTMLInputElement | null = null;
  let smsText: HTMLElement | null = null;
  if (step.askPhone) {
    phoneInput = h("input", {
      class: "scs-field",
      type: "tel",
      name: "phone",
      autocomplete: "tel",
      placeholder: "+1 555 123 4567",
      "aria-label": "Phone number (optional)",
    });
    form.append(
      h(
        "label",
        { class: "scs-field-wrap" },
        h("span", { class: "scs-field-label", text: "Phone (optional)" }),
        phoneInput
      )
    );

    // SMS checkbox unchecked by default; consent text revealed only when ticked.
    smsCheck = h("input", { type: "checkbox", class: "scs-check-input" });
    const checkLabel = h(
      "label",
      { class: "scs-check" },
      smsCheck,
      h("span", { class: "scs-check__label", text: "Also text me my results and exclusive offers" })
    );
    smsText = h("p", { class: "scs-check__consent", hidden: "", text: capture.smsConsentText });
    smsCheck.addEventListener("change", () => {
      if (smsText) smsText.hidden = !smsCheck?.checked;
    });
    form.append(checkLabel, smsText);
  }

  if (capture.consentText) {
    form.append(h("p", { class: "scs-lead__consent", text: capture.consentText }));
  }
  form.append(errorEl);

  const submitBtn = h("button", {
    class: "scs-btn",
    type: "submit",
    text: step.submitLabel || "Show my results",
  });
  form.append(submitBtn);

  function showError(message: string, target: HTMLElement): void {
    errorEl.textContent = message;
    errorEl.hidden = false;
    target.setAttribute("aria-describedby", errorEl.id);
    target.focus();
  }

  function clearError(): void {
    errorEl.hidden = true;
    emailInput.removeAttribute("aria-describedby");
    phoneInput?.removeAttribute("aria-describedby");
  }

  async function submit(): Promise<void> {
    clearError();
    const email = emailInput.value.trim();
    const phone = phoneInput?.value.trim() ?? "";
    const smsOptIn = smsCheck?.checked ?? false;

    if (capture.emailRequired && !email) {
      showError("Please enter your email address.", emailInput);
      return;
    }
    if (email && !EMAIL_RE.test(email)) {
      showError("That email address doesn't look right.", emailInput);
      return;
    }
    if (phone && !PHONE_RE.test(normalizePhone(phone))) {
      showError("Please enter a valid phone number, e.g. +1 555 123 4567.", phoneInput ?? emailInput);
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting…";

    // (1) Session lead capture — validated + stored server-side.
    //     Non-blocking by design: a failure still lets the shopper continue.
    const body: LeadSubmissionRequest = {
      stepId: step.id,
      email: email || undefined,
      phone: phone || undefined,
      smsOptIn,
      consentTextVersion: "v1",
    };
    void postLead(opts.appUrl, opts.sessionId, body);

    // (2) Klaviyo client subscribe — best-effort, never blocks.
    const klaviyo = capture.klaviyo;
    if (klaviyo.publicKey) {
      void klaviyoSubscribe({
        publicKey: klaviyo.publicKey,
        email: email || undefined,
        phone: smsOptIn && phone ? phone : undefined,
        emailListId: klaviyo.emailListId,
        smsListId: klaviyo.smsListId,
      });
    }

    // (3) Events + GA4 + Meta Pixel.
    opts.tracker.event("email_captured", step.id);
    if (smsOptIn && phone) opts.tracker.event("sms_captured", step.id);
    opts.tracker.ga4Event("quiz_email", step.id);
    opts.tracker.pixelEvent("Lead");

    if (opts.inline) {
      form.replaceWith(
        h("p", { class: "scs-lead__thanks", text: "Thanks! Check your inbox for your results." })
      );
    }
    opts.onCaptured?.();
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void submit();
  });

  return form;
}
