import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useState } from "react";
import { useLoaderData, useNavigate, useRouteError, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { isAdmin } from "../lib/roles";
import { useCsvDownload } from "../lib/downloadCsv";
import { DEFAULT_META_COLUMNS, META_COLUMNS, questionColumns } from "../lib/responsesShared";
import { loadResponses } from "../lib/responses.server";
import type { QuizDefinition } from "../types/quiz";

/**
 * /app/responses — Zigpoll "Participants / Answers / Table" in one place:
 * one row per respondent with search (email, name, order #, customer id,
 * answer text), date range, a column picker and CSV export. PII (name, email,
 * phone, customer id) is only shown to Admin-role staff (docs.md §5.11).
 */
const PAGE_SIZE = 25;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const url = new URL(request.url);
  const admin = await isAdmin(request);

  const surveys = await db.quiz.findMany({
    orderBy: [{ type: "desc" }, { createdAt: "desc" }],
    select: { id: true, name: true, type: true },
  });
  const quizId = url.searchParams.get("quiz") || surveys.find((s) => s.type === "survey")?.id || surveys[0]?.id || "";
  const q = url.searchParams.get("q") ?? "";
  const days = Number(url.searchParams.get("days") ?? "30") || 0;
  const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);

  const version = quizId
    ? await db.quizVersion.findFirst({ where: { quizId }, orderBy: { version: "desc" } })
    : null;
  const questions = questionColumns((version?.definition ?? null) as QuizDefinition | null);

  const { rows, total } = quizId
    ? await loadResponses(
        { quizId, q, days },
        { includePii: admin, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE },
      )
    : { rows: [], total: 0 };

  return {
    admin,
    surveys,
    filters: { quizId, q, days, page },
    questions,
    rows,
    total,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
  };
};

const MONEY_KEYS = ["order_total", "shipping_paid", "total_spent"];
function money(key: string, v: string, cur?: string): string {
  const n = Number(v);
  if (!MONEY_KEYS.includes(key) || !v || !Number.isFinite(n)) return v;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "USD" }).format(n);
  } catch {
    return n.toFixed(2);
  }
}

