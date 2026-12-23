/**
 * Which Drive pictures the app will show, against a stand-in Drive API:
 *   DATABASE_URL=postgresql://…localhost…/hq APP_SECRET=… GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=y npm run test:drive-images
 * Uses a local database only, and replaces its Drive connection.
 */
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "@/components/markdown";
import { db } from "@/lib/db";
import { saveDriveConnection, setDriveFolder } from "@/lib/google";
import { driveImage, readFile, searchDrive } from "@/lib/services/drive";

const thumbnailLink = "https://lh3.googleusercontent.com/pic=s220";
const files: Record<string, object> = {
  inside: { mimeType: "image/png", parents: ["sub"], thumbnailLink },
  outside: { mimeType: "image/png", parents: ["private"], thumbnailLink },
  orphan: { mimeType: "image/png", thumbnailLink },
  doc: { mimeType: "application/pdf", parents: ["root"], thumbnailLink },
  sub: { parents: ["root"] },
  private: { parents: ["mydrive"] },
  mydrive: {},
};
const fetched: string[] = [];
globalThis.fetch = (async (input: string | URL) => {
  const url = new URL(String(input));
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "t", expires_in: 3600 });
  if (url.hostname === "lh3.googleusercontent.com") {
    fetched.push(url.href);
    return new Response("png", { headers: { "content-type": "image/png" } });
  }
  if (url.pathname === "/drive/v3/files") return Response.json({ files: [{ id: "inside", parents: ["sub"] }, { id: "outside", parents: ["private"] }] });
  return Response.json(files[url.pathname.split("/").pop()!]);
}) as typeof fetch;

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Runs against a local database only (DATABASE_URL on localhost).");
  await saveDriveConnection("refresh", "raiko@example.com");
  await setDriveFolder("root", "Shared");

  assert.equal(await (await driveImage("inside"))!.text(), "png");
  for (const id of ["outside", "orphan", "doc"]) assert.equal(await driveImage(id), null, id);
  assert.deepEqual(fetched, ["https://lh3.googleusercontent.com/pic=s1600"], "only the allowed picture is fetched, screen-sized");

  const link = "https://drive.google.com/file/d/abcdefghij123/view?usp=sharing";
  const html = renderToStaticMarkup(Markdown({ children: `![Option A](${link})` }));
  assert.match(html, /<a href="https:\/\/drive\.google\.com[^>]*><img src="\/api\/drive\/image\/abcdefghij123" alt="Option A"\/><\/a>/);
  // A remote picture would tell its server who looked, so it is only a link.
  const remote = renderToStaticMarkup(Markdown({ children: "![x](https://example.com/a.png)" }));
  assert.doesNotMatch(remote, /<img/);
  assert.match(remote, /<a href="https:\/\/example\.com\/a\.png"/);

  // Reading and searching stop at the shared folder too.
  await assert.rejects(readFile("private"), /not in the shared Drive folder/);
  assert.deepEqual((await searchDrive("x")).map((f) => f.id), ["inside"]);
  console.log("ok");
}
main().finally(() => db.$disconnect());
