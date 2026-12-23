/**
 * Backs up a seeded local database through a stand-in Drive, restores it into an empty one and compares every row:
 *   DATABASE_URL=…localhost…/hq EMPTY_DATABASE_URL=…localhost…/hq_empty APP_SECRET=… GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=y npm run test:backup
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";
import { saveDriveConnection } from "@/lib/google";
import { backUp, backupStatus, dumpDatabase, restoreDatabase, unpack } from "@/lib/services/backup";

let sent = Buffer.alloc(0);
let corrupt = false;
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(String(input));
  if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "t", expires_in: 3600 });
  if (url.pathname === "/session") {
    sent = Buffer.from(init.body as Uint8Array<ArrayBuffer>);
    return Response.json({ webViewLink: "https://drive.google.com/file/d/backup/view", md5Checksum: corrupt ? "x" : createHash("md5").update(sent).digest("hex") });
  }
  if (url.pathname === "/upload/drive/v3/files") return new Response("{}", { headers: { location: "https://www.googleapis.com/session" } });
  if (url.pathname === "/drive/v3/files" && init.method !== "POST") {
    assert.match(url.searchParams.get("q")!, /'root' in parents/, "kept outside the shared folder");
    return Response.json({ files: [{ id: "folder" }] });
  }
  throw new Error(`unhandled ${url}`);
}) as typeof fetch;

async function main() {
  const url = process.env.EMPTY_DATABASE_URL ?? "";
  for (const u of [process.env.DATABASE_URL ?? "", url]) if (!/@(localhost|127\.0\.0\.1)[:/]/.test(u)) throw new Error("Runs against local databases only.");
  const empty = new PrismaClient({ datasourceUrl: url });
  await saveDriveConnection("refresh", "raiko@example.com");
  await db.setting.deleteMany({ where: { key: "backup.last" } });

  corrupt = true;
  await assert.rejects(backUp(), /does not match/);
  assert.equal((await backupStatus()).stale, true, "a bad upload does not count as a backup");
  corrupt = false;

  const before = await dumpDatabase();
  assert.ok(before.tables.Task.length > 0 && before.tables.User.length > 0, "seeded");
  await backUp();
  assert.equal((await backupStatus()).stale, false);

  const dump = unpack(sent);
  await assert.rejects(restoreDatabase({ ...dump, migrations: [] }, empty), /layout differs/);
  await restoreDatabase(dump, empty);
  const after = await dumpDatabase(empty);
  // Sorted: Postgres gives rows back in storage order, which a restore need not keep.
  const sorted = (tables: Record<string, unknown[]>) => Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.map((r) => JSON.stringify(r)).sort()]));
  assert.deepEqual(sorted(after.tables), sorted(before.tables), "every row of every table comes back the same");
  assert.deepEqual(after.sequences, before.sequences);
  const top = Math.max(...(before.tables.Task as { number: number }[]).map((t) => t.number));
  assert.ok((await empty.task.create({ data: { title: "After the restore" } })).number > top, "numbering continues");
  await assert.rejects(restoreDatabase(dump, empty), /already has data/);
  console.log(`ok, ${Object.keys(dump.tables).length} tables`);
  await empty.$disconnect();
}
main().finally(() => db.$disconnect());
