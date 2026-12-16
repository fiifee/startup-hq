import { backUp } from "@/lib/services/backup";
import { addDueCharges } from "@/lib/services/expenses";

export const maxDuration = 300;

/** Vercel Cron, daily: backs up the database, then adds subscription charges that fell due to the expenses sheet. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  // Neither job may stop the other; a failure still answers 500 so it shows in Vercel.
  const [backup] = await Promise.allSettled([backUp()]);
  const [added] = await Promise.allSettled([addDueCharges()]);
  for (const r of [backup, added]) if (r.status === "rejected") console.error("Daily job failed", r.reason);
  const ok = backup.status === "fulfilled" && added.status === "fulfilled";
  return Response.json({ ok, backup: backup.status, added: added.status === "fulfilled" ? added.value : null }, { status: ok ? 200 : 500 });
}
