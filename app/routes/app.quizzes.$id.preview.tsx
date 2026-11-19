import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useSearchParams } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { fromJson } from "../lib/prismaJson";
import type { QuizDefinition } from "../types/quiz";

/**
 * /app/quizzes/:id/preview — live preview of the DRAFT definition
 * (docs.md §5.1).
 *
 * Mounts the real storefront runtime (served from public/quiz-runtime.js —
 * the same bundle the theme app extension ships) in preview mode:
 * the draft definition is injected inline, and the runtime suppresses
 * session creation, answers, events, Klaviyo and analytics. Preview never
 * writes production data.
 *
 * Mobile and desktop frame via ?frame=mobile|desktop.
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);

  const quiz = await db.quiz.findUnique({
    where: { id: params.id },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  if (!quiz) throw new Response("Quiz not found", { status: 404 });

  const latest = quiz.versions[0]!;
  const definition = fromJson<QuizDefinition>(latest.definition);

  return {
    quiz: { id: quiz.id, name: quiz.name, slug: quiz.slug, type: quiz.type },
    version: latest.version,
    publishedAt: latest.publishedAt?.toISOString() ?? null,
    definitionJson: JSON.stringify(definition),
  };
};

export default function QuizPreview() {
  const data = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const frame = searchParams.get("frame") === "mobile" ? "mobile" : "desktop";

  const width = frame === "mobile" ? 390 : 960;

  return (
    <s-page heading={`Preview — ${data.quiz.name}`}>
      <s-stack slot="aside" direction="block" gap="base">
        <s-link href={`/app/quizzes/${data.quiz.id}`}>← Editor</s-link>
        <s-stack direction="inline" gap="base">
          <s-link href={`?frame=mobile`}>Mobile{frame === "mobile" ? " ✓" : ""}</s-link>
          <s-link href={`?frame=desktop`}>
            Desktop{frame === "desktop" ? " ✓" : ""}
          </s-link>
        </s-stack>
        <s-box padding="base" borderWidth="base" borderRadius="base">
          <s-stack direction="block" gap="base">
            <s-text>
              Previewing DRAFT v{data.version}
              {data.publishedAt ? ` (live: v${data.version - 1} territory)` : ""}
            </s-text>
            <s-text>
              Preview mode: no sessions, answers, events, Klaviyo or analytics
              are written. Product results render at runtime on the storefront.
            </s-text>
          </s-stack>
        </s-box>
      </s-stack>

      <s-section heading={`Draft v${data.version} — ${frame} frame`}>
        <div
          style={{
            margin: "0 auto",
            maxWidth: width,
            border: "1px solid #d0d0d0",
            borderRadius: 12,
            padding: 8,
            background: "#fff",
          }}
        >
          <script
            type="application/json"
            id="scs-preview-definition"
            dangerouslySetInnerHTML={{ __html: data.definitionJson }}
          />
          <script
            dangerouslySetInnerHTML={{
              __html:
                "window.__SCS_QUIZ_PREVIEW_DEFINITION__ = JSON.parse(" +
                "document.getElementById('scs-preview-definition').textContent);",
            }}
          />
          <div data-scs-quiz data-preview="true" data-slug={data.quiz.slug}></div>
          <script src="/quiz-runtime.js" defer></script>
        </div>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
