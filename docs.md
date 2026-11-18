SCS Quiz Builder + Survey spec (DRAFT v0.1)


Status: draft for Arny's review. Nothing gets built until Arny signs off. All dev work runs through Arny with QA built in (Gaurang and Adi).

Prepared: Nov 18, 2026. Lives under the Shopify Apps Audit (86bd4g4fd), Zigpoll replacement subtask (86bd4h3b0). Part of the SCS App Suite.



0. What this is


One in-house tool, two jobs, one engine and one data store:

Quiz funnels that recommend products and capture email/SMS. First use: the Pet Suite quiz funnel (Nov 16 SCS Leadership Weekly: Pet Suite goes quiz funnel + email, no paid ads; Arny owns it, quoted "within one day").
Surveys that replace Zigpoll: thank-you page post-purchase survey ("which channel led you to purchase", "what made you buy today"), on-site polls, exit intent, NPS/CSAT.


Why one tool: a quiz and a survey are the same object (ordered questions, logic, a respondent, answers, an end screen). Only the placement and the end screen differ (product results vs thank-you/reward). Building both on one engine means one builder, one analytics model, one Klaviyo integration.



Keep as is: Klaviyo stays (cannot be replaced). Alia stays for popups and list growth.



1. Context gathered


Zigpoll at SCS today (from 86bd4h3b0, sources noted there)

One main "Post Purchase Survey", confirmed running on the Thank you page (Arny, Nov 17). Order status page and email/SMS surveys unverified.
Questions (Viktor's pull, Jun 12 2026, ~11.5K responses): channel that led to purchase (checkbox), what made you buy today (open text), when did you first discover us, was the store difficult to use (yes/no) + how can we improve (follow-up), most memorable content (open text), vehicle use (short answer).
Known drop-off: slot 2 is the last spot with real volume; Q6 got 0 responses for 3 weeks as of Aug 25 (Viktor). So per-question drop-off is a must-have, and post-purchase surveys should stay at 2 to 3 questions.
Data: Zigpoll dashboard; Viktor reads via the Zigpoll API; Viktor pushed ZigPoll_Buy_Reason, ZigPoll_Memorable_Content, ZigPoll_Buy_Date, Snippet_Source_ZigPoll to Klaviyo profiles himself (Jun 11).
Cost: Shopify paid app subscriptions screenshot (Arny, Nov 17) shows Zigpoll at $198/mo. Note: the public App Store tiers are Free, $39, $129, $399 per month (apps.shopify.com/zigpoll, checked Nov 18), so $198 does not match a listed tier. Confirm the plan in Shopify Settings > Billing.
Fairing Post Purchase Surveys is also installed (activity "yesterday" in the Nov 17 audit) but is not on the paid subscriptions list. Check whether it still shows a survey so buyers do not see two.


Old "SCS Quiz Builder" (86ba8d07y, cancelled; created by Grant, assigned to Arny)

Multi-step flow with integrated video walkthrough and animations. Figma: SCS Web (Active) node 7394-2. Demo: scs-ymm-quiz-demo.netlify.app (3 steps, gift offer banner, trust badges).
Subtask "Create Quiz Videos" (86bah45re), Luke, still "to do". Reuse for video steps.
Brand flag: the demo's step 1 headline uses a banned fit claim. It must be reworded before any reuse.


Gaurang's spec list: I searched ClickUp (quiz, quiz builder, spec list, SCS App Suite, Gaurang's tasks) and SCS Drive (quiz, Gaurang, App Suite). I did not find a spec or feature list from Gaurang that lists a quiz builder. The closest match is 86bd4h3b0 itself (assigned to Gaurang and Adi, Part A Zigpoll parity + Part B SCS Plus). This spec is written to slot into that task's Part A/B structure. Arny: please share the link if the list lives elsewhere (Slack, Figma, a doc).



2. Benchmarks researched (sources and dates)


Tool

What it is

Pricing seen (source, checked Nov 18 2026)

Features worth copying

Heyflow (key benchmark per Arny)

No-code funnel/quiz builder (Hamburg)

Lead gen plans: Starter EUR 19, Growth EUR 89, Scale EUR 239 per month, Enterprise from EUR 1,100/mo. Monthly or yearly toggle; yearly billed annually in advance, "save up to 34%". E-commerce plans: Prime EUR 199/mo (25k visitors, 10 quiz funnels, Klaviyo/Shopify/Stripe suite), Custom on request (yearly "save up to 51%"). Response caps: 50 / 250 / 1,000 / 5,000+ per month. Source: heyflow.com/pricing

