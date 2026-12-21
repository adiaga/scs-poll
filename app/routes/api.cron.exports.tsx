import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { Prisma } from "@prisma/client";
import { isDue, runExport, type ScheduledExport } from "../lib/exports.server";

/** /api/cron/exports — hourly; runs due scheduled exports. Bearer $CRON_SECRET. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const all = await db.$queryRaw<ScheduledExport[]>(Prisma.sql`SELECT * FROM "ScheduledExport" WHERE "enabled" = true`);
  const results: string[] = [];
  for (const e of all.filter((x) => isDue(x))) results.push(await runExport(e));
  return new Response(JSON.stringify({ ran: results.length, results }), { headers: { "Content-Type": "application/json" } });
};

export const action = loader;
