import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useState } from "react";
import { useLoaderData, useNavigate, useRouteError, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { isAdmin } from "../lib/roles";
import { useCsvDownload } from "../lib/downloadCsv";
import { loadParticipants } from "../lib/participants.server";

/** /app/participants — Zigpoll "Participants": searchable customer cards with response counts. */
const PAGE = 25;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const u = new URL(request.url).searchParams;
  const admin = await isAdmin(request);
  const surveys = await db.quiz.findMany({ orderBy: [{ type: "desc" }, { createdAt: "desc" }], select: { id: true, name: true } });
  const quizId = u.get("quiz") ?? "";
  const q = u.get("q") ?? "";
  const page = Math.max(1, Number(u.get("page") ?? "1") || 1);
  const { rows, total } = await loadParticipants({ quizId, q }, admin, (page - 1) * PAGE, PAGE);
  const titles: Record<string, string> = {};
  for (const v of await db.quizVersion.findMany({ orderBy: { version: "desc" } })) {
    for (const st of ((v.definition ?? {}) as { steps?: { type: string; questionId?: string; title?: string }[] }).steps ?? []) {
      if (st.type === "question" && st.questionId && !titles[st.questionId]) titles[st.questionId] = st.title ?? st.questionId;
    }
  }
  return { admin, surveys, quizId, q, page, total, pages: Math.max(1, Math.ceil(total / PAGE)), rows, titles };
};

const COLORS = ["#d33f3f", "#c9b21f", "#c03fc0", "#1fb5c9", "#8bc34a", "#7e57c2"];
const hue = (id: string): string => COLORS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length]!;
const ago = (iso: string): string => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "a few seconds ago";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
};
const pill: React.CSSProperties = { border: "1px solid #b8c0cc", borderRadius: 8, padding: "1px 8px", fontSize: 12, marginRight: 8, whiteSpace: "nowrap", background: "#f5f7fa" };

export default function Participants() {
  const d = useLoaderData<typeof loader>();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const csv = useCsvDownload();
  const [text, setText] = useState(d.q);
  const [open, setOpen] = useState<string[]>([]);
  const go = (patch: Record<string, string>): void => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) (v ? n.set(k, v) : n.delete(k));
    if (!("page" in patch)) n.delete("page");
    void navigate(`?${n.toString()}`);
  };
  const val = (e: Event): string => (e.currentTarget as unknown as { value?: string }).value ?? "";
  const exportPath = `/app/responses/export?quiz=${d.quizId || d.surveys[0]?.id || ""}&days=0${d.admin ? "&pii=1" : ""}`;

  return (
    <s-page heading="Participants" inlineSize="small">
      <s-button slot="secondary-actions" icon="export" loading={csv.busy === "p"} onClick={() => void csv.run("p", exportPath, "participants.csv")}>
        Export to CSV
      </s-button>
      <s-section padding="base">
        <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 10 }}>
          <div style={{ minWidth: 220 }}>
            <s-select label="Survey" value={d.quizId} onChange={(e: Event) => go({ quiz: val(e) })}>
              <s-option value="" selected={!d.quizId}>All Surveys</s-option>
              {d.surveys.map((s) => <s-option key={s.id} value={s.id} selected={s.id === d.quizId}>{s.name}</s-option>)}
            </s-select>
          </div>
          <s-text color="subdued">{d.total} participants</s-text>
        </div>
        <s-text-field label="Search" placeholder="Search by name, id, email…" value={text}
          onInput={(e: Event) => setText(val(e))} onChange={(e: Event) => go({ q: val(e) })} />
      </s-section>

      {d.rows.length === 0 ? <s-section><s-text color="subdued">No participants found.</s-text></s-section> : null}
      {d.rows.map((p) => {
        const isOpen = open.includes(p.id);
        return (
          <div key={p.id} style={{ display: "flex", gap: 10, marginBottom: 14, alignItems: "flex-start" }}>
            <div style={{ width: 38, height: 38, borderRadius: 19, border: "1px solid #d5dbe4", display: "grid", placeItems: "center", background: "#fff", flex: "none" }}>
              <span style={{ width: 18, height: 18, background: hue(p.id), borderRadius: 4, display: "block" }} />
            </div>
            <div style={{ flex: 1, border: "1px solid #aab4c4", borderRadius: 12, background: "#fff", overflow: "hidden" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid #aab4c4", fontWeight: 600 }}>
                {p.name}
                <button type="button" onClick={() => setOpen(isOpen ? open.filter((x) => x !== p.id) : [...open, p.id])}
                  style={{ border: "1px solid #444", borderRadius: 6, background: "#fff", width: 26, height: 26, cursor: "pointer" }}>{isOpen ? "−" : "+"}</button>
              </div>
              <div style={{ padding: "12px 16px", fontSize: 14 }}>
                <div style={{ marginBottom: 8 }}><span style={pill}>Activity</span>{p.responses} {p.responses === 1 ? "response" : "responses"} across {p.surveys} {p.surveys === 1 ? "survey" : "surveys"}.</div>
                <div><span style={pill}>Last updated</span>{ago(p.lastAt)}</div>
                {isOpen ? (
                  <div style={{ marginTop: 10, borderTop: "1px solid #eef0f3", paddingTop: 8 }}>
                    {p.email ? <div style={{ margin: "4px 0" }}><span style={pill}>Email</span>{p.email}</div> : null}
                    {p.answers.map((a, i) => (
                      <div key={i} style={{ margin: "4px 0" }}>
                        <span style={pill}>{(d.titles[a.question] ?? a.question).slice(0, 30)}</span>{a.answer}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}

      {d.pages > 1 ? (
        <s-stack direction="inline" gap="base" justifyContent="center" alignItems="center">
          <s-button disabled={d.page <= 1} onClick={() => go({ page: String(d.page - 1) })}>Previous</s-button>
          <s-text>Page {d.page} of {d.pages}</s-text>
          <s-button disabled={d.page >= d.pages} onClick={() => go({ page: String(d.page + 1) })}>Next</s-button>
        </s-stack>
      ) : null}
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
