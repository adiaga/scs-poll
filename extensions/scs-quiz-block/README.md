# SCS Quiz Block — storefront runtime (theme app extension)

Shopify theme app extension for the SCS Quiz Builder. Merchants drop the
**SCS Quiz** app block on any template (e.g. a dedicated
`/pages/pet-quiz` page template); a dependency-free vanilla TypeScript
runtime mounts inside it and renders the full multi-step quiz.

**Performance budget: < 30 KB gzipped** (docs.md §4.7). Current build:
**~15.4 KB gzipped** (≈51% of budget).

## Files

```
shopify.extension.toml     theme app extension manifest (name + type = "theme")
blocks/quiz.liquid          app block (settings + container + script tag)
assets/quiz-runtime.js     built runtime (committed so the extension is
                           valid before the first build)
src/                       TypeScript sources (see Structure below)
build.mjs                  esbuild build script (also logs gzipped size)
tsconfig.json              local strict TS config for `tsc --noEmit`
test/smoke.mjs             fake-DOM smoke test against the built bundle
.shopifyignore             keeps src/test/tooling out of the deployed bundle
                           (theme app extensions may only ship assets/blocks/
                           snippets/locales at deploy time)
```

## Build / watch

```bash
npm run build:runtime     # node extensions/scs-quiz-block/build.mjs
npm run watch:runtime     # same with --watch (esbuild context.rebuild)
```

The script bundles `src/index.ts` → `assets/quiz-runtime.js`
(format `iife`, target `es2019`, minified, zero dependencies) and logs the
gzipped size after each build against the 30 KB budget.
`src/styles.css` is inlined into the bundle (esbuild `text` loader) so the
extension ships a single JS asset referenced once via
`{{ 'quiz-runtime.js' | asset_url | script_tag }}`.

Typecheck: `npx tsc --noEmit -p extensions/scs-quiz-block/tsconfig.json`
(strict mode, no `any`).

Smoke test (after a build):

```bash
node extensions/scs-quiz-block/test/smoke.mjs
```

## Mounting

Add the **SCS Quiz** app block in the theme editor (Apps section) to any
template, e.g. create a page template for `/pages/pet-quiz` and add the
block to it. Block settings:

| Setting     | What it does |
| ----------- | ------------ |
| Quiz slug   | Slug of the published quiz in SCS Quiz Builder (required — nothing renders without it) |
| Heading     | Optional `<h2>` above the quiz |
| Color theme | `light` / `dark` base palette; `definition.theme` colors override tokens at runtime |
| App URL     | Public base URL of the app (e.g. `https://quiz.example.com`). When set, the block passes it as `data-app-url` and sets `window.__SCS_QUIZ_APP_URL__`; blank → runtime falls back to the `DEFAULT_APP_URL` constant in `src/api.ts` |

The block renders:

```liquid
<div data-scs-quiz data-slug="..." data-theme="..."
     data-shop="{{ shop.permanent_domain }}" data-app-url="..."></div>
{{ 'quiz-runtime.js' | asset_url | script_tag }}
```

If the quiz is not live or the API is unreachable, the container stays
empty — the runtime never breaks the page. Set
`window.__SCS_QUIZ_DEBUG__ = true` for console diagnostics (the only
`console.*` in the bundle, debug-gated).

## Runtime behavior

- **Engine** (`src/engine.ts`): finds all `[data-scs-quiz]` containers
  (one engine per container), fetches
  `GET /api/public/quizzes/<slug>?shop=<domain>`, creates a session via
  `POST /api/public/sessions`, then runs one step per screen with slide/fade
  transitions (instant swap under `prefers-reduced-motion`).
- **Resume**: session id is stored in localStorage
  (`scs_quiz_session_<slug>`) and reused within `settings.resumeDays`;
  returning visitors get a "Pick up where you left off?" banner that jumps
  to the step after their last answered one.
- **Progress**: `bar` or `text` ("Step X of Y"), computed on the ACTIVE
  branch — the definition is replayed from the first step through the logic
  using recorded answers (default order for unanswered steps), with cycle
  guards.
- **Back**: back button on every step after the first, answers preserved
  and re-selectable; one `history.pushState` per step with `popstate`
  handling so the browser back button works (only when
  `settings.allowBack`).
- **Logic**: after each answer, rules whose `stepId` matches are evaluated
  in order (AND-ed conditions, first match wins) → `goto` step or `end`
  end screen; no match → next step in order. Operators: eq, neq, in, nin,
  contains, answered, unanswered, gt, lt.
