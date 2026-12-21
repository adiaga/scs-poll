/**
 * Creates the second post-purchase survey: a 9-step copy of the Zigpoll
 * "Post Purchase Survey" (8 questions with skip logic + thank-you screen).
 *
 * Create-only: if the slug already exists nothing is touched (unlike
 * seed.mjs, which overwrites definitions), so admin edits are never lost.
 *
 *   node prisma/seed-zigpoll-survey.mjs
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const SHOP = process.env.SEED_SHOP ?? "scs-test-3.myshopify.com";
const SLUG = "post-purchase-zigpoll";

const text = (id, questionId, title, extra = {}) => ({
  id,
  type: "question",
  questionId,
  questionType: "text",
  title,
  required: false,
  ...extra,
});

const definition = {
  schemaVersion: 1,
  steps: [
    {
      id: "q1",
      type: "question",
      questionId: "channel",
      questionType: "single",
      title: "Which of the following led you to purchase today?",
      required: true,
      options: [
        { id: "facebook", label: "Facebook" },
        { id: "instagram", label: "Instagram" },
        { id: "google", label: "Google" },
        { id: "tiktok", label: "TikTok" },
        { id: "email", label: "Email" },
        { id: "text", label: "Text" },
        { id: "snapchat", label: "Snapchat" },
        { id: "bing", label: "Bing" },
        { id: "friend", label: "Referred by a friend or family member" },
        { id: "duckduckgo", label: "Duck Duck Go" },
        { id: "youtube", label: "YouTube" },
      ],
      otherOption: { label: "Other? Write it in!", placeholder: "Where did you hear about us?" },
    },
    text("q2", "favorite_youtube_channel", "What is your favorite YouTube channel?"),
    text("q3", "youtube_channel_found", "What YouTube channel did you find us on?"),
    text("q4", "buy_reason", "What made you buy today?", {
      multiline: true,
      placeholder: "Anything that tipped you over the line",
    }),
    {
      id: "q5",
      type: "question",
      questionId: "first_discovered",
      questionType: "single",
      title: "When did you first discover our brand?",
      required: false,
      options: [
        { id: "today", label: "Today" },
        { id: "past_week", label: "Within the past week" },
        { id: "past_month", label: "Within the past month" },
        { id: "past_3_months", label: "Within the past 3 months" },
        { id: "past_6_months", label: "Within the past 6 months" },
        { id: "past_year", label: "Within the past year" },
        { id: "over_year", label: "Over a year ago" },
      ],
    },
    {
      id: "q6",
      type: "question",
      questionId: "store_difficulty",
      questionType: "yesno",
      title: "Was there any part of our store that was difficult to use?",
      required: false,
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
    },
    text("q7", "improve_website", "Please tell us how we can improve the website?", {
      multiline: true,
    }),
    text("q8", "memorable_content", "What piece of content was most memorable?", {
      multiline: true,
    }),
  ],
  logic: [
    // Only YouTube shoppers get the "which channel" follow-up (q3).
    {
      stepId: "q2",
      when: [{ questionId: "channel", op: "nin", value: ["youtube"] }],
      action: { type: "goto", stepId: "q4" },
    },
    // "Yes" continues to q7 (how can we improve); "No" skips it.
    {
      stepId: "q6",
      when: [{ questionId: "store_difficulty", op: "eq", value: "no" }],
      action: { type: "goto", stepId: "q8" },
    },
  ],
  endScreens: [
    { id: "thanks", type: "thankyou", title: "Thank You!", subtitle: "Thank you for your feedback!" },
  ],
  settings: {
    progressStyle: "text",
    allowBack: true,
    resumeDays: 0,
    propertyNames: {
      channel: "ZigPoll_Channel",
      buy_reason: "ZigPoll_Buy_Reason",
      memorable_content: "ZigPoll_Memorable_Content",
    },
    capture: { mode: "off", emailRequired: false, klaviyo: {}, consentText: "", smsConsentText: "" },
    ga4: false,
    defaultEndScreenId: "thanks",
    variants: [],
  },
  theme: {},
};

const existing = await prisma.quiz.findUnique({ where: { slug: SLUG } });
if (existing) {
  console.log(`Survey "${SLUG}" already exists (${existing.id}); nothing changed.`);
} else {
  const quiz = await prisma.quiz.create({
    data: {
      shop: SHOP,
      name: "Post Purchase Survey (Zigpoll style)",
      slug: SLUG,
      type: "survey",
      status: "draft",
      placement: "thank_you",
      versions: { create: { version: 1, definition } },
    },
  });
  console.log(`Created survey ${quiz.id} (slug: ${SLUG}, DRAFT)`);
}
await prisma.$disconnect();
