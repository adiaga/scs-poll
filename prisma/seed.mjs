/**
 * Seed: Pet Suite quiz funnel + HDYHAU post-purchase survey (docs.md §1, §5.1).
 *
 * Product/collection IDs are PLACEHOLDERS pending Arny's inputs
 * (docs.md §10: Pet Suite content scope). The Klaviyo list ids are likewise
 * placeholders until marketing confirms the list (docs.md §10).
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SHOP = process.env.SEED_SHOP ?? "scs-dev.myshopify.com";

// Placeholder Shopify gids — replace with real SKUs before publish.
const P = {
  dogCoverSmall: "gid://shopify.com/Product/1000000001",
  dogCoverMedium: "gid://shopify.com/Product/1000000002",
  dogCoverLarge: "gid://shopify.com/Product/1000000003",
  catHammock: "gid://shopify.com/Product/1000000004",
  benchPad: "gid://shopify.com/Product/1000000005",
  fallbackCollection: "gid://shopify.com/Collection/2000000001",
};

const petSuiteDefinition = {
  schemaVersion: 1,
  steps: [
    {
      id: "intro",
      type: "intro",
      title: "Find the perfect fit for your pet",
      subtitle: "60 seconds. Made for your ride, built for your buddy.",
      // NOTE (docs.md §1): the old demo's step-1 headline used a banned fit
      // claim. All copy here is placeholder and MUST be re-reviewed before
      // publish — the QA checklist gate enforces it.
      offerBanner: "Free gift with your quiz result",
      trustBadges: [
        "30-day money back",
        "3-year warranty", // confirm claims before reuse (docs.md §4.1)
        "24/7 support",
      ],
      ctaLabel: "Start the quiz",
    },
    {
      id: "q_pet_type",
      type: "question",
      questionId: "pet_type",
      questionType: "image",
      title: "Who's riding shotgun?",
      helpText: "Pick your passenger.",
      required: true,
      autoAdvance: true,
      options: [
        { id: "dog", label: "Dog", imageUrl: "https://cdn.shopify.com/s/files/1/0000/placeholder-dog.jpg", imageAltText: "A dog in the back seat" },
        { id: "cat", label: "Cat", imageUrl: "https://cdn.shopify.com/s/files/1/0000/placeholder-cat.jpg", imageAltText: "A cat by a car window" },
      ],
      otherOption: { label: "Other", placeholder: "Tell us who's riding" },
    },
    {
      id: "q_dog_size",
      type: "question",
      questionId: "dog_size",
      questionType: "single",
      title: "How big is your dog?",
      required: true,
      autoAdvance: true,
      options: [
        { id: "small", label: "Small (under 25 lbs)" },
        { id: "medium", label: "Medium (25–60 lbs)" },
        { id: "large", label: "Large (60+ lbs)" },
      ],
    },
    {
      id: "q_vehicle",
      type: "question",
      questionId: "vehicle",
      questionType: "ymm",
      title: "What do you drive?",
      helpText: "We'll make sure it's made for your vehicle.",
      required: true,
      ymm: {
        source: "api",
        // Prefilled by the storefront YMM selector if the shopper already
        // picked a vehicle (docs.md §4.2).
        prefillStorageKey: "scs_ymm",
      },
    },
    {
      id: "q_use",
      type: "question",
      questionId: "use_case",
      questionType: "multi",
      title: "What will it get used for?",
      helpText: "Pick all that apply.",
      required: true,
      minSelections: 1,
      maxSelections: 4,
      options: [
        { id: "daily", label: "Daily driving" },
        { id: "adventure", label: "Adventures & road trips" },
        { id: "mess", label: "Muddy messes" },
        { id: "hair", label: "Containing the hair" },
      ],
    },
    {
      id: "lead",
      type: "lead",
      title: "Where should we send your results?",
      helpText: "Your discount code arrives with them.",
      askPhone: true,
      skipLabel: "Skip, just show my results",
      submitLabel: "Show my results",
    },
  ],
  logic: [
    // Cat passengers skip the dog-size question.
    {
      stepId: "q_pet_type",
      when: [{ questionId: "pet_type", op: "in", value: ["cat", "other"] }],
      action: { type: "goto", stepId: "q_vehicle" },
    },
  ],
  endScreens: [
    {
      id: "results",
      type: "results",
      title: "Your perfect match",
      subtitle: "Made for your {{q:vehicle}}",
      addToCartLabel: "Add to cart",
      alternatesLabel: "You might also like",
    },
    {
      id: "thanks",
      type: "thankyou",
      title: "Thanks!",
      subtitle: "Check your inbox for your code.",
    },
  ],
  settings: {
    progressStyle: "bar",
    allowBack: true,
    resumeDays: 7,
    // Klaviyo property names for Viktor's segments; the Shopify customer
    // tag below mirrors docs.md §5.7.
    propertyNames: undefined,
    customerTag: "quiz:pet-suite",
    capture: {
      mode: "gate_skip",
      emailRequired: true,
      klaviyo: {
        publicKey: "", // set per store (docs.md §10: which list for Pet Suite?)
        emailListId: "",
        smsListId: "",
      },
      consentText: "Sign me up for exclusive offers, new drops and pet content.",
      smsConsentText:
        "By checking this box you agree to receive recurring SMS messages from SCS. Msg & data rates may apply. Reply HELP for help, STOP to cancel. See our Terms & Privacy Policy.",
    },
    ga4: true,
    discountCode: "PETQUIZ10",
    defaultEndScreenId: "results",
    variants: [
      { id: "v_a", label: "A", splitPct: 50 },
      { id: "v_b", label: "B", splitPct: 50 },
    ],
  },
  theme: {
    primaryColor: "#c8102e",
    fontFamily: "Oswald, Roboto, sans-serif",
  },
};

const petSuiteMapping = {
  mode: "rules",
  maxResults: 3,
  tieBreak: "bestseller",
  fallbackCollectionId: P.fallbackCollection,
  rules: [
    {
      id: "cat_rule",
      when: [{ questionId: "pet_type", op: "eq", value: "cat" }],
      productIds: [P.catHammock, P.benchPad],
      whyPicked: ["Chosen for cat passengers", "Fits your {{q:vehicle}}"],
    },
    {
      id: "dog_small",
      when: [
        { questionId: "pet_type", op: "eq", value: "dog" },
        { questionId: "dog_size", op: "eq", value: "small" },
      ],
      productIds: [P.dogCoverSmall, P.benchPad],
      whyPicked: ["Sized for small dogs", "Made for daily use"],
    },
    {
      id: "dog_medium",
      when: [
        { questionId: "pet_type", op: "eq", value: "dog" },
        { questionId: "dog_size", op: "eq", value: "medium" },
      ],
      productIds: [P.dogCoverMedium, P.benchPad],
      whyPicked: ["Sized for medium dogs"],
    },
    {
      id: "dog_large",
      when: [
        { questionId: "pet_type", op: "eq", value: "dog" },
        { questionId: "dog_size", op: "eq", value: "large" },
      ],
      productIds: [P.dogCoverLarge, P.benchPad],
      whyPicked: ["Sized for large dogs", "Handles muddy messes"],
    },
  ],
};

const hdyhauDefinition = {
  schemaVersion: 1,
  // Post-purchase survey, rendered by the checkout UI extension on the
  // Thank you + Order status pages. Kept to 2 questions (docs.md §1:
  // known drop-off after slot 2; Q6 got 0 responses for 3 weeks).
  steps: [
    {
      id: "q_channel",
      type: "question",
      questionId: "channel",
      questionType: "multi",
      title: "Where did you first hear about us?",
      helpText: "Pick all that apply.",
      required: true,
      maxSelections: 6,
      options: [
        { id: "tiktok", label: "TikTok" },
        { id: "instagram", label: "Instagram" },
        { id: "youtube", label: "YouTube" },
        { id: "search", label: "Google or other search" },
        { id: "friend", label: "Friend or family" },
        { id: "existing_customer", label: "I've bought before" },
      ],
      otherOption: { label: "Other", placeholder: "Where?" },
    },
    {
      id: "q_reason",
      type: "question",
      questionId: "buy_reason",
      questionType: "text",
      title: "What made you buy today?",
      required: false,
      multiline: true,
      placeholder: "Anything that tipped you over the line",
    },
  ],
  logic: [],
  endScreens: [
    {
      id: "thanks",
      type: "thankyou",
      title: "Thanks!",
      subtitle: "Your feedback shapes what we make next.",
    },
  ],
  settings: {
    progressStyle: "text",
    allowBack: true,
    resumeDays: 0, // one-shot on the thank-you page
    // Zigpoll parity (docs.md §5.6 + §1): Viktor's Klaviyo segments read
    // ZigPoll_* profile properties. The channel question keeps its answer
    // ids (tiktok, instagram, ...) as property VALUES; property NAMES stay
    // Zigpoll-style. Confirm the exact legacy channel property name with
    // Viktor before cutover — his pull used ZigPoll_Buy_Reason and
    // ZigPoll_Memorable_Content.
    propertyNames: {
      channel: "ZigPoll_Channel",
      buy_reason: "ZigPoll_Buy_Reason",
    },
    capture: {
      mode: "off",
      emailRequired: false,
      klaviyo: {},
      consentText: "",
      smsConsentText: "",
    },
    ga4: false,
    defaultEndScreenId: "thanks",
    variants: [],
  },
  theme: {},
  // Klaviyo sync keeps Zigpoll parity for Viktor's segments (docs.md §5.6):
  // legacy property names ZigPoll_Buy_Reason, ZigPoll_Memorable_Content etc.
};

async function upsertQuiz(data) {
  const existing = await prisma.quiz.findUnique({ where: { slug: data.slug } });
  if (existing) {
    await prisma.quizVersion.updateMany({
      where: { quizId: existing.id },
      data: { definition: data.definition, mapping: data.mapping ?? undefined },
    });
    return existing.id;
  }
  const quiz = await prisma.quiz.create({
    data: {
      shop: SHOP,
      name: data.name,
      slug: data.slug,
      type: data.type,
      status: "draft",
      placement: data.placement,
      versions: {
        create: {
          version: 1,
          definition: data.definition,
          mapping: data.mapping ?? undefined,
        },
      },
    },
  });
  return quiz.id;
}

async function main() {
  const petId = await upsertQuiz({
    name: "Pet Suite Quiz",
    slug: "pet-suite",
    type: "quiz",
    placement: "page",
    definition: petSuiteDefinition,
    mapping: petSuiteMapping,
  });
  console.log(`Seeded Pet Suite quiz (${petId}) — slug: pet-suite`);

  const surveyId = await upsertQuiz({
    name: "Post Purchase Survey (HDYHAU)",
    slug: "hdyhau",
    type: "survey",
    placement: "thank_you",
    definition: hdyhauDefinition,
  });
  console.log(`Seeded HDYHAU survey (${surveyId}) — slug: hdyhau`);
  console.log("\nBoth are DRAFT. Fill placeholder product/list IDs, then publish via the admin with the QA checklist.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
