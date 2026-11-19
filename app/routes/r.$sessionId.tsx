import type { LoaderFunctionArgs } from "react-router";
import { fromJson } from "../lib/prismaJson";
import { useLoaderData } from "react-router";
import db from "../db.server";
import type { QuizDefinition, QuizResultsResponse, ResultsMapping } from "../types/quiz";
import { evalMapping, pipeAnswers, resolveEndScreen } from "../lib/quizEngine";
import {
  fetchFallbackCollectionProducts,
  fetchProducts,
  resultsUrl,
} from "../lib/publicQuiz";

/**
 * GET /r/:sessionId — shareable/recoverable results page (docs.md §4.5).
 *
 * Completed sessions: server-rendered results (used by results emails).
 * Abandoned sessions: a resume page (docs.md §4.7 — email link resumes
 * across devices) that mounts the storefront runtime with
 * data-resume-session, which replays the recorded answers server-side.
 */
export async function loader({ params }: LoaderFunctionArgs) {
  const session = await db.quizSession.findUnique({
    where: { id: params.sessionId! },
    include: { answers: true },
  });
  if (!session) throw new Response("Not found", { status: 404 });

  const quiz = await db.quiz.findUnique({ where: { id: session.quizId } });
  if (!quiz) throw new Response("Not found", { status: 404 });

  // Uncompleted quiz sessions → resume where they left off.
  const isSurvey = quiz.type === "survey";
  if (!session.completedAt && !isSurvey) {
    return {
      mode: "resume" as const,
      quizName: quiz.name,
      slug: quiz.slug,
      shop: session.shop,
      sessionId: session.id,
    };
  }

  const version = await db.quizVersion.findUnique({
    where: { id: session.quizVersionId ?? "" },
  });
  if (!version) throw new Response("Not found", { status: 404 });

  const def = fromJson<QuizDefinition>(version.definition);
  const mapping = fromJson<ResultsMapping | null>(version.mapping ?? null);
  const answers = session.answers.map((a) => ({
    questionId: a.questionId,
    answer: { value: a.value as never },
  }));

  const mappingResult = evalMapping(def, mapping, answers);
  let products: QuizResultsResponse["products"] = [];
  try {
    products = await fetchProducts(session.shop, mappingResult.productIds);
    if (products.length === 0 && mapping?.fallbackCollectionId) {
      products = await fetchFallbackCollectionProducts(
        session.shop,
        mapping.fallbackCollectionId,
      );
    }
  } catch {
    // Shop session unavailable (e.g. app uninstalled) — still render the page.
  }

  const endScreen = resolveEndScreen(def, null);

  return {
    mode: "results" as const,
    quizName: quiz.name,
    title: endScreen?.title ?? "Your results",
    subtitle: endScreen && "subtitle" in endScreen ? endScreen.subtitle ?? "" : "",
    products,
    whyPicked: mappingResult.whyPicked.map((l) => pipeAnswers(l, answers)),
    discountCode: mappingResult.discountCode,
    resultsUrl: resultsUrl(session.id),
  };
}

export default function ResultsPage() {
  const data = useLoaderData<typeof loader>();

  if (data.mode === "resume") {
    // Email resume link (docs.md §4.7): mount the runtime from the app's
    // public/ copy with data-resume-session; the engine replays answers and
    // continues where the shopper left off. History entries are per-step.
    return (
      <div style={{ maxWidth: 720, margin: "0 auto", padding: "24px 16px" }}>
        <h1 style={{ fontFamily: "Oswald, Roboto, sans-serif", textTransform: "uppercase" }}>
          {data.quizName}
        </h1>
        <p>Pick up where you left off — your answers are saved.</p>
        <div
          data-scs-quiz
          data-slug={data.slug}
          data-shop={data.shop}
          data-resume-session={data.sessionId}
        ></div>
        <script src="/quiz-runtime.js" defer></script>
      </div>
    );
  }

  return (
    <div className="scs-results" data-results-url={data.resultsUrl ?? undefined}>
      <style
        dangerouslySetInnerHTML={{
          __html: `
            .scs-results { max-width: 720px; margin: 0 auto; padding: 24px 16px; font-family: Roboto, system-ui, sans-serif; }
            .scs-results h1 { font-family: Oswald, Roboto, sans-serif; text-transform: uppercase; }
            .scs-results .card { background: #fff; border-radius: 12px; padding: 20px; margin: 16px 0; box-shadow: 0 1px 4px rgba(0,0,0,.08); display: flex; gap: 16px; }
            .scs-results .card img { width: 110px; height: 110px; object-fit: cover; border-radius: 8px; }
            .scs-results .price { font-weight: 700; }
            .scs-results .muted { color: #666; text-decoration: line-through; margin-left: 8px; font-weight: 400; }
            .scs-results .btn { display: inline-block; background: #c8102e; color: #fff; padding: 10px 18px; border-radius: 6px; text-decoration: none; font-weight: 700; }
            .scs-results .why li { margin: 4px 0; }
          `,
        }}
      />
      <h1>{data.title}</h1>
      {data.subtitle ? <p>{data.subtitle}</p> : null}
      {data.discountCode ? (
        <p>
          Your discount code: <strong>{data.discountCode}</strong>
        </p>
      ) : null}
      {data.whyPicked.length > 0 ? (
        <ul className="why">
          {data.whyPicked.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      {data.products.map((p) => (
        <div className="card" key={p.id}>
          {p.imageUrl ? <img src={p.imageUrl} alt={p.title} /> : null}
          <div>
            <h3>{p.title}</h3>
            {p.price ? <span className="price">${p.price}</span> : null}
            {p.compareAtPrice ? (
              <span className="muted">${p.compareAtPrice}</span>
            ) : null}
            <br />
            <a className="btn" href={p.url}>
              View product
            </a>
          </div>
        </div>
      ))}
      {data.products.length === 0 ? (
        <p>Results for this session are no longer available.</p>
      ) : null}
    </div>
  );
}
