import { appIcon } from "@/lib/app-icon";

export async function GET(_req: Request, ctx: RouteContext<"/app-icon/[size]">) {
  const { size } = await ctx.params;
  return size === "192" || size === "512" ? appIcon(Number(size)) : new Response("Not found", { status: 404 });
}
