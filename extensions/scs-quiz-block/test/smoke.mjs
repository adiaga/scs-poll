/**
 * Smoke test for the SCS Quiz storefront runtime.
 * Runs the real built bundle (assets/quiz-runtime.js) against a minimal
 * fake DOM + mocked API and drives two scenarios:
 *
 *   1. boot → intro → auto-advance single question (logic goto) →
 *      back/restore → text question → lead capture → complete → results
 *      (product cards, discount, whyPicked, add to cart).
 *   2. localStorage resume ("Pick up where you left off?") → YMM static
 *      question with prefill → gate_skip lead → skip to end screen.
 *
 * Run: node extensions/scs-quiz-block/test/smoke.mjs
 * (after building: node extensions/scs-quiz-block/build.mjs)
 */
import { readFileSync } from "node:fs";

const BUNDLE_URL = new URL("../assets/quiz-runtime.js", import.meta.url);

/* ------------------------------------------------------------------ */
/* Fake DOM                                                            */
/* ------------------------------------------------------------------ */

class TextNode {
  constructor(text) { this.nodeType = 3; this.textContent = String(text); }
}

function matches(el, selector) {
  if (el instanceof TextNode || !el.tagName) return false;
  const parts = selector.trim().split(/\s+/); // descendant combinator support
  const target = parts[parts.length - 1];
  if (!singleMatches(el, target)) return false;
  let ancestor = el.parentNode;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    while (ancestor && !(ancestor instanceof TextNode) && ancestor.tagName && !singleMatches(ancestor, parts[i])) {
      ancestor = ancestor.parentNode;
    }
    if (!ancestor || !ancestor.tagName || !singleMatches(ancestor, parts[i])) return false;
    ancestor = ancestor.parentNode;
  }
  return true;
}

