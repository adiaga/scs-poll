/**
 * End screens (docs.md §4.5): product results with AJAX add-to-cart
 * (line item properties _quiz_id / _quiz_session + cart attribute),
 * why-picked lines, discount code with copy, shareable results URL,
 * plus thankyou / reward / redirect end screens.
 */

import type { EndScreen, QuizResultsResponse, RedirectEndScreen, ResultsEndScreen, ResultsProduct, RewardEndScreen } from "./types";
import type { Tracker } from "./analytics";
import { copyText, debugLog, h } from "./ui";

export interface EndDeps {
  endScreen: EndScreen;
  /** Server response; null when the complete call failed (fallback rendering). */
  res: QuizResultsResponse | null;
  quizId: string;
  sessionId: string;
  tracker: Tracker;
  /** Resolves {{q:<questionId>}} answer piping. */
  pipe: (text: string) => string;
  /** capture mode "soft": lead form node embedded under the results. */
  softLead: (() => Node) | null;
}

export function renderEndScreen(deps: EndDeps): HTMLElement {
  const { endScreen } = deps;
  const el = h("div", { class: "scs-step scs-results" });
  el.append(h("h3", { class: "scs-step-title", text: deps.pipe(endScreen.title) }));
  if (endScreen.subtitle) {
    el.append(h("p", { class: "scs-subtitle", text: deps.pipe(endScreen.subtitle) }));
  }
  switch (endScreen.type) {
    case "results":
      renderResults(el, endScreen, deps);
      break;
    case "reward":
      renderReward(el, endScreen, deps);
      break;
    case "redirect":
      renderRedirect(el, endScreen);
      break;
    case "thankyou":
      break; // title + subtitle only
  }
  return el;
}

/* ------------------------------------------------------------------ */
/* Products + add to cart                                             */
/* ------------------------------------------------------------------ */

/** Numeric variant id from a gid ("gid://shopify/ProductVariant/123"). */
function parseVariantId(variantId: string | undefined): number | null {
  if (!variantId) return null;
  const match = /(\d+)\s*$/.exec(variantId);
  return match ? Number(match[1]) : null;
}

async function addToCart(
  product: ResultsProduct,
  deps: EndDeps,
  btn: HTMLButtonElement,
  label: string
): Promise<void> {
  const variantId = parseVariantId(product.variantId);
  if (variantId === null) {
    debugLog("add to cart skipped: no variant id for", product.id);
    return;
  }
  btn.disabled = true;
  btn.textContent = "Adding…";
  try {
    const add = await fetch("/cart/add.js", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            id: variantId,
            quantity: 1,
            properties: {
              _quiz_id: deps.quizId,
              _quiz_session: deps.sessionId,
            },
          },
        ],
      }),
    });
    if (!add.ok) throw new Error(`/cart/add.js responded ${add.status}`);
    // Cart-level attribute for attribution (best-effort).
    void fetch("/cart/update.js", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ attributes: { _quiz_session: deps.sessionId } }),
    }).catch(() => undefined);

    deps.tracker.event("add_to_cart");
    btn.textContent = "✓ Added to cart";
    btn.after(h("a", { class: "scs-btn scs-btn--ghost", href: "/cart", text: "View cart" }));
  } catch (err) {
    btn.disabled = false;
    btn.textContent = label;
    debugLog("add to cart failed", err);
  }
}

function productCard(
  product: ResultsProduct,
  end: ResultsEndScreen,
  deps: EndDeps,
  primary: boolean
): HTMLElement {
  const card = h("article", { class: primary ? "scs-product scs-product--primary" : "scs-product" });
  if (product.imageUrl) {
    card.append(
      h(
        "a",
        { class: "scs-product__link", href: product.url },
        h("img", {
          class: "scs-product__img",
          src: product.imageUrl,
          alt: product.title,
          loading: "lazy",
          width: "320",
          height: "240",
        })
      )
    );
  }
  const body = h("div", { class: "scs-product__body" });
  body.append(h("a", { class: "scs-product__title", href: product.url, text: product.title }));
  const priceRow = h("p", { class: "scs-product__price" });
  if (product.price) priceRow.append(h("span", { class: "scs-price", text: product.price }));
  if (product.compareAtPrice) {
    priceRow.append(h("s", { class: "scs-price-compare", text: product.compareAtPrice }));
  }
  body.append(priceRow);
  if (product.rating) body.append(h("p", { class: "scs-product__rating", text: product.rating }));

  if (product.variantId && product.available) {
    const label = end.addToCartLabel || "Add to cart";
    const btn = h("button", { class: "scs-btn", type: "button", text: label });
    btn.addEventListener("click", () => void addToCart(product, deps, btn, label));
    body.append(btn);
  } else {
    body.append(h("a", { class: "scs-btn scs-btn--ghost", href: product.url, text: "View product" }));
  }
  card.append(body);
  return card;
}