const shortDate = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function Responses() {
  const data = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const csv = useCsvDownload();
  const [metaCols, setMetaCols] = useState<string[]>(DEFAULT_META_COLUMNS);
  const [hiddenQuestions, setHiddenQuestions] = useState<string[]>([]);
  const [searchText, setSearchText] = useState(data.filters.q);
  const [openId, setOpenId] = useState<string | null>(null);
  const [colPanel, setColPanel] = useState<"participant" | "response" | "answers" | null>(null);

  const go = (patch: Record<string, string>): void => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    void navigate(`?${next.toString()}`);
  };
  const val = (e: Event): string => (e.currentTarget as unknown as { value?: string }).value ?? "";

  const visibleMeta = META_COLUMNS.filter(
    (c) => metaCols.includes(c.key) && (data.admin || !c.pii || c.key === "email"),
  );
  const PARTICIPANT_KEYS = ["name", "email", "phone", "customer_id", "orders_count", "total_spent", "city", "province", "zip", "country"];
  const participantCols = META_COLUMNS.filter((c) => PARTICIPANT_KEYS.includes(c.key) && (data.admin || !c.pii || c.key === "email"));
  const responseCols = META_COLUMNS.filter((c) => !PARTICIPANT_KEYS.includes(c.key));
  const pCols = visibleMeta.filter((c) => PARTICIPANT_KEYS.includes(c.key));
  const rCols = visibleMeta.filter((c) => !PARTICIPANT_KEYS.includes(c.key));
  const thS: React.CSSProperties = { textAlign: "left", padding: "8px 10px", fontWeight: 600, borderBottom: "1px solid #d5dbe4", whiteSpace: "nowrap" };
  const tdS: React.CSSProperties = { padding: "8px 10px", borderBottom: "1px solid #eef0f3", whiteSpace: "nowrap" };
  const visibleQuestions = data.questions.filter((c) => !hiddenQuestions.includes(c.id));
  const toggle = (list: string[], set: (v: string[]) => void, key: string): void =>
    set(list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

  const exportQuery = (pii: boolean): string => {
    const p = new URLSearchParams();
    p.set("quiz", data.filters.quizId);
    if (data.filters.q) p.set("q", data.filters.q);
    p.set("days", String(data.filters.days));
    p.set("cols", visibleMeta.map((c) => c.key).join(","));
    p.set("questions", visibleQuestions.map((c) => c.id).join(","));
    if (pii) p.set("pii", "1");
    return p.toString();
  };

  const open = data.rows.find((r) => r.id === openId) ?? null;

  return (
    <s-page heading="Table" inlineSize="large">
      <s-button
        slot="secondary-actions"
        icon="export"
        loading={csv.busy === "resp"}
        onClick={() => void csv.run("resp", `/app/responses/export?${exportQuery(false)}`, "responses.csv")}
      >
        Export CSV
      </s-button>
      {data.admin && (
        <s-button
          slot="secondary-actions"
          icon="export"
          loading={csv.busy === "resp-pii"}
          onClick={() => void csv.run("resp-pii", `/app/responses/export?${exportQuery(true)}`, "responses-pii.csv")}
        >
          Export with PII
        </s-button>
      )}

      <s-section padding="base">
        <s-grid gridTemplateColumns="2fr 1fr 1fr" gap="base">
          <s-select label="Survey / quiz" value={data.filters.quizId} onChange={(e: Event) => go({ quiz: val(e) })}>
            {data.surveys.map((s) => (
              <s-option key={s.id} value={s.id} selected={s.id === data.filters.quizId}>
                {s.name} ({s.type})
              </s-option>
            ))}
          </s-select>
          <s-select label="Date range" value={String(data.filters.days)} onChange={(e: Event) => go({ days: val(e) })}>
            <s-option value="7" selected={String(data.filters.days) === "7"}>Last 7 days</s-option>
            <s-option value="30" selected={String(data.filters.days) === "30"}>Last 30 days</s-option>
            <s-option value="90" selected={String(data.filters.days) === "90"}>Last 90 days</s-option>
            <s-option value="0" selected={String(data.filters.days) === "0"}>All time</s-option>
          </s-select>
          <s-text-field
            label="Search"
            placeholder="Email, name, order #, customer id, answer…"
            value={searchText}
            onInput={(e: Event) => setSearchText(val(e))}
            onChange={(e: Event) => go({ q: val(e) })}
          />
        </s-grid>
        <s-stack direction="inline" gap="small" alignItems="center">
          <s-button onClick={() => go({ q: searchText })}>Search</s-button>
          {data.filters.q && (
            <s-button
              variant="tertiary"
              onClick={() => {
                setSearchText("");
                go({ q: "" });
              }}
            >
              Clear
            </s-button>
          )}
          <s-text color="subdued">
            {data.total} {data.total === 1 ? "response" : "responses"}
          </s-text>
        </s-stack>
      </s-section>

      <s-section padding="base">
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", border: "1px solid #d5dbe4", borderRadius: 10, padding: "8px 14px" }}>
          <b style={{ marginRight: 8 }}>Columns</b>
          {([
            ["participant", "Participant", `${participantCols.filter((c) => metaCols.includes(c.key)).length}/${participantCols.length}`],
            ["response", "Response Metadata", `${responseCols.filter((c) => metaCols.includes(c.key)).length}/${responseCols.length}`],
            ["answers", "Answers", `${visibleQuestions.length}/${data.questions.length}`],
          ] as [typeof colPanel, string, string][]).map(([key, label, count]) => (
            <button key={key} type="button" onClick={() => setColPanel(colPanel === key ? null : key)}
              style={{ border: "1px solid " + (colPanel === key ? "#2a6fdb" : "#d5dbe4"), background: colPanel === key ? "#eaf1fc" : "#fff", borderRadius: 8, padding: "5px 12px", cursor: "pointer", fontSize: 14 }}>
              {label} <span style={{ color: "#6d7175" }}>{count} {colPanel === key ? "▴" : "▾"}</span>
            </button>
          ))}
        </div>
        {colPanel ? (
          <div style={{ marginTop: 8, border: "1px solid #d5dbe4", borderRadius: 10, padding: 12, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: "6px 16px" }}>
            {colPanel === "answers"
              ? data.questions.map((c) => (
                  <label key={c.id} style={{ display: "flex", gap: 8, fontSize: 13, alignItems: "center" }}>
                    <input type="checkbox" checked={!hiddenQuestions.includes(c.id)} onChange={() => toggle(hiddenQuestions, setHiddenQuestions, c.id)} />
                    {c.title}
                  </label>
                ))
              : (colPanel === "participant" ? participantCols : responseCols).map((c) => (
                  <label key={c.key} style={{ display: "flex", gap: 8, fontSize: 13, alignItems: "center" }}>
                    <input type="checkbox" checked={metaCols.includes(c.key)} onChange={() => toggle(metaCols, setMetaCols, c.key)} />
                    {c.label}
                  </label>
                ))}
          </div>
        ) : null}
      </s-section>

      {open && (
        <s-section heading={`Response · ${open.meta.orderNumber ?? open.id.slice(0, 8)}`}>
          <s-stack gap="small">
            <s-text color="subdued">
              {shortDate(open.submittedAt)} · {open.completed ? "Completed" : "Partial"}
            </s-text>
            {data.questions.map((c) => (
              <s-stack key={c.id} gap="none">
                <s-text color="subdued">{c.title}</s-text>
                <s-text>{open.answers[c.id] || "—"}</s-text>
              </s-stack>
            ))}
            <s-divider />
            {META_COLUMNS.filter((c) => (data.admin || !c.pii || c.key === "email") && c.get(open)).map((c) => (
              <s-text key={c.key}>
                <s-text color="subdued">{c.label}: </s-text>
                {c.get(open)}
              </s-text>
            ))}
            <s-button variant="tertiary" onClick={() => setOpenId(null)}>
              Close
            </s-button>
          </s-stack>
        </s-section>
      )}

      <s-section padding="none" accessibilityLabel="Table">
        {data.rows.length === 0 ? (
          <s-box padding="large">
            <s-text color="subdued">No responses match these filters.</s-text>
          </s-box>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13 }}>
              <thead>
                <tr>
                  {pCols.length > 0 && <th colSpan={pCols.length} style={{ background: "#e8eef8", color: "#2a4a86", textAlign: "left", padding: "4px 10px", fontSize: 11 }}>Participant</th>}
                  {rCols.length > 0 && <th colSpan={rCols.length} style={{ background: "#fde9d9", color: "#a24a12", textAlign: "left", padding: "4px 10px", fontSize: 11 }}>Response Metadata</th>}
                  {visibleQuestions.length > 0 && <th colSpan={visibleQuestions.length} style={{ background: "#e3f4e6", color: "#1f6b34", textAlign: "left", padding: "4px 10px", fontSize: 11 }}>Answers</th>}
                  <th style={{ background: "#f3f4f6" }} />
                </tr>
                <tr>
                  {[...pCols, ...rCols].map((c) => <th key={c.key} style={thS}>{c.label}</th>)}
                  {visibleQuestions.map((c) => <th key={c.id} style={thS}>{c.title}</th>)}
                  <th style={thS}>Details</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    {[...pCols, ...rCols].map((c) => (
                      <td key={c.key} style={tdS}>{c.key === "submitted_at" ? shortDate(r.submittedAt) : money(c.key, c.get(r), r.meta.currencyCode)}</td>
                    ))}
                    {visibleQuestions.map((c) => <td key={c.id} style={tdS}>{r.answers[c.id] ?? ""}</td>)}
                    <td style={tdS}><s-link onClick={() => setOpenId(r.id)}>View</s-link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </s-section>

      {data.pages > 1 && (
        <s-stack direction="inline" gap="base" alignItems="center" justifyContent="center">
          <s-button
            disabled={data.filters.page <= 1}
            onClick={() => go({ page: String(data.filters.page - 1) })}
          >
            Previous
          </s-button>
          <s-text>
            Page {data.filters.page} of {data.pages}
          </s-text>
          <s-button
            disabled={data.filters.page >= data.pages}
            onClick={() => go({ page: String(data.filters.page + 1) })}
          >
            Next
          </s-button>
        </s-stack>
      )}
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