function singleMatches(el, token) {
  let rest = token;
  const attrTests = [];
  rest = rest.replace(/\[([^\]=~|^$*\s]+)(?:="([^"]*)")?\]/g, (_, name, val) => {
    attrTests.push([name, val]);
    return "";
  });
  const parts = rest.split(".").filter((p) => p !== "");
  const tag = parts[0] && !attrTests.length && parts.length && rest.startsWith(".") ? null : parts[0] || null;
  const classes = parts.slice(rest.startsWith(".") ? 0 : 1).filter(Boolean);
  if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
  for (const cls of classes) if (!el.classList.contains(cls)) return false;
  for (const [name, val] of attrTests) {
    if (val !== undefined) {
      if (el.getAttribute(name) !== val) return false;
    } else if (el.getAttribute(name) === undefined) return false;
  }
  return true;
}

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.parentNode = null;
    this.listeners = {};
    this.style = {
      setProperty: (k, v) => { this.style[k] = v; },
      width: "",
    };
    this.hidden = false;
    this.checked = false;
    this.disabled = false;
    this.selected = false;
    this.dataset = {};
    this._value = undefined;
    this.classList = {
      add: (...cs) => {
        const list = this._clsList();
        for (const c of cs) if (!list.includes(c)) list.push(c);
        this._setClsList(list);
      },
      remove: (...cs) => { this._setClsList(this._clsList().filter((x) => !cs.includes(x))); },
      toggle: (c, force) => {
        const list = this._clsList();
        const on = force === undefined ? !list.includes(c) : force;
        if (on) { if (!list.includes(c)) list.push(c); }
        else { const i = list.indexOf(c); if (i !== -1) list.splice(i, 1); }
        this._setClsList(list);
        return on;
      },
      contains: (c) => this._clsList().includes(c),
    };
  }
  _clsList() {
    const raw = this.attributes["class"] ?? "";
    return raw === "" ? [] : raw.split(/\s+/).filter(Boolean);
  }
  _setClsList(list) { this.attributes["class"] = list.join(" "); }
  get value() { return this._value ?? this.attributes["value"] ?? ""; }
  set value(v) { this._value = String(v); }
  get checked() { return this._checked ?? false; }
  set checked(v) {
    this._checked = Boolean(v);
    if (this._checked && this.tagName === "INPUT" && String(this.attributes["type"] ?? "") === "radio") {
      // Radio groups are exclusive in the real DOM — uncheck same-name radios.
      let root = this.parentNode;
      while (root && root.parentNode) root = root.parentNode;
      const scope = root ?? this;
      for (const input of scope.querySelectorAll ? scope.querySelectorAll("input") : []) {
        if (input !== this && input.attributes["type"] === "radio" && input.attributes["name"] === this.attributes["name"]) {
          input._checked = false;
        }
      }
    }
  }
  get className() { return this.attributes["class"] ?? ""; }
  set className(v) { this.attributes["class"] = String(v); }
  get id() { return this.attributes["id"] ?? ""; }
  set id(v) { this.attributes["id"] = String(v); }
  get type() { return this.attributes["type"] ?? ""; }
  set type(v) { this.attributes["type"] = String(v); }
  get firstElementChild() { return this.children.find((c) => c instanceof FakeElement) ?? null; }
  get firstChild() { return this.children[0] ?? null; }
  get textContent() {
    return this.children.map((c) => (c instanceof TextNode ? c.textContent : c.textContent)).join("");
  }
  set textContent(v) { this.children = [new TextNode(v)]; }
  get innerHTML() { return this.textContent; }
  set innerHTML(v) { this.textContent = v; }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k.startsWith("data-")) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  removeAttribute(k) { delete this.attributes[k]; }
  append(...nodes) {
    for (const n of nodes) {
      if (n === null || n === undefined) continue;
      const node = typeof n === "string" ? new TextNode(n) : n;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(n) { this.append(n); return n; }
  removeChild(n) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  replaceWith(node) {
    if (!this.parentNode) return;
    const siblings = this.parentNode.children;
    const idx = siblings.indexOf(this);
    if (idx === -1) return;
    siblings[idx] = node;
    node.parentNode = this.parentNode;
  }
  after(node) {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    this.parentNode.children.splice(idx + 1, 0, node);
    node.parentNode = this.parentNode;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (child instanceof TextNode) continue;
        if (matches(child, sel)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type, event = { preventDefault() {}, isTrusted: true }) {
    for (const fn of this.listeners[type] ?? []) fn(event);
  }
  focus() { FakeElement.lastFocused = this; }
  static lastFocused = null;
}

const container = new FakeElement("div");
container.dataset = {
  slug: "pet-suite",
  shop: "scs.myshopify.com",
  theme: "light",
  appUrl: "https://app.test",
};

const head = new FakeElement("head");
const body = new FakeElement("body");
body.append(container);

const documentShim = {
  readyState: "complete",
  head,
  body,
  cookie: "",
  referrer: "",
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (t) => new TextNode(t),
  createComment: () => new TextNode(""),
  getElementById: (id) =>
    head.querySelectorAll(`[id="${id}"]`)[0] ?? body.querySelectorAll(`[id="${id}"]`)[0] ?? null,
  querySelectorAll: (sel) => (sel === "[data-scs-quiz]" ? [container] : body.querySelectorAll(sel)),
  addEventListener: () => {},
};

/* ------------------------------------------------------------------ */
/* Fake history / storage / fetch                                     */
/* ------------------------------------------------------------------ */

const popstateHandlers = [];
const historyStack = [];
const historyShim = {
  get state() { return historyStack[historyStack.length - 1] ?? null; },
  pushState: (state) => { historyStack.push(state); },
  replaceState: (state) => {
    if (historyStack.length === 0) historyStack.push(state);
    else historyStack[historyStack.length - 1] = state;
  },
  back: () => {
    if (historyStack.length < 2) return;
    historyStack.pop();
    for (const fn of popstateHandlers) fn({ state: historyStack[historyStack.length - 1] });
  },
};

const storageMap = new Map();
const localStorageShim = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k),
};

const DEFINITION = {
  schemaVersion: 1,
  steps: [
    { id: "s_intro", type: "intro", title: "Find your pet's perfect fit", subtitle: "60 seconds", ctaLabel: "Start", trustBadges: ["30-day returns"], offerBanner: "Free gift" },
    { id: "s_size", type: "question", questionId: "q_size", questionType: "single", title: "How big is your dog?", required: true, autoAdvance: true, options: [{ id: "opt_small", label: "Small" }, { id: "opt_big", label: "Big" }] },
    { id: "s_text", type: "question", questionId: "q_note", questionType: "text", title: "Anything else, {{q:q_size}} owner?", required: true },
    { id: "s_lead", type: "lead", title: "Where should we send it?", askPhone: true, submitLabel: "Show my results" },
  ],
  logic: [
    { stepId: "s_size", when: [{ questionId: "q_size", op: "eq", value: "opt_big" }], action: { type: "goto", stepId: "s_text" } },
  ],
  endScreens: [
    { id: "e_results", type: "results", title: "Your picks", addToCartLabel: "Add to cart" },
  ],
  settings: {
    progressStyle: "text",
    allowBack: true,
    resumeDays: 7,
    capture: { mode: "gate", emailRequired: true, klaviyo: {}, consentText: "Email consent v1", smsConsentText: "SMS consent" },
    ga4: true,
    defaultEndScreenId: "e_results",
    variants: [],
  },
  theme: { primaryColor: "#2563eb" },
};