AI prompt-to-funnel, design import from screenshot or website, 40+ mobile blocks (calculators, payments, booking), map view for logic, A/B tests with custom split, page-level drop-off by device, industry benchmarks, PageSpeed 90+, "300ms mobile load speed", partial submission capture, carrier phone validation + SMS OTP, TrustedForm + Jornaya consent certificates, server-side tracking (Meta CAPI, TikTok, Bing), GA4/GTM/Hotjar/Clarity, Stripe/Solidgate payments, MCP access. Source: heyflow.com homepage

Octane AI

Shopify product quiz

Basic $50/mo (400 credits, 2 quizzes), Plus $200/mo (2,200 credits, unlimited quizzes, A/B), Enterprise from $500/mo. 1 credit = 1 quiz start. Source: octaneai.com/pricing, apps.shopify.com/octane-ai-quiz-personalization

Klaviyo + Shopify sync, metafields on results pages, paths view, funnel by page, answers table, filter people by answers, quiz JS events, shareable results page

RevenueHunt

Shopify product quiz

Free (100 responses), $39 (500), $99 (1,000), $199 (2,500), Unlimited from $299/mo. Source: revenuehunt.com/pricing, docs.revenuehunt.com

Conditional logic, CSV lead export, GA4/Meta pixel, webhooks, result emails, Klaviyo, AI copilot that builds from the catalog

VQB (Visual Quiz Builder)

Shopify product quiz

Free, $30, $50, $100/mo with per-session overage. Source: apps.shopify.com/product-recommendation-quiz

A/B testing, recommendation performance, Klaviyo recommendation emails

Zigpoll

Surveys

Free, $39, $129, $399/mo (50 / 200 / 600 / unlimited responses). Source: apps.shopify.com/zigpoll

Thank-you + order status surveys, exit intent, product page, email/SMS/POS, HDYHAU revenue and AOV by channel, AI themes, Klaviyo/Flow/Sheets sync, API + MCP

Fairing

Post-purchase surveys

Free to 200 orders, $49 (201-500), $99 (501-1k), $149 (1,001-5k orders). Source: apps.shopify.com/fairing

LTV by answer, NPS, smart targeting (new vs returning, product, geo), Triple Whale, Shopify Analytics integration

KnoCommerce

Post-purchase surveys

$19 / $119 / $299 per month. Source: apps.shopify.com/knocommerce

Benchmarks, audiences, survey actions, attribution models, REST API

Typeform, Jebbit, Interact

General forms / quizzes

Not priced here (not checked this pass)

One question per screen, logic jumps, hidden fields (UTMs), partial responses, outcome quizzes

Klaviyo forms

Signup forms

Included in Klaviyo

Already used for consent capture; our quiz reuses Klaviyo's client subscribe API, so consent records live in Klaviyo



Takeaways for SCS:

Every serious tool has: one question per screen, branching, per-step drop-off, partial capture, Klaviyo sync, A/B, CSV export.
Product quiz apps price by quiz starts or responses; survey apps price by responses or orders. Ours has no caps.
Heyflow's edge is speed (300ms mobile load claim), AI generation and lead-quality features (phone validation, OTP, consent certificates). We copy speed and partial capture in MVP; AI generation and OTP are phase 2.


3. Architecture options


Option A (recommended): SCS App Suite custom app
Shopify custom app (installed only on the SCS store) with:

Theme app extension: app block + app embed for full page, section, popup and inline poll embeds. No theme code edits; the block can be dropped on any template.
Checkout UI extension on the Thank you page and Order status page for the post-purchase survey (the only supported method since Shopify retired script pages; see 86bd4h3b0).
Embedded admin (Shopify App Bridge) for the builder and reports, so staff log in with Shopify.
Backend on Vercel (serverless functions) + Postgres (Vercel Postgres or Neon) for definitions, sessions, answers, events.
Storefront runtime: a small vanilla TypeScript/Preact bundle (target under 30 KB gzipped), loaded only where a quiz/survey block exists. Quiz definition served as cached JSON from the edge.
Integrations: Klaviyo (client subscribe API from the browser with the public key; server-side events and profile updates with the private key), Shopify Admin API (metafields, tags, orders webhook), Shopify privacy webhooks.
Pros: one engine for quizzes and surveys, thank-you page support, our own data, no response caps, reusable across stores. Cons: hosting to maintain, app scopes to manage.


