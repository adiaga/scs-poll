import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useState } from "react";
import { useLoaderData, useNavigate, useRouteError, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { loadCharts } from "../lib/charts.server";

/** /app/charts — Zigpoll "Charts" parity (no AI): answers over time, answers by reported channel, answer × channel matrix. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const u = new URL(request.url).searchParams;
  const days = [7, 14, 30, 90].includes(Number(u.get("days"))) ? Number(u.get("days")) : 30;
  const data = await loadCharts({
    quizId: u.get("quiz") ?? "",
    questionId: u.get("question") ?? "",
    days,
    granularity: u.get("gran") === "week" ? "week" : "day",
    metric: u.get("metric") === "revenue" ? "revenue" : "answers",
    groupByAnswer: u.get("group") === "1",
  });
  return { ...data, days, gran: u.get("gran") === "week" ? "week" : "day", metric: u.get("metric") === "revenue" ? "revenue" : "answers", compare: u.get("compare") === "1", group: u.get("group") === "1" };
};

const PALETTE = ["#2a6fdb", "#2b2f36", "#9aa3b2", "#e0457b", "#2fa84f", "#f5a524", "#8b5cf6", "#0ea5a4"];
const nf = new Intl.NumberFormat();
const box: React.CSSProperties = { border: "1px solid #d5dbe4", borderRadius: 12, background: "#fff" };

function LineChart({ buckets, series, previous }: { buckets: string[]; series: { label: string; color: string; values: number[]; previous: number[] }[]; previous: boolean }) {
  const W = 960, H = 280, pl = 40, pr = 10, pt = 10, pb = 26;
  const max = Math.max(1, ...series.flatMap((s) => [...s.values, ...(previous ? s.previous : [])]));
  const x = (i: number): number => pl + (i / Math.max(1, buckets.length - 1)) * (W - pl - pr);
  const y = (v: number): number => pt + (1 - v / max) * (H - pt - pb);
  const path = (vals: number[]): string => vals.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const every = Math.ceil(buckets.length / 10);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Answers over time">
      {[0, Math.round(max / 2), max].map((t) => (
        <g key={t}>
          <line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke="#e6e9ee" strokeDasharray="3 3" />
          <text x={pl - 6} y={y(t) + 4} fontSize="11" textAnchor="end" fill="#6d7175">{t}</text>
        </g>
      ))}
      {series.map((s, i) => (
        <g key={s.label}>
          <polygon points={`${x(0)},${y(0)} ${path(s.values)} ${x(s.values.length - 1)},${y(0)}`} fill={s.color} opacity={i === 0 ? 0.14 : 0.08} />
          {previous ? <polyline points={path(s.previous)} fill="none" stroke={s.color} strokeWidth="1.5" strokeDasharray="4 4" opacity="0.6" /> : null}
          <polyline points={path(s.values)} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round" />
        </g>
      ))}
      {buckets.map((b, i) => i % every === 0 ? <text key={b} x={x(i)} y={H - 6} fontSize="11" textAnchor="middle" fill="#6d7175">{b.slice(5)}</text> : null)}
    </svg>
  );
}

export default function Charts() {
  const d = useLoaderData<typeof loader>();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const [hidden, setHidden] = useState<string[] | null>(null);
  const [open, setOpen] = useState<string[]>([]);
  const go = (patch: Record<string, string>): void => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) (v ? n.set(k, v) : n.delete(k));
    void navigate(`?${n.toString()}`);
  };
  const val = (e: Event): string => (e.currentTarget as unknown as { value?: string }).value ?? "";
  const money = (n: number): string => `${d.currency === "USD" ? "$" : d.currency + " "}${nf.format(Math.round(n))}`;
  // Zigpoll shows the top two answers by default; the legend toggles the rest.
  const visible = (label: string, i: number): boolean => (hidden === null ? i < 2 : !hidden.includes(label));
  const toggle = (label: string): void => {
    const all = d.series.map((s) => s.label);
    const shown = all.filter((l, i) => visible(l, i));
    setHidden(all.filter((l) => (l === label ? shown.includes(l) : !shown.includes(l))));
  };
  const shownSeries = d.series.map((s, i) => ({ ...s, color: PALETTE[i % PALETTE.length]!, on: visible(s.label, i) })).filter((s) => s.on);
  const maxCell = Math.max(1, ...d.matrix.rows.flatMap((r) => r.cells));
  const th: React.CSSProperties = { textAlign: "left", fontSize: 12, color: "#6d7175", fontWeight: 600, padding: "8px 10px" };
  const td: React.CSSProperties = { padding: "8px 10px", fontSize: 13, borderTop: "1px solid #eef0f3" };

  return (
    <s-page heading="Charts" inlineSize="large">
      <s-section padding="base">
        <s-grid gridTemplateColumns="1fr 1fr" gap="base">
          <s-select label="Survey" value={d.quizId} onChange={(e: Event) => go({ quiz: val(e), question: "" })}>
            {d.surveys.map((s) => <s-option key={s.id} value={s.id} selected={s.id === d.quizId}>{s.name}</s-option>)}
          </s-select>
          <s-select label="Question" value={d.question?.id ?? ""} onChange={(e: Event) => go({ question: val(e) })}>
            {d.questions.map((q) => <s-option key={q.id} value={q.id} selected={q.id === d.question?.id}>{q.title}</s-option>)}
          </s-select>
        </s-grid>
      </s-section>

      <s-section heading="Answers Over Time">
        <div style={{ display: "grid", gridTemplateColumns: "150px 150px 190px auto auto", gap: 12, alignItems: "end", marginBottom: 8 }}>
          <s-select label="Interval" value={d.gran} onChange={(e: Event) => go({ gran: val(e) })}>
            <s-option value="day" selected={d.gran === "day"}>Day</s-option>
            <s-option value="week" selected={d.gran === "week"}>Week</s-option>
          </s-select>
          <s-select label="Metric" value={d.metric} onChange={(e: Event) => go({ metric: val(e) })}>
            <s-option value="answers" selected={d.metric === "answers"}>Answers</s-option>
            <s-option value="revenue" selected={d.metric === "revenue"}>Revenue</s-option>
          </s-select>
          <s-select label="Date range" value={String(d.days)} onChange={(e: Event) => go({ days: val(e) })}>
            {[7, 14, 30, 90].map((n) => <s-option key={n} value={String(n)} selected={n === d.days}>Last {n} days</s-option>)}
          </s-select>
          <s-checkbox label="Compare to previous period" checked={d.compare ? true : undefined}
            onChange={(e: Event) => go({ compare: (e.currentTarget as unknown as { checked?: boolean }).checked ? "1" : "" })} />
          <s-text color="subdued">{d.from} – {d.to}</s-text>
        </div>
        <div style={{ ...box, padding: 12 }}>
          {d.series.length === 0 ? <s-text color="subdued">No answers in this period.</s-text> : (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 12, marginBottom: 6 }}>
                {d.series.map((s, i) => (
                  <button key={s.label} type="button" onClick={() => toggle(s.label)}
                    style={{ all: "unset", cursor: "pointer", opacity: visible(s.label, i) ? 1 : 0.45 }}>
                    <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: PALETTE[i % PALETTE.length], marginRight: 5 }} />
                    <b>{s.label}</b> · {d.metric === "revenue" ? money(s.total) : nf.format(s.total)}
                  </button>
                ))}
              </div>
              <LineChart buckets={d.buckets} series={shownSeries} previous={d.compare} />
            </>
          )}
        </div>
      </s-section>

      <s-section heading="Answers by">
        <div style={{ display: "flex", gap: 12, alignItems: "end", marginBottom: 8 }}>
          <s-text>{d.group ? "Raw answer" : "Reported Channel"}</s-text>
          <s-checkbox label="Group by answer" checked={d.group ? true : undefined}
            onChange={(e: Event) => go({ group: (e.currentTarget as unknown as { checked?: boolean }).checked ? "1" : "" })} />
        </div>
        <s-text color="subdued">Answers split by what each customer said. Expand a row to see its answers.</s-text>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0,1fr))", gap: 10, margin: "10px 0" }}>
          {[
            { l: "ANSWERS WITH A CHANNEL", v: `${d.kpis.withChannelPct}%`, s: `${d.kpis.answers} of ${d.kpis.answers} answers`, hi: true },
            { l: "SURVEYED", v: nf.format(d.kpis.surveyed), s: `${d.kpis.answeredPct}% answered` },
            { l: "EARLIER WRITE-INS, NOT READ", v: "0", s: `${money(0)} attributed` },
            { l: "TOP REPORTED CHANNEL", v: d.kpis.topChannel, s: `${d.kpis.topShare}% of answers · ${money(d.kpis.topAov)} AOV` },
            { l: "DISTINCT VALUES", v: String(d.kpis.distinct), s: "in this range" },
          ].map((c) => (
            <div key={c.l} style={{ ...box, padding: 12, background: c.hi ? "#fdeef3" : "#fff", borderColor: c.hi ? "#e9a4bd" : "#d5dbe4" }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: c.hi ? "#c0245c" : "#444" }}>{c.l}</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{c.v}</div>
              <div style={{ fontSize: 12, color: "#6d7175" }}>{c.s}</div>
            </div>
          ))}
        </div>
        <div style={{ ...box, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>{d.group ? "ANSWER" : "REPORTED CHANNEL"}</th>
                <th style={th}>ANSWERS</th><th style={th} />
                <th style={th}>SHARE</th>
                <th style={{ ...th, textAlign: "right" }}>ATTRIBUTED REVENUE</th>
                <th style={{ ...th, textAlign: "right" }}>AOV</th>
                <th style={th}>TOP ANSWER</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => {
                const isOpen = open.includes(r.label);
                return (
                  <>
                    <tr key={r.label} style={{ cursor: "pointer" }} onClick={() => setOpen(isOpen ? open.filter((x) => x !== r.label) : [...open, r.label])}>
                      <td style={td}><span style={{ color: "#8a8f98" }}>{isOpen ? "⌄" : "›"}</span> <b>{r.label}</b></td>
                      <td style={td}>{nf.format(r.count)}</td>
                      <td style={td}><span style={{ display: "inline-block", height: 6, width: `${Math.max(3, r.share * 0.6)}px`, background: "#c0245c", borderRadius: 3 }} /></td>
                      <td style={td}>{r.share}%</td>
                      <td style={{ ...td, textAlign: "right" }}>{r.revenue ? money(r.revenue) : "—"}</td>
                      <td style={{ ...td, textAlign: "right" }}>{r.aov ? `${d.currency === "USD" ? "$" : ""}${r.aov.toFixed(2)}` : "—"}</td>
                      <td style={td}>{r.topAnswer} <span style={{ color: "#9aa0a8" }}>{r.topShare}%</span></td>
                    </tr>
                    {isOpen ? r.children.map((c) => (
                      <tr key={r.label + c.label} style={{ background: "#f7f8fa" }}>
                        <td style={{ ...td, paddingLeft: 32 }}>{c.label}</td>
                        <td style={td}>{c.count}</td><td style={td} />
                        <td style={td}>{r.count ? Math.round((c.count / r.count) * 1000) / 10 : 0}%</td>
                        <td style={{ ...td, textAlign: "right" }}>{c.revenue ? money(c.revenue) : "—"}</td>
                        <td style={td} /><td style={td} />
                      </tr>
                    )) : null}
                  </>
                );
              })}
              <tr>
                <td style={{ ...td, fontWeight: 700 }}>All {d.group ? "answers" : "reported channels"}</td>
                <td style={{ ...td, fontWeight: 700 }}>{nf.format(d.totals.count)}</td><td style={td} />
                <td style={{ ...td, fontWeight: 700 }}>{d.totals.count ? "100.0%" : ""}</td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{d.totals.revenue ? money(d.totals.revenue) : "—"}</td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{d.totals.aov ? `$${d.totals.aov.toFixed(2)}` : "—"}</td>
                <td style={td} />
              </tr>
            </tbody>
          </table>
        </div>

        {d.matrix.rows.length ? (
          <div style={{ ...box, marginTop: 14, padding: 12, overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 3, textAlign: "center", fontSize: 12 }}>
              <thead>
                <tr><th />{d.matrix.columns.map((c) => <th key={c} style={{ fontWeight: 500, color: "#555" }}>{c}</th>)}<th style={{ fontWeight: 500, color: "#555" }}>Total</th></tr>
              </thead>
              <tbody>
                {d.matrix.rows.map((r) => (
                  <tr key={r.label}>
                    <td style={{ textAlign: "right", color: "#555", paddingRight: 8, whiteSpace: "nowrap" }}>{r.label}</td>
                    {r.cells.map((n, i) => (
                      <td key={i} style={{ background: n ? `rgba(192,36,92,${0.12 + (n / maxCell) * 0.8})` : "#f4f5f7", color: n / maxCell > 0.6 ? "#fff" : "#222", padding: "7px 4px", borderRadius: 3 }}>{n}</td>
                    ))}
                    <td style={{ background: "#f4f5f7", padding: "7px 4px", borderRadius: 3 }}>{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </s-section>
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
