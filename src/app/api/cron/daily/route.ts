import { addDueCharges } from "@/lib/services/expenses";

/** Vercel Cron, daily: adds subscription charges that fell due to the expenses sheet. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("Unauthorized", { status: 401 });
  return Response.json({ ok: true, added: await addDueCharges() });
}
