/**
 * "What happened while I was away": what teammates and AIs changed since a person's last visit.
 * A visit ends after an hour without opening Home, so reloading does not clear the list.
 */
import { db } from "../db";

const AWAY_MS = 60 * 60_000;
const MAX_DAYS = 14;

export async function sinceLastVisit(userId: string, now = new Date()) {
  const key = `seen:${userId}`;
  const row = await db.setting.findUnique({ where: { key } });
  const prev = row ? (JSON.parse(row.value) as { at: string; since: string }) : null;
  const since = !prev ? now : now.getTime() - Date.parse(prev.at) > AWAY_MS ? new Date(prev.at) : new Date(prev.since);
  const value = JSON.stringify({ at: now.toISOString(), since: since.toISOString() });
  await db.setting.upsert({ where: { key }, update: { value }, create: { key, value } });

  const rows = await db.activity.findMany({
    where: {
      createdAt: { gt: new Date(Math.max(+since, +now - MAX_DAYS * 86_400_000)) },
      // Everything but what they did by hand. Spelled out because SQL drops nulls from a plain NOT.
      OR: [{ agent: { not: null } }, { byId: null }, { byId: { not: userId } }],
      // Undo notices and suggestion bookkeeping say nothing about the work itself.
      action: { not: "reverted" },
      entityType: { notIn: ["suggestion"] },
      revertedAt: null,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  // One line per thing: the latest change to it.
  const seen = new Set<string>();
  const changes = rows.filter((r) => !seen.has(`${r.entityType}:${r.entityId}`) && !!seen.add(`${r.entityType}:${r.entityId}`));
  return { since, changes };
}
