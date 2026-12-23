import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { PrismaClient } from "@/generated/prisma/client";
import { db } from "../db";
import { driveFetch } from "../google";
import { ensureFolder } from "./drive";

const LAST = "backup.last";
const STALE_MS = 2 * 86_400_000;

type Dump = { takenAt: string; commit: string | null; migrations: string[]; tables: Record<string, unknown[]>; sequences: Record<string, number | null> };

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;

const tableNames = async (client: PrismaClient) =>
  (await client.$queryRaw<{ name: string }[]>`select tablename::text as name from pg_tables where schemaname = 'public' and tablename <> '_prisma_migrations' order by 1`).map((r) => r.name);

const migrationNames = async (client: PrismaClient) =>
  (await client.$queryRaw<{ name: string }[]>`select migration_name::text as name from "_prisma_migrations" where finished_at is not null and rolled_back_at is null order by 1`).map((r) => r.name);

/** Every table and counter, read in one statement so the copy is from a single moment. New tables are included by themselves. */
export async function dumpDatabase(client: PrismaClient = db): Promise<Dump> {
  const [tables, migrations, sequences] = await Promise.all([
    tableNames(client),
    migrationNames(client),
    client.$queryRaw<{ name: string }[]>`select sequencename::text as name from pg_sequences where schemaname = 'public' order by 1`,
  ]);
  // One json object per table, because json_build_object takes at most 50 pairs.
  const parts = [
    ...tables.map((t) => `select 'table' as kind, ${literal(t)} as name, (select coalesce(json_agg(t), '[]') from ${ident(t)} t)::text as data`),
    ...sequences.map((s) => `select 'sequence', ${literal(s.name)}, (select case when is_called then last_value end from ${ident(s.name)})::text`),
  ];
  const rows = await client.$queryRawUnsafe<{ kind: string; name: string; data: string | null }[]>(parts.join(" union all "));
  const pick = (kind: string) => Object.fromEntries(rows.filter((r) => r.kind === kind).map((r) => [r.name, r.data === null ? null : JSON.parse(r.data)]));
  return { takenAt: new Date().toISOString(), commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null, migrations, tables: pick("table"), sequences: pick("sequence") };
}

export const pack = (dump: Dump) => gzipSync(JSON.stringify(dump));
export const unpack = (file: Buffer): Dump => JSON.parse(gunzipSync(file).toString("utf8"));

/** Fill an empty database from a backup. Refuses if it holds any data or has another table layout, so it can never overwrite anything. */
export async function restoreDatabase(dump: Dump, client: PrismaClient) {
  const tables = await tableNames(client);
  if (JSON.stringify(await migrationNames(client)) !== JSON.stringify(dump.migrations)) {
    throw new Error(`The database layout differs from the backup's. Check out commit ${dump.commit ?? "from " + dump.takenAt}, run "npx prisma migrate deploy" on the empty database and try again.`);
  }
  await client.$transaction(async (tx) => {
    for (const t of tables) {
      const [{ used }] = await tx.$queryRawUnsafe<{ used: boolean }[]>(`select exists (select 1 from ${ident(t)}) as used`);
      if (used) throw new Error(`"${t}" already has data. Restore into a new, empty database.`);
    }
    // One statement for all tables: links between them are checked when it ends, so their order does not matter.
    const names = Object.keys(dump.tables);
    const inserts = names.map((t, i) => `i${i} as (insert into ${ident(t)} select * from json_populate_recordset(null::${ident(t)}, $${i + 1}::text::json))`);
    await tx.$executeRawUnsafe(`with ${inserts.join(", ")} select 1`, ...names.map((t) => JSON.stringify(dump.tables[t])));
    for (const [name, value] of Object.entries(dump.sequences)) {
      if (value !== null) await tx.$executeRawUnsafe(`select setval(${literal(ident(name))}::regclass, ${Number(value)})`);
    }
  }, { timeout: 300_000 });
}

/**
 * Save a full copy to the connected account's own Drive, outside the shared folder: it holds everyone's data.
 * shortcut: old copies are never deleted, add a clean-up if they ever take real space.
 */
export async function backUp() {
  const dump = await dumpDatabase();
  const file = pack(dump);
  const folder = await ensureFolder("Startup HQ backups", "root");
  const name = `startup-hq ${dump.takenAt.slice(0, 16).replace("T", " ").replace(":", "")} UTC.json.gz`;
  const start = await driveFetch("/upload/drive/v3/files?uploadType=resumable&fields=webViewLink,md5Checksum", {
    method: "POST",
    headers: { "content-type": "application/json", "x-upload-content-type": "application/gzip" },
    body: JSON.stringify({ name, parents: [folder] }),
  });
  const session = start.headers.get("location");
  if (!session) throw new Error("Google Drive did not start the upload");
  const saved: { webViewLink: string; md5Checksum: string } = await (await driveFetch(session, { method: "PUT", body: new Uint8Array(file) })).json();
  if (saved.md5Checksum !== createHash("md5").update(file).digest("hex")) throw new Error("The backup in Drive does not match what was sent");
  await db.setting.upsert({ where: { key: LAST }, update: { value: saved.webViewLink, updatedAt: new Date() }, create: { key: LAST, value: saved.webViewLink } });
  return { name, rows: Object.values(dump.tables).reduce((n, r) => n + r.length, 0), bytes: file.length };
}

export async function backupStatus() {
  const last = await db.setting.findUnique({ where: { key: LAST } });
  return { at: last?.updatedAt ?? null, url: last?.value ?? null, stale: !last || Date.now() - last.updatedAt.getTime() > STALE_MS };
}