Option B: theme-section-only MVP
Liquid section + JS, quiz content in Shopify metaobjects, Klaviyo client API for capture, events to Klaviyo only (no own database).
Pros: fastest to ship Pet Suite (about 1 to 2 days with AI). Cons: cannot run on the Thank you page (needs a checkout UI extension), so it cannot replace Zigpoll; analytics limited to what Klaviyo/GA4 hold; no per-question drop-off store.


Recommendation: build Option A, but ship in this order so Pet Suite is not held up: (1) storefront quiz runtime + Klaviyo capture + Postgres events (Pet Suite live), (2) thank-you survey extension (Zigpoll off), (3) builder admin polish and reports. If Pet Suite must go live in under 2 days, Option B for Pet Suite is acceptable as a stopgap, with its content later imported into Option A.



4. FRONT END (customer-facing)


4.1 Flow and layout
One question per screen (multi-step), with smooth transitions (respect prefers-reduced-motion).
Progress bar (percent or "Step 2 of 5"); computed on the active branch, not total questions.
Back button on every step after the first; answers preserved. Browser back works (history state per step).
Intro screen (optional): headline, subhead, image/video, offer banner (example from the demo: gift offer), trust badges (30-day money back, 3-year warranty, 24/7 support; confirm current claims before reuse).
Per-step media: image, looping video, or Luke's walkthrough clip (86bah45re). Lazy-loaded, poster image first.
Mobile-first: thumb-reachable buttons, 44px min tap targets, sticky Next button, no horizontal scroll, works at 320px width.


4.2 Question types
Type

MVP

Notes

Single choice (buttons)

Y

auto-advance optional

Multi choice (checkbox)

Y

min/max selections

Image choice (cards)

Y

Pet Suite: dog size, pet type

Dropdown

Y

long lists

Yes/No

Y

survey

Short / long text

Y

"what made you buy today"

"Other" with free text

Y

survey channel question

Email capture

Y

validated

Phone capture (SMS)

Y

E.164 format check

Vehicle YMM picker

Y

Year > Make > Model (> trim/seat config if needed) from SCS fitment data; reuse the existing YMM selector source (the Elevate YMM Lite test, 86bb70x8g, is a reference). Pre-fills from a stored vehicle if the shopper already picked one. Never shows fit claims; copy says "made for your [vehicle]" style wording approved by brand.

NPS (0-10), CSAT, star rating

Y

survey

Slider / numeric

Phase 2



Ranking, matrix, file upload, date

Phase 2



Calculator / payment / booking blocks (Heyflow style)

Phase 2+

only if a use case appears



4.3 Logic
Branching: show/skip question or jump to step based on any earlier answer (equals, includes, not, greater than, answered/unanswered).
Answer piping: reuse an earlier answer in copy ("Is this for your 2021 F-150?").
Hidden fields: UTM source/medium/campaign/content, referrer, landing page, Klaviyo _kx id, Shopify customer id if logged in, order id (surveys).
Randomize option order (survey bias control), with "Other"/"None" pinned last.
End logic: route to a results screen, a thank-you screen, a reward screen or a redirect URL.


4.4 Email/SMS capture gate
Placement options per quiz: (a) before results (gate), (b) before results with "Skip, just show my results" link, (c) on the results page (soft ask), (d) off.
Fields: email, optional phone, SMS checkbox unchecked by default.
Consent text editable per quiz, defaults: email marketing consent line + required TCPA SMS disclosure (message frequency, rates, STOP/HELP, link to terms and privacy). SMS consent only when the box is ticked.
Calls Klaviyo client subscribe API (POST /client/subscriptions, public key, email and/or SMS marketing channels, list id per quiz). Klaviyo stores the consent record. We also log consent locally (text version shown, timestamp, IP hash, channel).
Validation: email syntax + MX check server-side (phase 2: typo suggestion "gmial.com"); phone format check. Heyflow-style carrier validation and SMS OTP are phase 2.