const fetchCalls = [];
const fetchShim = async (url, init = {}) => {
  const method = (init.method ?? "GET").toUpperCase();
  fetchCalls.push({ method, url, body: init.body ? JSON.parse(init.body) : null });
  const respond = (status, json) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => json,
  });
  const u = String(url);
  if (method === "GET" && u.includes("/api/public/quizzes/")) {
    return respond(200, { quiz: { id: "quiz_1", slug: "pet-suite", type: "quiz", placement: "page" }, variantId: "v_a", definition: DEFINITION });
  }
  if (method === "POST" && u.endsWith("/api/public/sessions")) {
    return respond(200, { sessionId: "sess_1", variantId: "v_a", resumed: false });
  }
  if (method === "POST" && u.includes("/sessions/") && u.endsWith("/answers")) return respond(204, null);
  if (method === "POST" && u.includes("/sessions/") && u.endsWith("/events")) return respond(204, null);
  if (method === "POST" && u.includes("/sessions/") && u.endsWith("/lead")) return respond(204, null);
  if (method === "POST" && u.includes("/sessions/") && u.endsWith("/complete")) {
    return respond(200, {
      endScreen: { id: "e_results", type: "results", title: "Your picks" },
      products: [{ id: "gid://shopify/Product/9", handle: "p1", title: "Product One", price: "$29.00", compareAtPrice: "$39.00", variantId: "gid://shopify/ProductVariant/123", available: true, url: "/products/p1" }],
      whyPicked: ["Because you said {{q:q_size}}"],
      discountCode: "PET10",
      resultsUrl: "https://app.test/r/sess_1",
    });
  }
  if (method === "POST" && (u === "/cart/add.js" || u === "/cart/update.js")) {
    return respond(200, { token: "fake" });
  }
  throw new Error(`unexpected fetch ${method} ${url}`);
};

const dataLayer = [];
const windowShim = {
  __SCS_QUIZ_DEBUG__: true,
  __SCS_QUIZ_APP_URL__: undefined,
  dataLayer,
  matchMedia: () => ({ matches: false }),
  location: { href: "http://localhost/page", search: "", assign: () => {} },
  innerWidth: 800,
  setTimeout: (fn) => { fn(); return 0; },
  addEventListener: (type, fn) => { if (type === "popstate") popstateHandlers.push(fn); },
};

/* ------------------------------------------------------------------ */
/* Run the bundle                                                      */
/* ------------------------------------------------------------------ */

const bundle = readFileSync(BUNDLE_URL, "utf8");
const run = new Function(
  "window",
  "document",
  "history",
  "localStorage",
  "fetch",
  "navigator",
  "location",
  "setTimeout",
  bundle + "\n;return typeof boot === 'function' ? boot : undefined;"
);
run(windowShim, documentShim, historyShim, localStorageShim, fetchShim, { clipboard: { writeText: async () => true } }, windowShim.location, windowShim.setTimeout);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stage = () => container.querySelectorAll(".scs-stage")[0];
const stepText = () => container.querySelector(".scs-step-title")?.textContent ?? "";
const assert = (cond, label) => {
  if (!cond) { console.error(`✗ ${label}`); process.exitCode = 1; }
  else console.log(`✓ ${label}`);
};

await sleep(20);
assert(container.querySelectorAll(".scs-quiz").length + container.className.includes("scs-quiz") >= 1, "container got .scs-quiz class");
assert(container.className.includes("scs-quiz"), "root class scs-quiz applied");
assert(stepText() === "Find your pet's perfect fit", "intro rendered: " + stepText());
assert(fetchCalls.some((c) => c.url.includes("/api/public/quizzes/pet-suite?shop=scs.myshopify.com")), "quiz fetched with shop param");
assert(fetchCalls.some((c) => c.url.endsWith("/api/public/sessions")), "session created");
assert(fetchCalls.some((c) => c.url.endsWith("/events") && c.body.type === "view_step" && c.body.stepId === "s_intro"), "view_step fired for intro");

