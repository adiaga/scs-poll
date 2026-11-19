# SCS Post-Purchase Survey — checkout UI extension

Post-purchase survey ("HDYHAU" style) rendered by the SCS Quiz Builder app on
the **Thank you page** and the **Order status page**. Merchants configure the
survey from the checkout & accounts editor; no theme edits, no code changes.

Bundled by the Shopify CLI from source (`shopify app dev` / `shopify app
deploy`). API version **2026-10**.

## Files

| File | Purpose |
| --- | --- |
| `shopify.extension.toml` | Manifest: both targets, settings, `network_access` capability |
| `src/Checkout.tsx` | Entry for `purchase.thank-you.block.render` |
| `src/OrderStatus.tsx` | Entry for `customer-account.order-status.block.render` |
| `src/SurveyForm.tsx` | Shared survey UI + logic (one question at a time, partial capture, targeting gate) |
| `src/api.ts` | Narrow typed views of the `shopify` runtime global |
| `src/useSignal.ts` | Re-render hook for runtime signals (`orderConfirmation`, `order`, settings) |
| `src/surveyClient.ts` | Backend calls (`POST /api/public/survey/token`, `GET /api/public/surveys/:slug`, `POST /api/public/survey/answers`) |
| `src/targeting.ts` | Survey targeting evaluation (docs.md §6) |
| `src/choices.ts` | Stable option shuffling + "Other" pinning |
| `src/types.ts` | Survey types (copied from `app/types/quiz.ts` — keep in sync) |

## Where it renders (targets)

- **Thank you page:** `purchase.thank-you.block.render`. Block target;
  merchants position it in the checkout & accounts editor. `default_placement
  = "ORDER_STATUS1"` (top of the Thank you content — merchants can move it).
