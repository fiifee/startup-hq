import { getUser } from "@/lib/auth";
import { driveImage } from "@/lib/services/drive";

/** A picture from the shared Drive folder, for signed-in founders only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return new Response("Unauthorized", { status: 401 });
  try {
    const image = await driveImage((await params).id);
    if (!image) return new Response("Not found", { status: 404 });
    return new Response(image.body, {
      headers: {
        "content-type": image.headers.get("content-type")!,
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    console.error("Could not load a Drive picture", err);
    return new Response("Could not load the picture from Drive", { status: 502 });
  }
}