// Click intro CTA
const cta = container.querySelector(".scs-btn--cta");
assert(cta && cta.textContent === "Start", "intro CTA rendered");
cta.fire("click");
await sleep(20);
assert(stepText() === "How big is your dog?", "question step rendered: " + stepText());
assert(container.querySelector(".scs-progress__text").textContent === "Step 2 of 4", "progress text on active branch: " + container.querySelector(".scs-progress__text").textContent);
assert(dataLayer.some((e) => e.event === "quiz_start"), "GA4 quiz_start fired on intro CTA");

// Answer "Small" (auto-advance, no logic rule matches small → next in order → text question)
const small = container.querySelectorAll("input").find((i) => i.getAttribute("value") === "opt_small");
assert(!!small, "single-choice option input exists");
small.checked = true;
container.querySelector("fieldset").fire("change");
await sleep(20);
assert(stepText() === "Anything else, Small owner?", "piped title after auto-advance: " + stepText());
assert(fetchCalls.some((c) => c.url.endsWith("/answers") && c.body.questionId === "q_size" && c.body.answer.value === "opt_small"), "partial capture POSTed for q_size");
console.log("  history stack:", JSON.stringify(historyStack));
assert(historyStack.length === 3 && historyStack[2].scsDepth === 2, "history state pushed per step");

// Back → question restored with previous selection
const backBtn = container.querySelectorAll("button").find((b) => b.textContent === "← Back");
assert(!!backBtn, "back button rendered on text step");
backBtn.fire("click");
await sleep(20);
assert(stepText() === "How big is your dog?", "back navigates to previous step: " + stepText());
assert(container.querySelectorAll("input").find((i) => i.getAttribute("value") === "opt_small")?.checked === true, "answer restored after back");
assert(fetchCalls.some((c) => c.url.endsWith("/events") && c.body.type === "back"), "back event fired");

// Forward again: answer "Big" → logic rule goto s_text
const big = container.querySelectorAll("input").find((i) => i.getAttribute("value") === "opt_big");
big.checked = true;
container.querySelector("fieldset").fire("change");
await sleep(20);
assert(stepText() === "Anything else, Big owner?", "logic goto + piping works: " + stepText());

// Text question → fill + Next
const textInput = container.querySelector("input.scs-field") ?? container.querySelector("textarea.scs-field");
textInput.value = "He hates thunder";
container.querySelectorAll("button").find((b) => b.textContent === "Next").fire("click");
await sleep(20);
assert(fetchCalls.some((c) => c.url.endsWith("/answers") && c.body.questionId === "q_note" && c.body.answer.value === "He hates thunder"), "text answer captured");
assert(stepText() === "Where should we send it?", "lead step rendered: " + stepText());

// Lead form: submit with email
const form = container.querySelector("form");
assert(!!form, "lead form rendered");
const email = form.querySelectorAll("input").find((i) => i.getAttribute("type") === "email");
email.value = "shopper@example.com";
form.fire("submit");
await sleep(20);
assert(fetchCalls.some((c) => c.url.endsWith("/lead") && c.body.email === "shopper@example.com" && c.body.smsOptIn === false), "lead POSTed");
assert(fetchCalls.some((c) => c.url.endsWith("/events") && c.body.type === "email_captured"), "email_captured event fired");
assert(dataLayer.some((e) => e.event === "quiz_email"), "GA4 quiz_email fired");

// Results end screen
assert(stepText() === "Your picks", "results end screen rendered: " + stepText());
assert(container.querySelector(".scs-product__title").textContent === "Product One", "product card rendered");
assert(container.querySelector(".scs-price").textContent === "$29.00" && container.querySelector(".scs-price-compare").textContent === "$39.00", "price + compareAt rendered");
assert(container.querySelector(".scs-code__value").textContent === "PET10", "discount code rendered");
assert(container.querySelector(".scs-results__why li").textContent === "Because you said Big", "whyPicked piped");
assert(fetchCalls.some((c) => c.url.endsWith("/complete")), "complete POSTed");
assert(fetchCalls.some((c) => c.url.endsWith("/events") && c.body.type === "completed"), "completed event fired");
assert(fetchCalls.some((c) => c.url.endsWith("/events") && c.body.type === "results_viewed"), "results_viewed event fired");
assert(dataLayer.some((e) => e.event === "quiz_complete"), "GA4 quiz_complete fired");

