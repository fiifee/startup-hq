import { appUrl } from "@/lib/auth";
import { calendarFeed, calendarUser } from "@/lib/services/calendar";

/** The calendar subscription; see lib/services/calendar. */
export async function GET(req: Request, ctx: RouteContext<"/api/calendar/[token]">) {
  const user = await calendarUser((await ctx.params).token);
  if (!user) return new Response("Not found", { status: 404 });
  return new Response(await calendarFeed(user.id, appUrl(req)), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=300" },
  });
}
