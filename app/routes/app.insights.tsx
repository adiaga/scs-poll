import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useState } from "react";
import { useLoaderData, useNavigate, useRouteError, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { loadInsights } from "../lib/insights.server";

/**
 * /app/insights — Zigpoll Dashboard / Charts / Insights parity (no AI):
 * KPIs with trend, responses per day, answers over time, answers by channel
 * with revenue + AOV, per-question results and write-ins.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const url = new URL(request.url);
  const surveys = await db.quiz.findMany({
    orderBy: [{ type: "desc" }, { createdAt: "desc" }],
    select: { id: true, name: true, type: true },
  });
  const quizId =
    url.searchParams.get("quiz") || surveys.find((s) => s.type === "survey")?.id || surveys[0]?.id || "";
  const days = [7, 14, 30, 90].includes(Number(url.searchParams.get("days")))
    ? Number(url.searchParams.get("days"))
    : 30;
  const insights = quizId
    ? await loadInsights({ quizId, questionId: url.searchParams.get("question") ?? "", days })
    : null;
  return { surveys, quizId, days, insights };
};

const PALETTE = ["#0b5cab", "#44474d", "#3cb44b", "#f58231", "#7b7de0", "#f0577b", "#e6c619", "#14a3a3", "#d33f3f", "#8bc34a"];
const nf = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const TYPE_LABEL: Record<string, string> = {
  single: "Multiple Choice", multi: "Multiple Choice", dropdown: "Dropdown", image: "Image Choice", yesno: "Yes / No",
  text: "Free Text", email: "Email", phone: "Phone", nps: "NPS", csat: "CSAT", stars: "Star Rating", ymm: "Vehicle Fitment",
};

function Spark({ values, color }: { values: number[]; color: string }) {
  const W = 60, H = 20, max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * W},${H - 2 - (v / max) * (H - 4)}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${H}`} width={60} height={20}><polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" /></svg>;
}

function Donut({ items, total }: { items: { value: number; color: string; label: string; share: number }[]; total: number }) {
  const R = 70, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <svg viewBox="0 0 340 220" width="100%" style={{ maxWidth: 440 }} role="img" aria-label="Answer distribution">
      <g transform="translate(170 110)">
        {items.map((it, i) => {
          const len = (it.value / (total || 1)) * C;
          const mid = ((acc + len / 2) / C) * 2 * Math.PI - Math.PI / 2;
          const el = (
            <g key={i}>
              <circle r={R} fill="none" stroke={it.color} strokeWidth="28" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90)" />
              {it.share >= 3 ? (
                <text x={Math.cos(mid) * (R + 30)} y={Math.sin(mid) * (R + 30) + 4} fontSize="10" textAnchor={Math.cos(mid) >= 0 ? "start" : "end"} fill="#444">
                  {it.label.length > 22 ? it.label.slice(0, 21) + "…" : it.label} {it.share}%
                </text>
              ) : null}
            </g>
          );
          acc += len;
          return el;
        })}
        <text textAnchor="middle" y="2" fontSize="22" fontWeight="700">{nf.format(total)}</text>
        <text textAnchor="middle" y="18" fontSize="9" letterSpacing="1" fill="#6d7175">ANSWERS</text>
      </g>
    </svg>
  );
}

export default function Insights() {
  const { surveys, quizId, days, insights } = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [sort, setSort] = useState<"high" | "low" | "alpha">("high");
  const [view, setView] = useState<"donut" | "bar">("donut");
  const go = (patch: Record<string, string>): void => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    void navigate(`?${next.toString()}`);
  };
  const val = (e: Event): string => (e.currentTarget as unknown as { value?: string }).value ?? "";

  if (!insights) {
    return (
      <s-page heading="Insights">
        <s-section><s-text color="subdued">Create a survey first to see insights.</s-text></s-section>
      </s-page>
    );
  }
  const qs = insights.questions;
  const qi = Math.max(0, qs.findIndex((q) => q.id === insights.question?.id));
  const step = (n: number): void => go({ question: qs[(qi + n + qs.length) % qs.length]?.id ?? "" });
  const total = insights.options.reduce((n, o) => n + o.count, 0);
  const sorted = [...insights.options].sort((a, b) =>
    sort === "high" ? b.count - a.count : sort === "low" ? a.count - b.count : a.label.localeCompare(b.label));
  const colored = sorted.map((o, i) => ({ ...o, color: PALETTE[i % PALETTE.length]! }));
  const maxCount = Math.max(1, ...colored.map((o) => o.count));
  const isText = insights.question?.type === "text";
  const k = insights.kpis;
  const btn: React.CSSProperties = { border: "1px solid #c4cad4", background: "#fff", borderRadius: 8, width: 32, height: 30, cursor: "pointer" };

  return (
    <s-page heading="Insights" inlineSize="base">
      <s-section padding="base">
        <s-grid gridTemplateColumns="2fr 1fr" gap="base">
          <s-select label="Survey" value={quizId} onChange={(e: Event) => go({ quiz: val(e), question: "" })}>
            {surveys.map((s) => <s-option key={s.id} value={s.id} selected={s.id === quizId}>{s.name}</s-option>)}
          </s-select>
          <s-select label="Date range" value={String(days)} onChange={(e: Event) => go({ days: val(e) })}>
            {[7, 14, 30, 90].map((d) => <s-option key={d} value={String(d)} selected={d === days}>Last {d} days</s-option>)}
          </s-select>
        </s-grid>
      </s-section>

      <div style={{ border: "1px solid #c4cad4", borderRadius: 12, background: "#fff", overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "8px 12px", borderBottom: "1px solid #e1e4ea", background: "#f7f8fa" }}>
          <button type="button" style={btn} onClick={() => step(-1)} aria-label="Previous question">‹</button>
          <button type="button" style={btn} onClick={() => step(1)} aria-label="Next question">›</button>
        </div>
        <div style={{ padding: "14px 18px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ border: "1px solid #aab4c4", borderRadius: 8, padding: "2px 10px", fontSize: 13 }}>{TYPE_LABEL[insights.question?.type ?? ""] ?? insights.question?.type}</span>
            <span style={{ color: "#6d7175", fontSize: 13 }}><b style={{ color: "#222" }}>{qi + 1}</b> / {qs.length}</span>
          </div>
          <h2 style={{ margin: "10px 0 14px", fontSize: 18 }}>{insights.question?.title}</h2>
        </div>
        <div style={{ borderTop: "1px solid #e1e4ea", padding: "12px 18px", display: "flex", gap: 10, alignItems: "end" }}>
          {!isText ? (
            <div style={{ width: 200 }}>
              <s-select label="Sort" value={sort} onChange={(e: Event) => setSort(val(e) as typeof sort)}>
                <s-option value="high" selected={sort === "high"}>Results (high - low)</s-option>
                <s-option value="low" selected={sort === "low"}>Results (low - high)</s-option>
                <s-option value="alpha" selected={sort === "alpha"}>Alphabetical</s-option>
              </s-select>
            </div>
          ) : null}
          <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            <button type="button" style={{ ...btn, background: view === "donut" ? "#dbe8f8" : "#fff" }} onClick={() => setView("donut")} aria-label="Donut">◔</button>
            <button type="button" style={{ ...btn, background: view === "bar" ? "#dbe8f8" : "#fff" }} onClick={() => setView("bar")} aria-label="Bars">▮</button>
          </div>
        </div>

        {isText ? (
          <div style={{ padding: "0 18px 18px" }}>
            <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.5, marginBottom: 8 }}>WRITE-INS ({insights.writeIns.length})</div>
            {insights.writeIns.length === 0 ? <s-text color="subdued">No written answers in this period.</s-text> : insights.writeIns.map((w, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderTop: "1px solid #eef0f3", fontSize: 14 }}>
                <span>{w.text}</span><span style={{ color: "#6d7175", whiteSpace: "nowrap" }}>{new Date(w.at).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        ) : total === 0 ? (
          <div style={{ padding: "0 18px 18px" }}><s-text color="subdued">No answers in this period.</s-text></div>
        ) : (
          <div style={{ padding: "0 18px 18px" }}>
            {view === "donut" ? (
              <div style={{ display: "flex", justifyContent: "center" }}>
                <Donut total={total} items={colored.map((o) => ({ value: o.count, color: o.color, label: o.label, share: o.share }))} />
              </div>
            ) : null}
            <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.5, margin: "8px 0" }}>ANSWERS</div>
            {colored.map((o) => (
              <div key={o.key} style={{ borderBottom: "1px solid #eef0f3", padding: "8px 0 0" }}>
                <div style={{ display: "grid", gridTemplateColumns: "60px 1fr 70px 56px", alignItems: "center", gap: 8, fontSize: 14 }}>
                  <b>{nf.format(o.count)}</b>
                  <span>{o.label}</span>
                  <Spark values={o.daily} color={o.color} />
                  <span style={{ textAlign: "right", color: "#444" }}>{o.share}%</span>
                </div>
                <div style={{ height: 3, width: `${Math.max(2, (o.count / maxCount) * 100)}%`, background: o.color, marginTop: 6, borderRadius: 2 }} />
              </div>
            ))}
            {insights.writeIns.length ? (
              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.5, marginBottom: 6 }}>WRITE-INS ({insights.writeIns.length})</div>
                {insights.writeIns.map((w, i) => <div key={i} style={{ padding: "5px 0", borderTop: "1px solid #eef0f3", fontSize: 14 }}>{w.text}</div>)}
              </div>
            ) : null}
          </div>
        )}
      </div>
      <div style={{ marginTop: 12, color: "#6d7175", fontSize: 13 }}>
        {k.answers.value} answers · {k.participants.value} participants · last {days} days
      </div>
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