// Add to cart
const addToCartBtn = container.querySelectorAll("button").find((b) => b.textContent === "Add to cart");
addToCartBtn.fire("click");
await sleep(20);
assert(fetchCalls.some((c) => c.url === "/cart/add.js" && c.body.items[0].id === 123 && c.body.items[0].properties._quiz_session === "sess_1"), "cart/add.js with line item properties");
assert(fetchCalls.some((c) => c.url === "/cart/update.js" && c.body.attributes._quiz_session === "sess_1"), "cart/update.js attribute set");
assert(fetchCalls.some((c) => c.url.endsWith("/events") && c.body.type === "add_to_cart"), "add_to_cart event fired");
assert(addToCartBtn.textContent === "✓ Added to cart", "add-to-cart success state");

console.log("\nsmoke test scenario 1 done — exit code:", process.exitCode ?? 0);

/* ==================================================================== */
/* Scenario 2: resume from localStorage + YMM static question + prefill  */
/* ==================================================================== */

const DEFINITION2 = {
  schemaVersion: 1,
  steps: [
    { id: "s_intro", type: "intro", title: "Vehicle fit finder", ctaLabel: "Go" },
    { id: "s_size", type: "question", questionId: "q_size", questionType: "single", title: "Cab size?", required: true, options: [{ id: "opt_reg", label: "Regular" }, { id: "opt_crew", label: "Crew" }] },
    { id: "s_ymm", type: "question", questionId: "q_ymm", questionType: "ymm", title: "Which {{q:q_size}} cab do you drive?", required: true, ymm: { source: "static", data: { years: [2020, 2021], makesByYear: { 2020: ["Ford"] }, modelsByYearMake: { "2020|Ford": ["F-150", "Ranger"] } }, prefillStorageKey: "ymm_prefill" } },
    { id: "s_lead", type: "lead", title: "Send results", askPhone: false, submitLabel: "Finish", skipLabel: "Skip, just show my results" },
  ],
  logic: [],
  endScreens: [{ id: "e_done", type: "results", title: "Your vehicle kit" }],
  settings: {
    progressStyle: "bar",
    allowBack: true,
    resumeDays: 7,
    capture: { mode: "gate_skip", emailRequired: true, klaviyo: {}, consentText: "consent", smsConsentText: "sms" },
    ga4: false,
    defaultEndScreenId: "e_done",
    variants: [],
  },
  theme: {},
};

const container2 = new FakeElement("div");
container2.dataset = { slug: "truck-quiz", shop: "scs.myshopify.com", theme: "dark", appUrl: "https://app.test" };
const head2 = new FakeElement("head");
const body2 = new FakeElement("body");
body2.append(container2);
const documentShim2 = { ...documentShim, head: head2, body: body2, querySelectorAll: (sel) => (sel === "[data-scs-quiz]" ? [container2] : body2.querySelectorAll(sel)) };

const popstateHandlers2 = [];
const historyStack2 = [];
const historyShim2 = {
  get state() { return historyStack2[historyStack2.length - 1] ?? null; },
  pushState: (s) => historyStack2.push(s),
  replaceState: (s) => { if (historyStack2.length === 0) historyStack2.push(s); else historyStack2[historyStack2.length - 1] = s; },
  back: () => {
    if (historyStack2.length < 2) return;
    historyStack2.pop();
    for (const fn of popstateHandlers2) fn({ state: historyStack2[historyStack2.length - 1] });
  },
};

const storageMap2 = new Map();
// Shopper answered q_size on a previous visit (session within resumeDays).
storageMap2.set("scs_quiz_session_truck-quiz", JSON.stringify({ sessionId: "sess_old", variantId: null, savedAt: Date.now() }));
storageMap2.set("ymm_prefill", JSON.stringify({ year: 2020, make: "Ford", model: "F-150" }));
const localStorageShim2 = {
  getItem: (k) => (storageMap2.has(k) ? storageMap2.get(k) : null),
  setItem: (k, v) => storageMap2.set(k, String(v)),
  removeItem: (k) => storageMap2.delete(k),
};

