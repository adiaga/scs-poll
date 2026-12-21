import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useEffect, useRef } from "react";
import { useLoaderData, useNavigate, useSearchParams } from "react-router";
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
  const navigate = useNavigate();
  const frame = searchParams.get("frame") === "mobile" ? "mobile" : "desktop";
  const width = frame === "mobile" ? 390 : 960;
  const hostRef = useRef<HTMLDivElement>(null);

  // The storefront runtime mounts itself into [data-scs-quiz] on load. Do it
  // only after React has hydrated, otherwise hydration resets the container
  // and the quiz disappears.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    (window as unknown as Record<string, unknown>).__SCS_QUIZ_PREVIEW_DEFINITION__ = JSON.parse(
      data.definitionJson,
    );
    host.innerHTML = "";
    const mount = document.createElement("div");
    mount.setAttribute("data-scs-quiz", "");
    mount.setAttribute("data-preview", "true");
    mount.setAttribute("data-slug", data.quiz.slug);
    host.appendChild(mount);
    const script = document.createElement("script");
    script.src = `/quiz-runtime.js?t=${Date.now()}`;
    document.body.appendChild(script);
    return () => {
      script.remove();
      host.innerHTML = "";
    };
  }, [data.definitionJson, data.quiz.slug, frame]);

  return (
    <s-page heading={`Preview · ${data.quiz.name}`}>
      <s-link slot="breadcrumb-actions" href={`/app/quizzes/${data.quiz.id}`}>
        {data.quiz.name}
      </s-link>
      <s-button
        slot="secondary-actions"
        icon={frame === "mobile" ? "desktop" : "mobile"}
        onClick={() => void navigate(`?frame=${frame === "mobile" ? "desktop" : "mobile"}`)}
      >
        {frame === "mobile" ? "Desktop view" : "Mobile view"}
      </s-button>

      <s-banner tone="info" heading={`Previewing draft v${data.version}`}>
        Preview mode writes nothing: no sessions, answers, events, Klaviyo or
        analytics. Product results are loaded on the storefront at runtime.
      </s-banner>

      <s-section>
        <div
          style={{
            margin: "0 auto",
            maxWidth: width,
            border: "1px solid #d0d0d0",
            borderRadius: 16,
            padding: 12,
            background: "#fff",
          }}
        >
          <div ref={hostRef} suppressHydrationWarning />
        </div>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
