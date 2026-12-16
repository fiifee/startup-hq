/**
 * Fill a new, empty database from a backup file (Google Drive, "Startup HQ backups"):
 *   DATABASE_URL=postgresql://… npx prisma migrate deploy
 *   DATABASE_URL=postgresql://… npm run db:restore -- "startup-hq 2026-12-17 0500 UTC.json.gz"
 * Stops without changing anything if the database already has data.
 */
import { readFileSync } from "node:fs";
import { db } from "@/lib/db";
import { restoreDatabase, unpack } from "@/lib/services/backup";

async function main() {
  if (!process.argv[2]) throw new Error("Give the backup file");
  const dump = unpack(readFileSync(process.argv[2]));
  await restoreDatabase(dump, db);
  console.log(`Restored the backup of ${dump.takenAt}:`);
  for (const [table, rows] of Object.entries(dump.tables)) console.log(`  ${table}: ${rows.length}`);
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => db.$disconnect());