4.5 Results page (quiz)
1 primary recommendation + up to 2 to 3 alternates, rendered as live Shopify product cards (image, title, price, compare-at, rating if available, variant picker when needed).
Add to cart (AJAX /cart/add.js), with selected variant and line item properties (_quiz_id, _quiz_session) for attribution. Option to go straight to checkout.
"Why we picked this" lines generated from answers (template text, no AI at runtime in MVP).
Discount code display + auto-apply (/discount/CODE link or cart attribute), code per quiz or per result; unique codes phase 2.
Shareable/recoverable results URL (?qr=<session>), used in the abandoned-quiz and results emails.
Fallback when no rule matches: a default collection.


4.6 Embed modes
Mode

How

MVP

Full page

theme app block on a dedicated page template (e.g. /pages/pet-quiz)

Y

Section / inline

app block on any template (home, collection, PDP)

Y

Popup / slide-in

app embed with triggers (button click, time, scroll, exit intent)

Phase 2 (Alia owns popups today)

Thank-you page survey

checkout UI extension, Thank you + Order status targets

Y

Inline poll (1 question)

app block

Phase 2

Shareable link / QR

hosted page on the app domain

Phase 2

Email/SMS survey link

link with signed token, sent by Klaviyo flow

Phase 2



4.7 Resume, A/B, performance, accessibility
Resume: session id in localStorage (first-party), answers saved after every step; returning within 7 days resumes at the last step ("Pick up where you left off?"). Email link resumes across devices.
Partial capture: every answer is stored as it is given (Heyflow's "partial submission"), so drop-offs and partial emails are never lost.
A/B variants: variant per quiz version with custom % split (Heyflow style), sticky per visitor, reported side by side. MVP supports 2 variants; phase 2 multi-variant and auto-winner.
Performance budget: runtime under 30 KB gzipped, no jQuery/React on the storefront, definition JSON cached at the edge, first question interactive under 1 s on 4G mid-range Android; Lighthouse mobile 90+ on the quiz page (Heyflow claims PageSpeed 90+ and 300ms mobile load; we match the 90+ target and measure our own load time rather than repeat their number).
Accessibility (WCAG 2.1 AA): semantic radio/checkbox groups, full keyboard path, visible focus, focus moved to each new question heading, aria-live progress announcements, 4.5:1 contrast, alt text required in the builder for image choices, captions for video, error messages tied to fields, no time limits. QA with axe + VoiceOver/TalkBack. Ties to the ADA task (86ba7uuvf).


5. BACK END (admin + data)


5.1 Builder admin (embedded in Shopify admin)
List of quizzes/surveys with status (draft, live, paused, archived), placement, last 7-day starts/completions.
Editor: add/drag/reorder questions, duplicate, delete; edit copy, options, images/video, required flag.
Logic editor: rule rows per question in MVP; map view (Heyflow style visual graph of steps and branches) in phase 2.
Results mapping editor (see 5.2).
Design: SCS theme tokens by default (Oswald / Roboto, brand colors), per-quiz overrides; custom CSS field (admin only).
Live preview (mobile and desktop frame) and a preview link that never writes to production analytics.
Versioning: every publish creates an immutable version; sessions record the version they saw; roll back in one click. Draft edits never touch the live version.
Draft/publish with a QA checklist gate (copy reviewed for brand claims, links tested, Klaviyo list set, mobile check) that Gaurang/Adi tick before Arny publishes.
Templates: Pet Suite quiz, HDYHAU post-purchase, NPS, exit-intent "what stopped you". AI prompt-to-quiz and design import from screenshot (Heyflow) are phase 2.


5.2 Results mapping and scoring
Rule types: answer(s) > product, variant, collection, product tag, or metaobject entry. Rules evaluated top to bottom, first match wins, or scoring mode.
Scoring mode: each answer adds weights to products/tags; top N by score shown; tie-break by best-seller rank or manual priority.
Vehicle-aware: YMM answer filters candidates through SCS fitment data, so only products available for that vehicle show.
Exclusions: hide out-of-stock or unpublished products automatically; fallback collection.
Mapping stored as JSON on the quiz version; product data fetched live from the Storefront API so price/stock stays current.


5.3 Data model (Postgres)
quiz (id, type quiz|survey, name, status, placement, created_by)
quiz_version (id, quiz_id, version, definition_json, mapping_json, published_at, published_by)
variant (id, quiz_id, version_id, split_pct)
session (id uuid, quiz_id, version_id, variant_id, anon_id, shopify_customer_id, klaviyo_profile_id, email_hash, order_id, started_at, last_step_id, completed_at, utm_*, referrer, landing_url, device, browser, country/region, consent flags)
answer (session_id, question_id, value_json, answered_at, time_on_step_ms)
event (session_id, type: view_step | answer | back | email_captured | results_viewed | add_to_cart | discount_copied | completed | abandoned, step_id, ts)
recommendation (session_id, product_ids, rule_id)
attribution (session_id, order_id, order_total, attributed_at, method: line_item_property | cart_attribute | customer_match | email_match)
consent_log (session_id, channel, consent_text_version, ip_hash, ts)
PII (email, phone) stored once on session encrypted at rest; analytics tables use ids only.


5.4 Analytics and reporting dashboard
Funnel per question: views, answers, drop-off count and abandonment rate per step, average time on step; split by device (Heyflow page-level drop-off by device), variant and traffic source.
Starts, completion rate, email capture rate, SMS capture rate, results viewed, add-to-cart rate, orders, conversion rate, revenue, AOV, revenue per quiz start.
Answer breakdowns per question, by week; open-text search and export.
Survey views: HDYHAU attribution by channel with revenue and AOV (from order data), response rate per question, NPS score trend.
A/B comparison table per variant.
Filters: date range, quiz version, variant, device, UTM source, new vs returning.
Phase 2: AI themes for open text, weekly Slack digest, industry benchmarks (Heyflow, Kno), LTV by answer (Fairing).


5.5 Attribution (quiz to order)
Primary: line item properties and cart attribute _quiz_session set at add to cart.
Secondary: orders/create webhook matches by Shopify customer id or email (hashed) within a 14-day window (window is an open question).
Order metafields scs_quiz.session_id, scs_quiz.quiz_id; customer metafields for latest quiz answers (e.g. scs_quiz.pet_type).
Surveys: thank-you extension receives the order id from checkout, so each response is tied to the order, line items and total (Zigpoll parity).


5.6 Klaviyo integration
Subscribe: client subscribe API with consent (email/SMS lists per quiz).
Profile properties: answers as SCS_Quiz_<quiz>_<field> (e.g. pet type, vehicle). Surveys keep or map the old ZigPoll_* names so Viktor's segments keep working.
Events (server-side, private key): Started SCS Quiz, Completed SCS Quiz (answers, recommended products, results URL, discount code), Abandoned SCS Quiz (last question reached, step number, resume URL; fired after 30 min idle if an email is known), Completed SCS Survey.
Flows (built in Klaviyo by marketing): Pet Suite results email, abandoned-quiz flow keyed on last question reached, post-survey follow-ups.


5.7 Shopify integration
Scopes (minimum): read_products, read_orders, write_orders (metafields/tags), read_customers, write_customers (metafields/tags), checkout UI extension targets, metaobjects read.
Webhooks: orders/create (attribution), app/uninstalled, mandatory privacy webhooks (customers/data_request, customers/redact, shop/redact).
Customer tags (optional per quiz, e.g. quiz:pet-suite) and a Shopify Flow trigger "Quiz completed" / "Survey answered" (phase 2 for Flow).


5.8 Other integrations
MVP: GA4 events via dataLayer (quiz_start, quiz_step, quiz_complete, quiz_email), Meta Pixel browser events.
Phase 2: server-side Meta CAPI, TikTok Events API, Bing (Heyflow parity), Triple Whale post-purchase survey records, Slack digest, webhooks, read API + SCS MCP access for Viktor and the CM app, Hotjar/Clarity tags.


5.9 Exports
CSV export per quiz: sessions, answers (one column per question), UTMs, completion, order id/revenue. Email/phone columns only for admins.
Phase 2: scheduled exports, Google Sheets sync.


5.10 Privacy and compliance
Consent logged with the exact text version shown; SMS consent separate and opt-in.
Data deletion: Shopify customers/redact and a manual "delete by email" admin action remove PII and answers; customers/data_request returns stored data.
No PII in logs (emails/phones masked in app logs and error tracking); PII encrypted at rest; IPs stored only as hashes.
First-party storage only; no third-party cookies.
Phase 2: TrustedForm/Jornaya style consent certificates are a lead-gen feature; not needed for SCS unless legal asks.


5.11 Permissions, security, reliability
Access via Shopify staff login. Roles: Admin (publish, export PII), Editor (build, preview), Viewer (reports). MVP: Admin and Viewer.
Rate limiting per IP and per session on submit endpoints; honeypot field; Cloudflare Turnstile only if spam appears.
Signed request tokens for thank-you survey submits (order id must match the checkout session).
Hosting: Vercel + managed Postgres with daily backups; uptime monitor and error alerts to Slack. If the backend is down, the storefront quiz still runs from cached JSON and queues answers in localStorage; the thank-you survey hides itself rather than blocking the page.
Data retention: raw events 24 months, sessions with no email or order deleted after 12 months, PII deleted on request (retention periods are proposals for Arny).


6. Scope: MVP vs phase 2


MVP (Pet Suite live + Zigpoll replaced)

Storefront runtime: full page + section embeds, all MVP question types incl. YMM picker and image choice, branching, progress, back, media, resume, partial capture, 2-variant A/B.
Email/SMS gate with consent + Klaviyo subscribe, properties and Started/Completed/Abandoned events.
Results page with live products, add to cart, discount code.
Thank-you + order status survey extension with targeting (new vs returning, order value, product), one survey per order, "Other" text, NPS.
Postgres storage, per-question drop-off funnel, completion/capture/conversion/revenue dashboard, CSV export.
Builder: list, editor with drag reorder, rule-based logic, mapping rules, preview, versioning, draft/publish with QA checklist.
Privacy webhooks, consent log, rate limits.


Phase 2

Map view logic editor, AI prompt-to-quiz and design import from screenshot (Heyflow), templates library.
Popup/slide-in and exit-intent triggers, inline polls, shareable link/QR, email/SMS survey links.
Phone carrier validation + SMS OTP, email typo fix.
Server-side tracking (Meta CAPI, TikTok, Bing), Triple Whale, Flow trigger, webhooks, read API + SCS MCP.
AI open-text themes, weekly Slack digest, LTV by answer, benchmarks, multi-variant tests with auto-winner, scheduled exports.
Slider, ranking, matrix, file upload, calculator blocks; payments only if a use case appears.


7. Feature parity checklist (Zigpoll + Heyflow)


Legend: Y = has it, N = does not, ? = not confirmed. SCS column: MVP / P2 (phase 2) / Skip.



Feature

Zigpoll

Heyflow

SCS build

Thank you page survey (checkout UI extension)

Y

N (not a Shopify checkout tool)

MVP

Order status page survey

Y

N

MVP

Multi-step quiz funnel with product results

N

Y

MVP

Live Shopify product recs + add to cart

N

? (Shopify suite on E-com plan)

MVP

Single/multi choice, dropdown, text, Yes/No

Y

Y

MVP

Image choice

Y

Y

MVP

Vehicle YMM picker tied to SCS fitment

N

N

MVP (SCS only)

NPS / CSAT

Y

?

MVP

Email / phone capture

Y

Y

MVP

Branching / conditional logic

Y

Y

MVP (rules)

Map view of logic

N

Y

P2

Progress bar, back button

Y

Y

MVP

Video / images per step

Y

Y

MVP

Partial submission capture

?

Y

MVP

Resume where they left off

?

?

MVP

A/B tests with custom split

Y

Y (Scale plan)

MVP (2 variants), P2 multi

Per-question drop-off analytics

Y (response rate by question)

Y (page level, by device)

MVP (incl. device)

Industry benchmarks

?

Y

P2

Revenue/AOV by answer or channel

Y

N

MVP

Klaviyo subscribe + properties + events

Y

Y (E-com suite)

MVP

Abandoned-quiz trigger with last step

N

?

MVP

Discount code on results / reward

Y

?

MVP

Exit intent, popups, launcher

Y

?

P2 (Alia covers popups now)

Product page / cart surveys

Y

N

P2

Email / SMS / POS surveys

Y

N

P2 (email/SMS via Klaviyo), Skip POS

Shareable link / QR

Y

Y

P2

Multi-language

Y

?

Skip (US, English)

AI generation (prompt to funnel)

Y (AI survey generator)

Y

P2

Design import from screenshot/website

N

Y

P2

AI open-text themes, weekly reports

Y

Y (insight analysis)

P2

40+ blocks: calculators, booking, payments (Stripe)

N

Y

Skip unless needed

Phone validation + SMS OTP

N

Y (Growth plan)

P2

Consent certificates (TrustedForm, Jornaya)

N

Y

Skip (lead-gen feature)

Consent logging (own)

?

Y

MVP

Server-side tracking (Meta CAPI, TikTok, Bing)

N

Y

P2

GA4 / GTM / Hotjar / Clarity

Y (GA4)

Y

MVP GA4 + Meta Pixel; P2 rest

Shopify tags / metafields / Flow

Y

N

MVP tags + metafields; P2 Flow

Triple Whale survey records

Y

N

P2

Webhooks, REST API, MCP

Y (API & MCP on Advanced+)

Y (webhooks on Scale; MCP all plans)

P2

CSV export

Y

Y

MVP

Versioning, draft/publish

?

?

MVP

PageSpeed 90+ / fast mobile load

?

Y (claims 90+ and 300ms)

MVP (90+ target)

GDPR/CCPA deletion

Y

Y

MVP

Response caps

Yes, by plan

Yes, by plan

None



8. Success metrics (targets to set with Arny after 2 weeks of baseline)
Pet Suite quiz: start rate (quiz page visitors who start), completion rate, email capture rate, results-to-add-to-cart rate, orders and revenue attributed, revenue per quiz start.
Abandoned-quiz flow: recovery rate and revenue.
Survey: response rate on the thank-you page, Q1 and Q2 completion, share of orders with a channel answer, no drop vs Zigpoll volume in the first 30 days (Zigpoll baseline from its dashboard before shutdown).
Speed: Lighthouse mobile 90+ on the quiz page; no measurable change to thank-you page load.
Cost: Zigpoll subscription ($198/mo per the Nov 17 billing screenshot) cancelled after 2 weeks of parallel run with matching data; Fairing confirmed off.
No targets are stated as numbers here on purpose; we set them from SCS's own baseline.


9. Effort estimate (AI-assisted build with Claude Code, plus Gaurang/Adi QA, all through Arny)


Block

Hours

App scaffold (custom app, Vercel, Postgres, auth, CI)

3-4

Storefront runtime (steps, question types, logic, progress, back, resume, partial capture, a11y, perf budget)

8-10

YMM picker wired to SCS fitment source

3-4

Results page (mapping engine, product cards, add to cart, discount)

4-6

Email/SMS gate + Klaviyo subscribe, properties, events, abandoned trigger

3-4

Thank-you / order status survey extension + order tie-in

4-6

Builder admin (list, editor, reorder, rule logic, mapping, preview, versioning, publish gate)

8-12

Analytics dashboard (funnel by question, KPIs, attribution webhook, CSV)

6-8

Privacy webhooks, consent log, rate limits, monitoring

2-3

Pet Suite content load (questions, mapping, copy, images/video)

2-3 (needs Arny's inputs)

QA pass (Gaurang/Adi: devices, a11y, Klaviyo, attribution, brand copy)

4-6

MVP total

about 47-66 hours, roughly 6 to 8 working days



Fastest path to Pet Suite live: scaffold + runtime + results + Klaviyo + Pet Suite content + QA, about 27-37 hours (3 to 5 working days), with the builder and survey extension following.
Option B stopgap (theme section only for Pet Suite): about 1 to 2 days.
Phase 2: each item is roughly 2 to 8 hours; map view and AI generation are the largest (about 8 to 12 hours each).
Parallel run with Zigpoll: 2 weeks of calendar time (not build time) before cancelling.


10. Open questions for Arny
Gaurang's spec list: where is it (link)? Should this spec merge into it or replace it?
Owner: Gaurang builds (with Adi QA), as you raised on Nov 18? Or Claude Code first build, Gaurang/Adi review?
Pet Suite now: OK to ship via the Option B stopgap if Option A's Pet Suite path takes longer than 3 to 5 days?
Pet Suite content: which products/variants are in scope, the questions you want (pet type, size, seat row, vehicle?), and the offer/discount code.
Capture gate: hard gate before results, or gate with "skip"? Email only, or email + SMS?
Klaviyo: which list(s) for Pet Suite, and who builds the results + abandoned-quiz flows?
Survey: keep the same 2 to 3 questions as Zigpoll, or rewrite? Keep the ZigPoll_* Klaviyo property names for Viktor?
Zigpoll plan: billing shows $198/mo, which does not match a public tier. Which plan are we on, and when does it renew?
Fairing: still showing a survey? Uninstall candidate?
Attribution window for quiz-to-order matching (7, 14 or 30 days)?
Data retention periods (proposed: events 24 months, anonymous sessions 12 months): OK?
Hosting: Vercel + Neon/Vercel Postgres under which SCS account?
Quiz videos: is Luke's "Create Quiz Videos" (86bah45re) still active, or should Pet Suite launch with images only?


