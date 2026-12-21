import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { isAdmin } from "../lib/roles";
import { useCsvDownload } from "../lib/downloadCsv";
import { loadDashboard } from "../lib/dashboard.server";

/**
 * /app — Dashboard (Zigpoll "Dashboard" parity): engagement KPIs with
 * sparklines, responses per day, "How customers found you" donut with
 * revenue, "Said vs tracked", "No tracked source" and recent responses.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const url = new URL(request.url);
  const admin = await isAdmin(request);
  const dash = await loadDashboard({ recentQuizId: url.searchParams.get("quiz") ?? "", includePii: admin });
  return dash;
};

const PALETTE = ["#2a6fdb", "#f59e5b", "#2fa84f", "#6b6f76", "#8b5cf6", "#e0457b", "#0ea5a4"];
function fmtMoney(v: string, cur?: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: cur || "USD" }).format(n);
  } catch {
    return n.toFixed(2);
  }
}
const nf = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const card: React.CSSProperties = { border: "1px solid #d5dbe4", borderRadius: 12, background: "#fff", padding: 14 };
const pill: React.CSSProperties = { border: "1px solid #b8c0cc", borderRadius: 8, padding: "1px 8px", fontSize: 12, marginRight: 8, whiteSpace: "nowrap" };

function trend(v: number, p: number): string {
  if (!p) return v ? "new" : "";
  const d = Math.round(((v - p) / p) * 100);
  return `${d >= 0 ? "↑" : "↓"} ${Math.abs(d)}%`;
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const W = 160, H = 34, max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * W},${H - 2 - (v / max) * (H - 6)}`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none">
      <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} fill={color} opacity="0.12" />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.8" />
    </svg>
  );
}

function Donut({ parts }: { parts: { value: number; color: string }[] }) {
  const total = parts.reduce((n, p) => n + p.value, 0) || 1;
  let acc = 0;
  const R = 40, C = 2 * Math.PI * R;
  return (
    <svg viewBox="0 0 100 100" width="130" height="130" role="img" aria-label="Distribution">
      {parts.map((p, i) => {
        const len = (p.value / total) * C;
        const el = (
          <circle key={i} cx="50" cy="50" r={R} fill="none" stroke={p.color} strokeWidth="18"
            strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 50 50)" />
        );
        acc += len;
        return el;
      })}
    </svg>
  );
}

function AreaChart({ days, values }: { days: string[]; values: number[] }) {
  const W = 700, H = 190, pl = 34, pb = 22, pt = 8, pr = 6;
  const max = Math.max(1, ...values);
  const x = (i: number): number => pl + (i / Math.max(1, values.length - 1)) * (W - pl - pr);
  const y = (v: number): number => pt + (1 - v / max) * (H - pt - pb);
  const pts = values.map((v, i) => `${x(i)},${y(v)}`);
  const every = Math.ceil(days.length / 5);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Responses per day">
      {[0, Math.round(max / 2), max].map((t) => (
        <g key={t}>
          <line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} stroke="#e6e9ee" strokeDasharray="3 3" />
          <text x={pl - 6} y={y(t) + 4} fontSize="10" textAnchor="end" fill="#6d7175">{t}</text>
        </g>
      ))}
      <polygon points={`${x(0)},${y(0)} ${pts.join(" ")} ${x(values.length - 1)},${y(0)}`} fill="#2a6fdb" opacity="0.12" />
      <polyline points={pts.join(" ")} fill="none" stroke="#2a6fdb" strokeWidth="2" />
      {days.map((d, i) => i % every === 0 ? (
        <text key={d} x={x(i)} y={H - 5} fontSize="10" textAnchor="middle" fill="#6d7175">{d.slice(5)}</text>
      ) : null)}
    </svg>
  );
}

export default function Dashboard() {
  const d = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const csv = useCsvDownload();
  const kp = [
    { label: "ANSWERS", k: d.kpis.answers, color: "#2a6fdb" },
    { label: "WRITE-INS", k: d.kpis.writeIns, color: "#e0457b" },
    { label: "PARTICIPANTS", k: d.kpis.participants, color: "#2fa84f" },
  ];
  const ch = d.channel;
  const top = ch?.options.slice(0, 4) ?? [];
  const otherCount = (ch?.options.slice(4) ?? []).reduce((n, o) => n + o.count, 0);
  const donutParts = [
    ...top.map((o, i) => ({ value: o.count, color: PALETTE[i]! })),
    ...(otherCount ? [{ value: otherCount, color: "#c9ced6" }] : []),
  ];
  const val = (e: Event): string => (e.currentTarget as unknown as { value?: string }).value ?? "";

  return (
    <s-page heading="Dashboard" inlineSize="large">
      <s-button slot="primary-action" variant="primary" href="/app/quizzes">New survey</s-button>
      <s-button slot="secondary-actions" icon="export" loading={csv.busy === "all"}
        onClick={() => void csv.run("all", "/app/export", "quizzes-and-surveys.csv")}>
        Export to CSV
      </s-button>

      <s-section heading="Explore engagement across surveys">
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.1fr)", gap: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 10, alignContent: "start" }}>
            {kp.map((c) => (
              <div key={c.label} style={card}>
                <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.4 }}>{c.label}</div>
                <div style={{ fontSize: 26, fontWeight: 700 }}>
                  {nf.format(c.k.value)}{" "}
                  <span style={{ fontSize: 11, color: "#1a7f37", background: "#e6f4ea", borderRadius: 6, padding: "1px 5px" }}>
                    {trend(c.k.value, c.k.previous)}
                  </span>
                </div>
                <Spark values={c.k.spark} color={c.color} />
              </div>
            ))}
            <div style={{ ...card, gridColumn: "1 / -1", background: "#f4f3fb", borderColor: "#c9c4ee" }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Insight</div>
              <div style={{ fontSize: 13 }}>
                {ch && ch.options[0]
                  ? `"${ch.options[0].label}" is the top answer to "${ch.title}" (${ch.options[0].share}% of ${ch.answers} answers in the last 30 days).`
                  : "Answers will appear here once customers complete a survey."}
              </div>
            </div>
          </div>
          <div style={card}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "#2a6fdb" }}>RESPONSES <span style={{ color: "#6d7175" }}>{d.totalResponses} / ∞</span></div>
            <AreaChart days={d.days} values={d.responsesPerDay} />
            <div style={{ fontSize: 12, color: "#6d7175" }}>Responses / Day · last 30 days</div>
          </div>
        </div>
      </s-section>

      <s-section heading="What customers are telling you">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 14 }}>
          <div style={card}>
            <div style={{ fontWeight: 600 }}>How customers found you</div>
            <div style={{ fontSize: 12, color: "#6d7175", marginBottom: 8 }}>{ch?.answers ?? 0} answers · last 30 days</div>
            {ch && ch.options.length ? (
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <Donut parts={donutParts} />
                <div style={{ flex: 1, fontSize: 13 }}>
                  {top.map((o, i) => (
                    <div key={o.key} style={{ display: "flex", justifyContent: "space-between", gap: 6, padding: "3px 0", borderBottom: `2px solid ${PALETTE[i]}22` }}>
                      <span><b>{o.count}</b> {o.label}</span>
                      <span style={{ color: "#6d7175" }}>{o.revenue ? `${ch.currency} ${nf.format(o.revenue)} · ` : ""}{o.share}%</span>
                    </div>
                  ))}
                  {otherCount ? <div style={{ color: "#9aa0a8", padding: "3px 0" }}>{otherCount} other channels</div> : null}
                </div>
              </div>
            ) : <s-text color="subdued">No answers yet.</s-text>}
          </div>

          <div style={card}>
            <div style={{ fontWeight: 600 }}>Said vs tracked</div>
            <div style={{ fontSize: 12, color: "#6d7175", marginBottom: 8 }}>{d.saidVsTracked.orders} orders · last 30 days</div>
            {d.saidVsTracked.rows.length && d.saidVsTracked.hasTracking ? (
              <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
                <thead><tr style={{ color: "#6d7175", textAlign: "left" }}><th>Channel</th><th>Said</th><th>Tracked</th><th>Gap</th></tr></thead>
                <tbody>
                  {d.saidVsTracked.rows.slice(0, 6).map((r) => (
                    <tr key={r.channel}>
                      <td>{r.channel}</td><td>{r.said}%</td><td>{r.tracked}%</td>
                      <td style={{ color: r.gap >= 0 ? "#1a7f37" : "#b42318" }}>{r.gap >= 0 ? "+" : ""}{r.gap}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <s-text color="subdued">{d.saidVsTracked.orders ? "Shopify has no tracked source for these orders yet, so there is nothing to compare." : "Needs responses linked to orders."}</s-text>}
          </div>

          <div style={card}>
            <div style={{ fontWeight: 600 }}>No tracked source</div>
            <div style={{ fontSize: 12, color: "#6d7175", marginBottom: 8 }}>
              {d.noTracked.orders} orders · {d.noTracked.total ? Math.round((d.noTracked.orders / d.noTracked.total) * 100) : 0}% of compared orders
            </div>
            {d.noTracked.options.length ? d.noTracked.options.slice(0, 6).map((o, i) => (
              <div key={o.label} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "3px 0", borderBottom: `2px solid ${PALETTE[i % 7]}22` }}>
                <span><b>{o.count}</b> {o.label}</span>
              </div>
            )) : <s-text color="subdued">Every order had a tracked source.</s-text>}
          </div>
        </div>
      </s-section>

      <s-section heading="Recent responses">
        <div style={{ marginBottom: 10, maxWidth: 320 }}>
          <s-select label="Survey" value={d.recentQuizId}
            onChange={(e: Event) => void navigate(`?quiz=${val(e)}`)}>
            <s-option value="" selected={!d.recentQuizId}>All surveys</s-option>
            {d.surveys.map((s) => (
              <s-option key={s.id} value={s.id} selected={s.id === d.recentQuizId}>{s.name}</s-option>
            ))}
          </s-select>
        </div>
        {d.recent.length === 0 ? <s-text color="subdued">No responses yet.</s-text> : (
          <div style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 8 }}>
            {d.recent.map((r) => (
              <div key={r.id} style={{ ...card, minWidth: 380, maxWidth: 380, maxHeight: 250, overflowY: "auto" }}>
                <div style={{ fontSize: 11, color: "#6d7175", textAlign: "right" }}>
                  {new Date(r.submittedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                </div>
                {Object.entries(r.answers).filter(([, v]) => v).map(([qid, v]) => (
                  <div key={qid} style={{ margin: "4px 0", fontSize: 13 }}>
                    <span style={pill}>{(d.questionTitles[qid] ?? qid).slice(0, 26)}{(d.questionTitles[qid] ?? qid).length > 26 ? "…" : ""}</span>{v}
                  </div>
                ))}
                <div style={{ borderTop: "1px solid #e6e9ee", marginTop: 8, paddingTop: 6, fontSize: 13, color: "#555" }}>
                  {([
                    ["Customer Email", r.email],
                    ["Order Number", r.meta.orderNumber],
                    ["Order Total", r.meta.orderTotal ? fmtMoney(r.meta.orderTotal, r.meta.currencyCode) : undefined],
                    ["Currency Code", r.meta.currencyCode],
                    ["Country", r.meta.country],
                    ["Attribution Source", r.meta.attributionSource],
                  ] as [string, string | undefined][]).filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} style={{ margin: "3px 0" }}><span style={pill}>{k}</span>{v}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </s-section>

      <s-section heading="Analyze individual surveys">
        <s-stack direction="inline" gap="base">
          <s-link href="/app/insights">Open Insights (per-question charts)</s-link>
          <s-link href="/app/responses">Open Responses (answers table)</s-link>
          <s-link href="/app/quizzes">Manage surveys</s-link>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