- **Order status page:** `customer-account.order-status.block.render`.

  > **Important:** the Order status page is no longer a *checkout* extension
  > target. `purchase.order-status.block.render` has been removed from the
  > current checkout UI extension API; Shopify moved that surface to
  > customer account UI extensions. This mirrors Shopify's official
  > post-checkout survey example
  > ([Shopify/example-checkout--order-status--preact](https://github.com/Shopify/example-checkout--order-status--preact)).
  > The Order status target only renders for signed-in customers using the
  > new customer accounts; guest order-status visits are not extensible
  > today.

Each target gets its own module (`[[extensions.targeting]]` with a separate
`module`), as required when an extension defines multiple targets.

## Merchant configuration (checkout & accounts editor)

In Shopify admin: **Settings → Checkout → Customize → Thank you page (or
Order status page)** → add the **SCS Post-Purchase Survey** app block, then:

| Setting | Type | Meaning |
| --- | --- | --- |
| `survey_slug` | single line text | Slug of the published survey (e.g. `hdyhau`). Falls back to `hdyhau` when empty. |
| `app_url` | single line text | Base URL of the SCS Quiz Builder backend (e.g. `https://scs-quiz.example.com`). |

All settings are optional; the extension always renders safely without them.

## How the app URL is resolved

Precedence (first non-empty wins):

1. the `app_url` setting from the checkout editor, then
2. the build-time constant `process.env.APP_PUBLIC_BASE_URL` (baked by the
   Shopify CLI's esbuild `define`, guarded with a `typeof process` check so
   the sandbox never throws when it is absent), then
3. empty → the extension renders nothing.

## Data flow

```
Thank you page                SCS backend                     Klaviyo
--------------                -----------                     -------
shopify.orderConfirmation
  .order.id  (gid)
shopify.shop.myshopifyDomain
        │
        ├──▶ GET /api/public/surveys/<slug>?shop=<domain>
        │     { survey: SurveyDefinition }   (live only; 404 when not live)
        │
        ├──▶ POST /api/public/survey/token          (in parallel, once
        │     { shop, quizSlug, orderId }            orderId is known)
        │     { token }  ← HMAC_SHA256(SHOPIFY_API_SECRET,
        │                     "<shop>|<quizSlug>|<orderId>")  (docs.md §5.11)
        │
        ▼
targeting check (docs.md §6) against isFirstOrder + order total
  not matched → render nothing; signals pending → keep waiting
        │
        ▼
render one question at a time ("Question 1 of 2")
        │
        │  after EVERY answer (partial capture):
        ▼
POST /api/public/survey/answers
  { shop, quizSlug, orderId, token, questionId, stepId, answer, orderTotal }
        │
        ├─ verifies the signed token (400 when missing/invalid)
        ├─ creates/finds the session for (quizSlug, orderId)
        ├─ records the answer (drop-off analytics)
        └─ last required question → fires "Completed SCS Survey" ──────▶ profile
        │
        ▼
after the last answer → thank-you state (definition.thankYouText)
```

- The **token** is fetched once per render (in parallel with the definition
  fetch, after `orderId` is known) and reused for every answer submission.
  The endpoint is rate-limited and returns 404 when the order does not
  exist in that shop; any token failure → the extension renders nothing,
  exactly like a definition-fetch failure.
- `orderId` is the order GID from the order API
  (`shopify.orderConfirmation.value.order.id` on the Thank you target,
  `shopify.order.value.id` on the Order status target).
- `orderTotal` is the order total as a decimal string (`cost.totalAmount`),
  or omitted when unavailable.
- Answer encoding (`answer.value`): single / yesno / NPS / dropdown → the
  option id string; multi → array of option ids; text → the typed text.
  "Other" answers use the pseudo-option id `__other__` (always pinned last,
  never randomized) with the free text in `answer.otherText`.
- The extension fires **no** other events. The backend owns session
  creation, dedupe and all Klaviyo side effects (docs.md §5.6).
- Every network failure (including token fetch/verification), non-live
  survey, targeting mismatch, invalid payload or missing configuration →
  the extension renders **nothing**. It never blocks or breaks the page,
  and it logs no personal data (errors carry a status code only).

## Survey targeting (docs.md §6)

`SurveyDefinition.targeting` optionally restricts who sees the survey. The
extension evaluates it **after** the definition is fetched, against the
resolved runtime signals — never against the undefined-on-first-render
values — so the survey never flashes before targeting is known:

| Rule | Signal | Semantics |
| --- | --- | --- |
| `firstOrderOnly` | `shopify.orderConfirmation.isFirstOrder` | Render only when `isFirstOrder === true`. |
| `returningOnly` | `shopify.orderConfirmation.isFirstOrder` | Render only when `isFirstOrder === false`. |
| `minOrderTotal` | `shopify.cost.totalAmount` (decimal number comparison) | Render only when the order total ≥ `minOrderTotal`. |
| `maxOrderTotal` | `shopify.cost.totalAmount` (decimal number comparison) | Render only when the order total ≤ `maxOrderTotal`. |

- **Not matched → render null**, same as survey-unavailable.
- While a bound is set but the order total has not resolved yet, the survey
  stays in the existing "waiting" phase (renders nothing) until the cost
  signal lands.
- **Order status caveat:** the first-order signal is only available on the
  Thank you target (`shopify.orderConfirmation`). On the Order status
  target (`shopify.order`) it does not exist, so `firstOrderOnly` /
  `returningOnly` are **ignored** there and only the order-total bounds
  apply. A first-order-only survey therefore never renders on the Order
  status page.
- **Product-level targeting is deferred** until the line-items surface is
  verified in a live checkout; the current contract carries no
  product/tag rules.

## One survey per order

- After the last answer, the extension writes a completion flag to its
  extension storage: `scs-survey-done:<slug>:<orderId>`. On later visits it
  reads the flag first and hides itself.
- **Limitation:** extension storage is `localStorage`-backed, scoped to the
  extension, and session-scoped — it is cleared when the buyer starts a new
  checkout and persistence is not guaranteed. The authoritative
  one-survey-per-order guard is the backend: `POST /api/public/survey/answers`
  creates/uses the session for `(quizSlug, orderId)` and rejects/ignores
  duplicate completions (planned 409 behaviour — backend task).

## Question types

| `questionType` | Rendered as |
| --- | --- |
| `single` / `radio` / `dropdown` / `image` | `s-choice-list` (single, auto-advance on pick) |
| `multi` | `s-choice-list multiple` + Continue button |
| `text` (+ `multiline`) | `s-text-field` / `s-text-area` + Continue button |
| `yesno` | `s-choice-list` (Yes/No) |
| `nps` | `s-choice-list variant="inline"` (0–10) |
| `csat` / `stars` | `s-choice-list` (1–5) |
| `email` / `phone` / anything else | text field fallback (never crashes on future types) |

- `otherOption` adds a pinned-last "Other" choice that reveals a free-text
  field; its text is submitted as `answer.otherText`.
- `randomizeOptions` shuffles choices with a PRNG seeded by
  `hash(orderId + stepId)` — stable per order, so a reload shows the same
  order — with "Other" always pinned last.

## Accessibility

- One labelled control group per question: the question title is the field
  label (`labelAccessibilityVisibility="exclusive"` keeps it announced for
  screen readers without visual duplication next to the heading).
- Question changes are announced: the progress line lives in an
  `info`-toned `s-banner`, which Polaris marks as an informative live region.
- Native radio/checkbox/field semantics from the Polaris web components —
  full keyboard path with no custom key handling.

## Development

```sh
# From the repo root (the extension is an npm workspace):
npm install            # installs preact + @shopify/ui-extensions at the root

shopify app dev        # dev server; place a test order on the dev store
shopify app deploy     # production deploy (bundle limit: 64 KB)
```

- **Do not** run `npm install` inside this folder — deps resolve through the
  root workspace.
- Type-check in isolation with:
  `npx tsc -p extensions/scs-thankyou-survey --noEmit`.
- **Root typecheck note:** the repo-root `tsconfig.json` includes
  `**/*.tsx` with a React JSX configuration, which cannot type-check this
  Preact-surface extension. The root config needs
  `"exclude": ["extensions/scs-thankyou-survey"]` (or scoping its `include`
  to the app) — one line, intentionally left for the app-side owner to apply.
- **Network access:** the capability is declared in
  `shopify.extension.toml` (`network_access = true`). Before first deploy,
  enable it once in the [Dev Dashboard](https://dev.shopify.com/dashboard)
  (Apps → Settings → Access requests → Enable network access; auto-approved).
  The backend must answer extension requests with
  `Access-Control-Allow-Origin: *`
  (see [network access docs](https://shopify.dev/docs/apps/build/checkout/capabilities#network-access)).
- Placements can be previewed during development with
  `?placement-reference=ORDER_STATUS2` style URL parameters.
