# SCS Quiz Builder — implementation contracts

Shared source of truth for the storefront runtime, checkout extension and web app.

- Canonical TypeScript types: `app/types/quiz.ts` (copy into each extension's `src/types.ts`; keep in sync).
- Spec: `docs.md`.

## Public storefront API (no admin auth, CORS: `*` for GET, store-origin POST)

All public routes are prefixed `/api/public`. Rate limits apply (per IP + per session). Responses are JSON.

### `GET /api/public/quizzes/:slug?shop=<myshop>.myshopify.com`
Returns the LIVE (published) quiz definition. Never contains `mapping` (mapping is evaluated server-side).

```json
{
  "quiz": { "id": "...", "slug": "pet-suite", "type": "quiz", "placement": "page" },
  "variantId": "v_a",           // null = no A/B
  "definition": { ... QuizDefinition }
}
```
`Cache-Control: public, max-age=60`. If quiz is not live → 404.

A/B variants: the definition contains `settings.variants`. The client should pass its sticky `variantId` (localStorage) when creating the session; the server assigns one if absent.

### `POST /api/public/sessions`
```json
// request
{ "quizSlug": "pet-suite", "shop": "scs.myshopify.com", "anonId": "<uuid from localStorage>",
  "context": { "utmSource": "...", "utmMedium": "...", "utmCampaign": "...", "utmContent": "...",
               "referrer": "...", "landingUrl": "...", "klaviyoProfileId": "...",
               "shopifyCustomerId": "...", "orderId": "...", "device": "mobile|desktop|tablet" },
  "resumeSessionId": "<sessionId from localStorage, if resuming>" }
// response 200
{ "sessionId": "<uuid>", "variantId": "v_a", "resumed": false,
  "answers": [ { "stepId": "...", "questionId": "...", "value": ... } ] }  // answers only when resumed
```
The server fires Klaviyo "Started SCS Quiz" (if configured) and logs a `quiz_view`/resumed event.

### `POST /api/public/sessions/:id/answers`
Partial capture — called immediately after every answer.
```json
{ "stepId": "...", "questionId": "...", "answer": { "value": "opt_small" },
  "timeOnStepMs": 4200, "variantId": "v_a" }
```
→ `204 No Content`.

### `POST /api/public/sessions/:id/events`
```json
{ "type": "view_step | back | results_viewed | add_to_cart | discount_copied | completed",
  "stepId": "...", "clientTs": 1760000000000 }
```
→ `204 No Content`. Fire-and-forget.

### `POST /api/public/sessions/:id/lead`
Called in addition to the Klaviyo client-side subscribe call.
```json
{ "stepId": "...", "email": "a@b.com", "phone": "+13334445555", "smsOptIn": false,
  "consentTextVersion": "v1" }
```
→ `204`. Server: validates formats, encrypts+stores PII, writes consent_log rows (email and/or sms), hashes IP, fires Klaviyo server-side events/properties.

### `POST /api/public/sessions/:id/complete`
Called when the respondent reaches the end screen.
```json
{ "endScreenId": "results_main" }
// response
{ "endScreen": { ... EndScreen }, "products": [ ... ResultsProduct ],
  "whyPicked": ["..."], "discountCode": "PET10",
  "resultsUrl": "https://<app-domain>/r/<sessionId>" }
```
Server: evaluates mapping (rules/scoring), fetches live product data via Admin API, records `recommendation` + `completed`, fires Klaviyo "Completed SCS Quiz".

### YMM fitment (questionType `ymm`, `ymm.source === "api"`)
- `GET /api/public/fitment/years` → `{ "years": [2026, 2025, ...] }`
- `GET /api/public/fitment/makes?year=2021` → `{ "makes": ["Ford", ...] }`
- `GET /api/public/fitment/models?year=2021&make=Ford` → `{ "models": ["F-150", ...] }`
Backed by the SCS fitment feed (wiring the real feed is a separate task; a static seed file stands in during dev).

### Survey responses from the checkout extension

**Submit tokens (docs.md §5.11 — signed request tokens):** the extension first
exchanges the order for a short HMAC token; every answer submit must carry it.

`POST /api/public/survey/token`
```json
{ "shop": "scs.myshopify.com", "quizSlug": "hdyhau", "orderId": "gid://shopify/Order/123" }
// 200 { "token": "<hmac>" }   404 if the order does not exist in that shop
```
The server verifies the order via the Admin API and returns
`HMAC_SHA256(SHOPIFY_API_SECRET, "<shop>|<quizSlug>|<orderId>")` (base64url).

`POST /api/public/survey/answers` — one call per question (partial capture).
```json
{ "shop": "scs.myshopify.com", "quizSlug": "hdyhau", "orderId": "gid://shopify/Order/123",
  "token": "<hmac from /survey/token>",
  "questionId": "channel", "stepId": "q1", "answer": { "value": ["tiktok"], "otherText": "..." },
  "orderTotal": "129.00" }
```
→ `204`. Creates/finds the session for (quizSlug, orderId) and records the
answer. Also fires Klaviyo "Completed SCS Survey" on the last required
question. `400` when the token is missing or invalid.

**Survey targeting (docs.md §6):** `SurveyDefinition.targeting` optionally
restricts when the survey renders on the thank-you page:
```json
{ "firstOrderOnly": false, "returningOnly": false,
  "minOrderTotal": 0, "maxOrderTotal": null }
```
The extension evaluates it against `shopify.orderConfirmation.isFirstOrder`
and `shopify.cost.totalAmount`, and stays hidden when not matched.
(Product-level targeting is deferred until the line-items surface is
verified in a live checkout.)

`GET /api/public/surveys/:slug?shop=...` → `{ "survey": { ... SurveyDefinition } }`
(live survey definition for the checkout extension; same caching as quizzes).

## Theme app extension (storefront runtime)

Directory: `extensions/scs-quiz-block` (theme extension, handled by Shopify CLI).

- `blocks/quiz.liquid` — app block; merchant drops it on any template. Settings: quiz slug, shop domain is implicit. Renders `<div data-scs-quiz data-slug="...">` and the runtime script.
- App embed for full-page not needed in MVP: the same app block on a page template serves full-page mode.
- `assets/quiz-runtime.js` — built by `npm run build:runtime` (esbuild, bundle + minify, IIFE, no framework). Target: **< 30 KB gzipped**.
- Source in `extensions/scs-quiz-block/src/`, types copy at `src/types.ts`.

Runtime behavior (docs.md §4): one question per screen, transitions respecting `prefers-reduced-motion`, progress bar computed on the active branch, back button + browser history, answer piping `{{q:<questionId>}}`, min 44px targets, 320px width, full keyboard path + aria-live, lazy media, localStorage resume, partial capture, GA4 dataLayer events, Klaviyo client subscribe on lead step, add-to-cart via `/cart/add.js` with `_quiz_id`/`_quiz_session` line item properties.

## Checkout UI extension (thank-you / order status survey)

Directory: `extensions/scs-thankyou-survey` (UI extension).

> Verified Nov 2026 against the 2026-10 checkout extension API: extensions
> are Preact function components against a global `shopify` object (the old
> `reactExtension()`/`useOrder()`/`useSettings()` React-hook API is frozen at
> 2025-07 and can no longer be deployed). Also, `purchase.order-status.block.render`
> no longer exists — the Order status surface moved to customer account UI
> extensions (`customer-account.order-status.block.render`, signed-in
> customers on new customer accounts only).

- Targets: `purchase.thank-you.block.render` + `customer-account.order-status.block.render`.
- Settings (checkout & accounts editor): survey slug (default `hdyhau`), app URL.
- Fetches `GET <app-url>/api/public/surveys/:slug?shop=<myshopifyDomain>` and
  submits each answer to `POST <app-url>/api/public/survey/answers` with the
  order gid from `shopify.orderConfirmation.value.order.id` (thank-you) /
  `shopify.order` (order status).
- Requires the `network_access` capability (approved once in Dev Dashboard);
  the backend answers with `Access-Control-Allow-Origin: *` (it does).
- Renders: 2-3 questions max, progress banner, choice list / text field /
  NPS per question type, "Other" free text, thank-you state. Accessible.
- If the API is unreachable, the extension hides itself (never blocks the page).

## Environment variables (web app)

```
DATABASE_URL=postgres://...            # Neon/Vercel Postgres
SHOPIFY_API_KEY=                       # from `shopify app config link` / dev
SHOPIFY_API_SECRET=
SHOPIFY_APP_URL=
SCOPES=read_products,read_orders,write_orders,read_customers,write_customers
KLAVIYO_PRIVATE_API_KEY=               # server-side events/properties
APP_PUBLIC_BASE_URL=                   # used for resultsUrl
```
