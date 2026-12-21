import { Prisma } from "@prisma/client";
import db from "../db.server";
import { buildResponsesCsv } from "./responses.server";

/**
 * Scheduled CSV exports (Zigpoll "Scheduled Exports"). Uses raw SQL so the
 * feature works without regenerating the Prisma client.
 */
export interface ScheduledExport {
  id: string;
  shop: string;
  quizId: string;
  frequency: "daily" | "weekly";
  weekday: number;
  hour: number;
  tzOffsetMin: number;
  lastDays: number;
  columns: string[] | null;
  recipients: string[];
  includePii: boolean;
  enabled: boolean;
  lastRunAt: Date | null;
  lastStatus: string | null;
}

export async function listExports(shop: string): Promise<ScheduledExport[]> {
  return db.$queryRaw<ScheduledExport[]>(
    Prisma.sql`SELECT * FROM "ScheduledExport" WHERE "shop" = ${shop} ORDER BY "createdAt" ASC`,
  );
}

export async function getExport(id: string): Promise<ScheduledExport | null> {
  const rows = await db.$queryRaw<ScheduledExport[]>(Prisma.sql`SELECT * FROM "ScheduledExport" WHERE "id" = ${id}`);
  return rows[0] ?? null;
}

export async function createExport(shop: string, quizId: string, tzOffsetMin: number): Promise<void> {
  const id = `ex_${Math.random().toString(36).slice(2, 12)}`;
  await db.$executeRaw(
    Prisma.sql`INSERT INTO "ScheduledExport" ("id","shop","quizId","tzOffsetMin") VALUES (${id}, ${shop}, ${quizId}, ${tzOffsetMin})`,
  );
}

export async function updateExport(id: string, shop: string, v: Partial<Omit<ScheduledExport, "id" | "shop" | "lastRunAt" | "lastStatus">>): Promise<void> {
  const cur = await getExport(id);
  if (!cur || cur.shop !== shop) return;
  const n = { ...cur, ...v };
  await db.$executeRaw(
    Prisma.sql`UPDATE "ScheduledExport" SET "quizId"=${n.quizId}, "frequency"=${n.frequency}, "weekday"=${n.weekday}, "hour"=${n.hour},
      "tzOffsetMin"=${n.tzOffsetMin}, "lastDays"=${n.lastDays}, "columns"=${n.columns ? JSON.stringify(n.columns) : null}::jsonb,
      "recipients"=${JSON.stringify(n.recipients)}::jsonb, "includePii"=${n.includePii}, "enabled"=${n.enabled} WHERE "id"=${id}`,
  );
}

export async function deleteExport(id: string, shop: string): Promise<void> {
  await db.$executeRaw(Prisma.sql`DELETE FROM "ScheduledExport" WHERE "id"=${id} AND "shop"=${shop}`);
}

/** True when the schedule should fire at `now` (checked hourly by cron). */
export function isDue(e: ScheduledExport, now = new Date()): boolean {
  if (!e.enabled || e.recipients.length === 0) return false;
  const local = new Date(now.getTime() + e.tzOffsetMin * 60_000);
  if (local.getUTCHours() !== e.hour) return false;
  if (e.frequency === "weekly" && local.getUTCDay() !== e.weekday) return false;
  return !e.lastRunAt || now.getTime() - new Date(e.lastRunAt).getTime() > 20 * 3_600_000;
}

/** Emails the CSV through Resend when RESEND_API_KEY is set; otherwise reports why not. */
async function sendEmail(to: string[], subject: string, filename: string, csv: string): Promise<string> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EXPORT_FROM_EMAIL;
  if (!key || !from) return "Not sent: set RESEND_API_KEY and EXPORT_FROM_EMAIL";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to,
      subject,
      text: "Your scheduled survey export is attached.",
      attachments: [{ filename, content: Buffer.from(csv).toString("base64") }],
    }),
  });
  return res.ok ? `Sent to ${to.length} recipient(s)` : `Email failed (${res.status})`;
}

export async function runExport(e: ScheduledExport): Promise<string> {
  const out = await buildResponsesCsv({
    quizId: e.quizId,
    days: e.lastDays,
    cols: e.columns ?? undefined,
    pii: e.includePii,
  });
  let status = "Quiz not found";
  if (out) {
    const filename = `${out.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
    status = await sendEmail(e.recipients, `Scheduled export: ${out.slug}`, filename, out.csv);
  }
  await db.$executeRaw(
    Prisma.sql`UPDATE "ScheduledExport" SET "lastRunAt"=NOW(), "lastStatus"=${status} WHERE "id"=${e.id}`,
  );
  return status;
}
