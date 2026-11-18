# SCS Quiz Builder + Survey

One in-house Shopify custom app, two jobs, one engine and one data store
(spec: [`docs.md`](./docs.md)):

- **Quiz funnels** that recommend products and capture email/SMS
  (first use: Pet Suite).
- **Surveys** that replace Zigpoll: thank-you page post-purchase survey
  (HDYHAU), NPS/CSAT.

Built as **Option A** from the spec: Shopify custom app (SCS store only) with a
theme app extension for storefront embeds, a checkout UI extension for the
thank-you survey, an embedded React Router admin (App Bridge), and a Postgres
data model.

## Layout

```
app/                      React Router (framework mode) web app
  routes/api.public.*     Storefront public API (definitions, sessions, answers,
                          events, lead capture, complete, fitment, survey answers)
  routes/app.*             Embedded admin: quiz list, JSON editor + QA-gated
                          publish + versioning, analytics funnel, CSV export
  routes/webhooks.*       orders/create attribution + mandatory privacy webhooks
  routes/r.$sessionId     Shareable results page (results emails, abandoned-quiz)
  lib/                    quiz engine (logic + mapping), Klaviyo, PII crypto,
                          rate limits, fitment stand-in
  types/quiz.ts           Canonical definition/mapping schema (single source
                          of truth — extensions keep copies in sync)
extensions/
  scs-quiz-block/         Theme app extension + vanilla TS storefront runtime
                          (esbuild, no framework, <30KB gzipped budget)
  scs-thankyou-survey/    Checkout UI extension (Thank you + Order status survey)
prisma/                   Data model + seed (Pet Suite quiz, HDYHAU survey)
data/fitment.json         YMM fitment stand-in (real SCS feed plugs in later)
docs/contracts.md         API + schema contracts the pieces share
```

## Getting started

```bash
npm install
cp .env.example .env      # fill DATABASE_URL (+ PII_ENCRYPTION_KEY via
                          # openssl rand -base64 32)
npx prisma migrate dev    # create the schema
npm run db:seed           # Pet Suite quiz + HDYHAU survey (both DRAFT)
npm run dev               # `shopify app dev` — links/creates the app,
                          # serves the embedded admin + extensions
```

`shopify app dev` walks you through linking the app to the SCS dev org on
first run and fills in `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET` /
`SHOPIFY_APP_URL`.

The storefront runtime builds separately:

```bash
npm run build:runtime     # esbuild: extensions/scs-quiz-block/src → assets/quiz-runtime.js
```

## Ship order (from the spec §3)

1. ✅ **Storefront quiz runtime + Klaviyo capture + Postgres events** — the
   Pet Suite path. Drop the `SCS Quiz` app block on a page template, set the
   quiz slug, publish the quiz with the QA checklist.
2. ✅ **Thank-you survey extension** — configure the survey slug + app URL in
   the checkout editor, publish the `hdyhau` survey, then cancel Zigpoll
   after the 2-week parallel run.
3. 🚧 **Builder polish** — the MVP admin ships with a JSON editor +
   validation + versioning; the visual drag/reorder builder replaces it in
   the polish phase.

## Key behaviors

- **Partial capture**: every answer is POSTed the moment it's given; drop-offs
  and partial emails are never lost (spec §4.7).
- **Resume**: session id in localStorage, answers restored within
  `settings.resumeDays` (default 7).
- **Versioning**: every publish creates an immutable `quiz_version`; sessions
  record the version; one-click rollback. Draft edits never touch the live
  definition.
- **A/B**: 2 variants with percent split, sticky per anon id.
- **PII**: email/phone encrypted at rest (AES-256-GCM), stored additionally
  as hash for deletion/attribution; consent logged with text version + ip
  hash; privacy webhooks (`customers/redact`, `shop/redact`) delete data.
- **Klaviyo**: client subscribe (browser, public key) at the lead step;
  server-side events/properties (private key) for Started/Completed/Abandoned
  quiz + Completed survey. Legacy `ZigPoll_*` property names are supported
  via `answerProperties(..., legacyMap)`.
- **Attribution**: `_quiz_session` line item property at add-to-cart (primary)
  + hashed-email match within 14 days on `orders/create`; order metafields
  `scs_quiz.session_id` / `scs_quiz.quiz_id`.
- **Rate limits + CORS** on all public endpoints; the storefront runtime and
  checkout extension degrade silently when the backend is down (spec §5.11).

## Environment

See `.env.example`. Production needs `DATABASE_URL` (Neon/Vercel Postgres),
`PII_ENCRYPTION_KEY`, `KLAVIYO_PRIVATE_API_KEY`, and `APP_PUBLIC_BASE_URL`.

## Notes for QA (Gaurang/Adi)

- The seed definitions contain placeholder product IDs, Klaviyo list ids, and
  copy that MUST be reviewed for brand claims before publishing — the QA
  checklist in the admin gates every publish (spec §5.1).
- The old demo's step-1 headline used a banned fit claim; all Pet Suite copy
  is fresh here and needs review before reuse (spec §1).
- Fitment data is a stand-in (`data/fitment.json`); wire the real SCS YMM
  feed in `app/lib/fitment.ts` before launch.