const fetchCalls2 = [];
const fetchShim2 = async (url, init = {}) => {
  const method = (init.method ?? "GET").toUpperCase();
  fetchCalls2.push({ method, url: String(url), body: init.body ? JSON.parse(init.body) : null });
  const respond = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });
  const u = String(url);
  if (method === "GET" && u.includes("/api/public/quizzes/")) {
    return respond(200, { quiz: { id: "quiz_2", slug: "truck-quiz", type: "quiz", placement: "page" }, variantId: null, definition: DEFINITION2 });
  }
  if (method === "POST" && u.endsWith("/api/public/sessions")) {
    // Server resumes with the stored answer for q_size.
    return respond(200, { sessionId: "sess_2", variantId: null, resumed: true, answers: [{ stepId: "s_size", questionId: "q_size", value: "opt_crew" }] });
  }
  if (method === "POST" && u.includes("/sessions/")) return respond(204, null);
  if (method === "POST" && u.endsWith("/complete")) {
    return respond(200, { endScreen: { id: "e_done", type: "results", title: "Your vehicle kit" }, products: [], whyPicked: [], resultsUrl: "https://app.test/r/sess_2" });
  }
  throw new Error(`unexpected fetch ${method} ${url}`);
};

const windowShim2 = {
  matchMedia: () => ({ matches: false }),
  location: { href: "http://localhost/truck", search: "", assign: () => {} },
  innerWidth: 800,
  setTimeout: (fn) => { fn(); return 0; },
  addEventListener: (type, fn) => { if (type === "popstate") popstateHandlers2.push(fn); },
};

const bundle2 = readFileSync(BUNDLE_URL, "utf8");
new Function("window", "document", "history", "localStorage", "fetch", "navigator", "location", "setTimeout",
  bundle2)(windowShim2, documentShim2, historyShim2, localStorageShim2, fetchShim2, {}, windowShim2.location, windowShim2.setTimeout);

await sleep(20);
const stepText2 = () => container2.querySelector(".scs-step-title")?.textContent ?? "";
assert(container2.querySelector(".scs-resume__text")?.textContent === "Pick up where you left off?", "resume banner shown: " + (container2.querySelector(".scs-resume__text")?.textContent ?? ""));
assert(fetchCalls2.some((c) => c.method === "POST" && c.body?.resumeSessionId === "sess_old"), "resumeSessionId passed on create");
assert(fetchCalls2.some((c) => c.url.endsWith("/events") && c.body.type === "resumed"), "resumed event fired");

container2.querySelector(".scs-resume__actions .scs-btn").fire("click");
await sleep(20);
assert(stepText2() === "Which Crew cab do you drive?", "resume target is the step after the last answer, piped: " + stepText2());

// YMM: static data + prefill from localStorage should auto-apply.
const selects = container2.querySelectorAll("select");
assert(selects.length === 3, "three YMM selects rendered");
await sleep(20);
assert(selects[0].value === "2020" && selects[1].value === "Ford" && selects[2].value === "F-150", `YMM prefill applied: ${selects[0].value}/${selects[1].value}/${selects[2].value}`);

// Next → answer captured with structured value; prefill key re-stored.
container2.querySelectorAll("button").find((b) => b.textContent === "Next").fire("click");
await sleep(20);
assert(fetchCalls2.some((c) => c.url.endsWith("/answers") && JSON.stringify(c.body.answer.value) === JSON.stringify({ year: 2020, make: "Ford", model: "F-150" })), "YMM answer captured with structured value");
assert(storageMap2.get("ymm_prefill") === JSON.stringify({ year: 2020, make: "Ford", model: "F-150" }), "YMM prefill stored back");
assert(stepText2() === "Send results", "lead step after YMM: " + stepText2());

// gate_skip: skip link present and works without capturing.
const skip = container2.querySelectorAll("button").find((b) => b.textContent.includes("Skip"));
assert(!!skip, "gate_skip skip link rendered");
skip.fire("click");
await sleep(20);
assert(stepText2() === "Your vehicle kit", "skip jumps to end screen: " + stepText2());
assert(fetchCalls2.some((c) => c.url.endsWith("/complete") && c.body.endScreenId === "e_done"), "complete called with default end screen");

console.log("\nsmoke test done — exit code:", process.exitCode ?? 0);