- **Answer piping**: `{{q:<questionId>}}` in titles/help/whyPicked is
  replaced with the answer's display value (option label, list, or
  `2020 Ford F-150`).
- **Questions** (`src/questions.ts`): single (auto-advance), multi
  (min/max), image cards, dropdown, yes/no, text (multiline), email
  (client validation), phone (E.164-ish), nps (0–10), csat, stars, ymm
  (cascading Year→Make→Model, `static` inline data or `api` fitment
  endpoints, localStorage prefill). "Other" renders a pinned-last option
  with a free-text field; `randomizeOptions` shuffles stably per session
  with "None"/"Other" pinned last. All targets ≥ 44px, semantic
  radio/checkbox groups, works at 320px.
- **Capture** (`src/lead.ts`): modes `gate` (must complete), `gate_skip`
  (skip link), `soft` (form embedded on the end screen), `off`. Email
  required per `settings.capture.emailRequired`; optional phone; SMS
  checkbox unchecked by default with `smsConsentText` revealed only when
  ticked. Submit → `POST /api/public/sessions/:id/lead`, then Klaviyo
  client subscribe (`a.klaviyo.com/client/subscriptions/?company_id=…`)
  best-effort, then `email_captured`/`sms_captured` events.
- **Results** (`src/results.ts`): `POST /api/public/sessions/:id/complete`
  → primary product + alternates (image, title, price, compare-at
  strikethrough, rating), whyPicked list, discount code with copy button
  (`discount_copied`), copyable results URL. "Add to cart" posts
  `/cart/add.js` with line item properties `_quiz_id` / `_quiz_session`
  and sets a `_quiz_session` cart attribute via `/cart/update.js`.
  Other end screens: thankyou, reward (admin HTML + code), redirect.
- **Events + partial capture** (`src/analytics.ts`): every answer is
  POSTed immediately to `POST /api/public/sessions/:id/answers`
  (fire-and-forget, queued in localStorage on failure and retried on next
  load). Events (`view_step`, `back`, `results_viewed`, `add_to_cart`,
  `discount_copied`, `completed`, `email_captured`, `sms_captured`,
  `resumed`) go to `POST /api/public/sessions/:id/events`. GA4 pushes
  `quiz_start`, `quiz_step`, `quiz_email`, `quiz_complete` to
  `window.dataLayer` when `settings.ga4` is on.
- **A11y** (WCAG 2.1 AA): fieldset/legend groups, `aria-labelledby`
  headings, focus moves to each new question heading, `aria-live="polite"`
  region announces step + progress, errors tied to inputs via
  `aria-describedby`, visible `:focus-visible` rings, ≥ 4.5:1 palette, no
  time limits.

## How mapping/results flow works

The storefront runtime never sees `mapping_json`. The client only decides
WHICH end screen to show — either a logic rule with
`action: { type: "end", endScreenId }` or, when steps run out,
`settings.defaultEndScreenId` — and calls
`POST /api/public/sessions/:id/complete { "endScreenId": "..." }`.
The server evaluates the mapping (`mode: "rules"` first-match or
`mode: "scoring"` top-N by option scores), fetches live product data via
the Admin API, records the recommendation + `completed` event, fires the
Klaviyo "Completed SCS Quiz" server-side event, and returns
`QuizResultsResponse` (end screen, products, whyPicked, discountCode,
resultsUrl). If the call fails, the runtime renders the end screen from
the local definition with a "results temporarily unavailable" note —
answers were already saved via partial capture, so a refresh recovers
them.

## Source structure

```
src/types.ts       copy of app/types/quiz.ts (keep in sync) + runtime-only payload types
src/globals.d.ts   ambient: *.css string import, window hooks, dataLayer
src/api.ts         public API client + Klaviyo client subscribe (all best-effort)
src/storage.ts     localStorage: anon id, session pointer, sticky variant, outbox
src/analytics.ts   session events (outbox-queued) + GA4 dataLayer pushes
src/ui.ts          DOM helper h(), styles/theme injection, a11y + clipboard utils
src/questions.ts   per-questionType renderers + piping display values
src/lead.ts        email/phone/SMS capture form
src/results.ts     end screens, product cards, add-to-cart, discount/results URL
src/engine.ts      step loop, session bootstrap, resume, logic, progress, history
src/index.ts       entry: mount all containers, retry outbox
src/styles.css     hand-written mobile-first styles (CSS vars, sticky Next)
```