/* ------------------------------------------------------------------ */
/* Discount code + results URL                                        */
/* ------------------------------------------------------------------ */

function discountBox(code: string, deps: EndDeps): HTMLElement {
  const btn = h("button", { class: "scs-btn scs-btn--ghost", type: "button", text: "Copy code" });
  const box = h("div", { class: "scs-code" }, h("code", { class: "scs-code__value", text: code }), btn);
  btn.addEventListener("click", () => {
    void copyText(code).then((ok) => {
      btn.textContent = ok ? "Copied ✓" : "Press ⌘/Ctrl+C";
      if (ok) deps.tracker.event("discount_copied");
      window.setTimeout(() => {
        btn.textContent = "Copy code";
      }, 2500);
    });
  });
  return box;
}

function resultsUrlBox(url: string): HTMLElement {
  const input = h("input", {
    class: "scs-field",
    type: "text",
    readonly: "",
    value: url,
    "aria-label": "Your results link",
  });
  const btn = h("button", { class: "scs-btn scs-btn--ghost", type: "button", text: "Copy link" });
  btn.addEventListener("click", () => {
    void copyText(url).then((ok) => {
      btn.textContent = ok ? "Copied ✓" : "Copy failed";
      window.setTimeout(() => {
        btn.textContent = "Copy link";
      }, 2500);
    });
  });
  return h(
    "div",
    { class: "scs-results__url" },
    h("p", { class: "scs-help", text: "Save or share your results link:" }),
    input,
    btn
  );
}

/* ------------------------------------------------------------------ */
/* End screen bodies                                                  */
/* ------------------------------------------------------------------ */

function renderResults(el: HTMLElement, end: ResultsEndScreen, deps: EndDeps): void {
  const res = deps.res;
  if (!res) {
    el.append(
      h("p", {
        class: "scs-notice",
        text: "Your answers are saved. Your results are temporarily unavailable — refresh this page to see them.",
      })
    );
    if (deps.softLead) el.append(deps.softLead());
    return;
  }

  const [primary, ...alternates] = res.products;
  if (primary) {
    el.append(productCard(primary, end, deps, true));
  } else {
    el.append(
      h("p", { class: "scs-notice", text: "No match found — check back soon for picks just for you." })
    );
  }

  if (alternates.length > 0) {
    el.append(
      h("p", { class: "scs-results__alts-label", text: end.alternatesLabel || "You might also like" })
    );
    const grid = h("div", { class: "scs-results__alts" });
    for (const product of alternates) grid.append(productCard(product, end, deps, false));
    el.append(grid);
  }

  if (res.whyPicked.length > 0) {
    el.append(h("h4", { class: "scs-results__why-title", text: "Why we picked this" }));
    el.append(
      h(
        "ul",
        { class: "scs-results__why" },
        ...res.whyPicked.map((line) => h("li", { text: deps.pipe(line) }))
      )
    );
  }

  const code = res.discountCode || end.discountCode;
  if (code) el.append(discountBox(code, deps));
  if (res.resultsUrl) el.append(resultsUrlBox(res.resultsUrl));
  if (deps.softLead) el.append(deps.softLead());
}

function renderReward(el: HTMLElement, end: RewardEndScreen, deps: EndDeps): void {
  if (end.rewardHtml) {
    const box = h("div", { class: "scs-reward" });
    // Admin-authored HTML (builder content), set deliberately as innerHTML.
    box.innerHTML = end.rewardHtml;
    el.append(box);
  }
  if (end.discountCode) el.append(discountBox(end.discountCode, deps));
  if (deps.softLead) el.append(deps.softLead());
}

function renderRedirect(el: HTMLElement, end: RedirectEndScreen): void {
  el.append(
    h("p", { class: "scs-help", text: "Taking you there now…" }),
    h("a", { class: "scs-btn", href: end.url, text: "Continue" })
  );
  // Give the end screen a beat to paint, then redirect.
  window.setTimeout(() => {
    try {
      window.location.assign(end.url);
    } catch {
      /* link above is the fallback */
    }
  }, 900);
}
