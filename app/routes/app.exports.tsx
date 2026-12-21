import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useState } from "react";
import { useFetcher, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { isAdmin } from "../lib/roles";
import { useCsvDownload } from "../lib/downloadCsv";
import { META_COLUMNS } from "../lib/responsesShared";
import { createExport, deleteExport, getExport, listExports, runExport, updateExport } from "../lib/exports.server";

/** /app/exports — Zigpoll "Scheduled Exports": CSV by email on a daily/weekly schedule. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const admin = await isAdmin(request);
  const [exports_, surveys] = await Promise.all([
    listExports(session.shop),
    db.quiz.findMany({ orderBy: [{ type: "desc" }, { createdAt: "desc" }], select: { id: true, name: true } }),
  ]);
  return {
    admin,
    surveys,
    exports: exports_.map((e) => ({ ...e, lastRunAt: e.lastRunAt ? new Date(e.lastRunAt).toISOString() : null })),
    columns: META_COLUMNS.filter((c) => admin || !c.pii || c.key === "email").map((c) => ({ key: c.key, label: c.label })),
    emailReady: Boolean(process.env.RESEND_API_KEY && process.env.EXPORT_FROM_EMAIL),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const admin = await isAdmin(request);
  const f = await request.formData();
  const intent = String(f.get("intent"));
  const id = String(f.get("id") ?? "");
  if (intent === "add") {
    const quizId = String(f.get("quizId") ?? "");
    if (!quizId) return { ok: false, message: "Create a survey first" };
    await createExport(session.shop, quizId, Number(f.get("tz") ?? 0) || 0);
    return { ok: true, message: "Schedule added" };
  }
  if (intent === "delete") {
    await deleteExport(id, session.shop);
    return { ok: true, message: "Removed" };
  }
  if (intent === "save" || intent === "send") {
    const recipients = String(f.get("recipients") ?? "")
      .split(/[,\s;]+/)
      .map((x) => x.trim())
      .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    const cols = String(f.get("cols") ?? "");
    await updateExport(id, session.shop, {
      quizId: String(f.get("quizId")),
      frequency: f.get("frequency") === "daily" ? "daily" : "weekly",
      weekday: Math.min(6, Math.max(0, Number(f.get("weekday") ?? 1) || 0)),
      hour: Math.min(23, Math.max(0, Number(f.get("hour") ?? 7) || 0)),
      tzOffsetMin: Number(f.get("tz") ?? 0) || 0,
      lastDays: Math.min(365, Math.max(1, Number(f.get("lastDays") ?? 21) || 21)),
      columns: f.get("colMode") === "certain" ? cols.split(",").filter(Boolean) : null,
      recipients,
      includePii: admin && f.get("includePii") === "1",
      enabled: f.get("enabled") !== "0",
    });
    if (intent === "send") {
      const e = await getExport(id);
      if (!e || e.shop !== session.shop) return { ok: false, message: "Not found" };
      if (e.recipients.length === 0) return { ok: false, message: "Add a recipient first" };
      return { ok: true, message: await runExport(e) };
    }
    return { ok: true, message: "Saved" };
  }
  return { ok: false, message: "Unknown action" };
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TZ = Array.from({ length: 27 }, (_, i) => (i - 12) * 60).concat([330, 345, -210]).sort((a, b) => a - b);
const tzLabel = (m: number): string => `UTC${m >= 0 ? "+" : "-"}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? ":" + String(Math.abs(m) % 60) : ""}`;
const card: React.CSSProperties = { border: "1px solid #c4cad4", borderRadius: 12, background: "#fff", padding: "16px 20px", marginBottom: 14 };
const h: React.CSSProperties = { margin: "0 0 8px", fontSize: 17, fontWeight: 600 };
const row: React.CSSProperties = { display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap", marginBottom: 14 };

type Data = ReturnType<typeof useLoaderData<typeof loader>>;

function ExportCard({ e, data }: { e: Data["exports"][number]; data: Data }) {
  const fetcher = useFetcher<typeof action>();
  const csv = useCsvDownload();
  const [quizId, setQuizId] = useState(e.quizId);
  const [colMode, setColMode] = useState<"all" | "certain">(e.columns ? "certain" : "all");
  const [cols, setCols] = useState<string[]>(e.columns ?? data.columns.map((c) => c.key));
  const [lastDays, setLastDays] = useState(String(e.lastDays));
  const [frequency, setFrequency] = useState(e.frequency);
  const [weekday, setWeekday] = useState(String(e.weekday));
  const [hour12, setHour12] = useState(String(e.hour % 12 === 0 ? 12 : e.hour % 12));
  const [pm, setPm] = useState(e.hour >= 12);
  const [tz, setTz] = useState(String(e.tzOffsetMin));
  const [recipients, setRecipients] = useState(e.recipients.join(", "));
  const [pii, setPii] = useState(e.includePii);
  const [enabled, setEnabled] = useState(e.enabled);
  const hour24 = (Number(hour12) % 12) + (pm ? 12 : 0);
  const val = (ev: Event): string => (ev.currentTarget as unknown as { value?: string }).value ?? "";
  const submit = (intent: string): void => void
    fetcher.submit(
      { intent, id: e.id, quizId, colMode, cols: cols.join(","), lastDays, frequency, weekday, hour: String(hour24), tz, recipients, includePii: pii ? "1" : "0", enabled: enabled ? "1" : "0" },
      { method: "post" },
    );
  const busy = fetcher.state !== "idle";
  const testPath = `/app/responses/export?quiz=${quizId}&days=${lastDays}${colMode === "certain" ? `&cols=${cols.join(",")}` : ""}${pii ? "&pii=1" : ""}`;

  return (
    <div style={card}>
      <h3 style={h}>What should we automate?</h3>
      <div style={row}>
        <div style={{ width: 260 }}>
          <s-select label="Export CSV for" value={quizId} onChange={(ev: Event) => setQuizId(val(ev))}>
            {data.surveys.map((s) => <s-option key={s.id} value={s.id} selected={s.id === quizId}>{s.name}</s-option>)}
          </s-select>
        </div>
        <div style={{ width: 170 }}>
          <s-select label="Including" value={colMode} onChange={(ev: Event) => setColMode(val(ev) as "all" | "certain")}>
            <s-option value="all" selected={colMode === "all"}>all columns</s-option>
            <s-option value="certain" selected={colMode === "certain"}>certain columns</s-option>
          </s-select>
        </div>
        <div style={{ width: 130 }}>
          <s-text-field label="From the last (days)" value={lastDays} onInput={(ev: Event) => setLastDays(val(ev))} />
        </div>
      </div>
      {colMode === "certain" ? (
        <details style={{ marginBottom: 14 }}>
          <summary style={{ cursor: "pointer" }}>Include {cols.length} columns</summary>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4, padding: 10 }}>
            {data.columns.map((c) => (
              <label key={c.key} style={{ fontSize: 13, display: "flex", gap: 6 }}>
                <input type="checkbox" checked={cols.includes(c.key)} onChange={() => setCols(cols.includes(c.key) ? cols.filter((k) => k !== c.key) : [...cols, c.key])} />
                {c.label}
              </label>
            ))}
          </div>
        </details>
      ) : null}

      <h3 style={h}>When should we run it?</h3>
      <div style={row}>
        <div style={{ width: 120 }}>
          <s-select label="Repeat" value={frequency} onChange={(ev: Event) => setFrequency(val(ev) as "daily" | "weekly")}>
            <s-option value="daily" selected={frequency === "daily"}>Daily</s-option>
            <s-option value="weekly" selected={frequency === "weekly"}>Weekly</s-option>
          </s-select>
        </div>
        {frequency === "weekly" ? (
          <div style={{ width: 150 }}>
            <s-select label="Every" value={weekday} onChange={(ev: Event) => setWeekday(val(ev))}>
              {DAYS.map((d, i) => <s-option key={d} value={String(i)} selected={String(i) === weekday}>{d}</s-option>)}
            </s-select>
          </div>
        ) : null}
        <div style={{ width: 90 }}>
          <s-select label="At" value={hour12} onChange={(ev: Event) => setHour12(val(ev))}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <s-option key={n} value={String(n)} selected={String(n) === hour12}>{n}</s-option>)}
          </s-select>
        </div>
        <div style={{ width: 90 }}>
          <s-select label=" " value={pm ? "pm" : "am"} onChange={(ev: Event) => setPm(val(ev) === "pm")}>
            <s-option value="am" selected={!pm}>AM</s-option>
            <s-option value="pm" selected={pm}>PM</s-option>
          </s-select>
        </div>
        <div style={{ width: 150 }}>
          <s-select label="Timezone" value={tz} onChange={(ev: Event) => setTz(val(ev))}>
            {TZ.map((m) => <s-option key={m} value={String(m)} selected={String(m) === tz}>{tzLabel(m)}</s-option>)}
          </s-select>
        </div>
      </div>

      <h3 style={h}>Who should we notify?</h3>
      <div style={{ maxWidth: 520, marginBottom: 10 }}>
        <s-text-field label="Recipients (comma separated emails)" value={recipients} onInput={(ev: Event) => setRecipients(val(ev))} />
      </div>
      {data.admin ? (
        <div style={{ marginBottom: 10 }}>
          <s-checkbox label="Include customer name, phone and customer id (PII)" checked={pii ? true : undefined}
            onChange={(ev: Event) => setPii(Boolean((ev.currentTarget as unknown as { checked?: boolean }).checked))} />
        </div>
      ) : null}
      <div style={{ marginBottom: 10 }}>
        <s-checkbox label="Enabled" checked={enabled ? true : undefined}
          onChange={(ev: Event) => setEnabled(Boolean((ev.currentTarget as unknown as { checked?: boolean }).checked))} />
      </div>

      <div style={{ borderTop: "1px solid #e1e4ea", paddingTop: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <s-button variant="primary" loading={busy} onClick={() => submit("save")}>Save changes</s-button>
        <s-button icon="export" loading={csv.busy === e.id} onClick={() => void csv.run(e.id, testPath, "scheduled-export-test.csv")}>Test Export</s-button>
        <s-button disabled={busy} onClick={() => submit("send")}>Send now</s-button>
        <s-button tone="critical" variant="tertiary" disabled={busy}
          onClick={() => fetcher.submit({ intent: "delete", id: e.id }, { method: "post" })}>Remove</s-button>
        <span style={{ marginLeft: "auto", fontSize: 12, color: "#6d7175" }}>
          {fetcher.data?.message ?? (e.lastStatus ? `Last run: ${e.lastStatus}` : "Never run")}
          {e.lastRunAt && !fetcher.data ? ` · ${new Date(e.lastRunAt).toLocaleString()}` : ""}
        </span>
      </div>
    </div>
  );
}

export default function Exports() {
  const data = useLoaderData<typeof loader>();
  const add = useFetcher();
  return (
    <s-page heading="Scheduled Exports" inlineSize="base">
      {!data.emailReady ? (
        <s-banner tone="warning" heading="Email delivery not configured">
          Schedules are saved and Test Export downloads the CSV, but emails are only sent once RESEND_API_KEY and EXPORT_FROM_EMAIL are set on the server.
        </s-banner>
      ) : null}
      {data.exports.map((e) => <ExportCard key={e.id} e={e} data={data} />)}
      <s-button icon="plus" loading={add.state !== "idle"}
        onClick={() => add.submit({ intent: "add", quizId: data.surveys[0]?.id ?? "", tz: String(-new Date().getTimezoneOffset()) }, { method: "post" })}>
        Add Scheduled Export
      </s-button>
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
