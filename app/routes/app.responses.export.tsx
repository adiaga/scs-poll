import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { isAdmin } from "../lib/roles";
import { buildResponsesCsv } from "../lib/responses.server";

/**
 * /app/responses/export — CSV of the filtered responses with the chosen
 * columns. PII columns (name, email, phone, customer id) only with ?pii=1 and
 * only for Admin-role staff; without it email is masked (docs.md §5.11).
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const url = new URL(request.url);
  const wantPii = url.searchParams.get("pii") === "1";
  if (wantPii && !(await isAdmin(request))) {
    throw new Response("Admin role required for PII export", { status: 403 });
  }
  const list = (k: string): string[] => (url.searchParams.get(k) ?? "").split(",").filter(Boolean);
  const out = await buildResponsesCsv({
    quizId: url.searchParams.get("quiz") ?? "",
    q: url.searchParams.get("q") ?? "",
    days: Number(url.searchParams.get("days") ?? "0") || 0,
    cols: list("cols"),
    questions: list("questions"),
    pii: wantPii,
  });
  if (!out) throw new Response("Quiz not found", { status: 404 });
  return new Response(out.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${out.slug}-responses${wantPii ? "-pii" : ""}.csv"`,
    },
  });
};
