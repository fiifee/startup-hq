/**
 * The facts for an update to a mentor, investor or accelerator: what moved since the last one,
 * what was decided, what comes next and where help is needed. No AI involved, and no task
 * numbers or names of who did what, so it can be edited and sent as it is.
 */
import type { Actor } from "../actor";
import { db } from "../db";
import { formatDay, todayStart } from "../time";
import { readExpenses } from "./expenses";
import { listGoals } from "./goals";
import { createNote } from "./notes";

const DAY = 86_400_000;
const bullets = (rows: string[], empty: string, shown = 12) =>
  (rows.length ? [...rows.slice(0, shown), ...(rows.length > shown ? [`…and ${rows.length - shown} more`] : [])] : [empty]).map((r) => `- ${r}`).join("\n");

/** Since the previous update, or the last 30 days for the first one. */
export async function updateSince(now = new Date()) {
  const last = await db.note.findFirst({ where: { kind: "update", archivedAt: null }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  return last?.createdAt ?? new Date(+now - 30 * DAY);
}

export async function updateFacts(since?: Date, now = new Date(), tz = "Europe/Tallinn") {
  const from = since ?? (await updateSince(now));
  const today = todayStart(tz, now);
  const [goals, done, decisions, events, doing, blocked, spend, contacts] = await Promise.all([
    listGoals({ includeClosed: true }),
    db.task.findMany({ where: { status: "done", completedAt: { gte: from } }, orderBy: { completedAt: "desc" } }),
    db.decision.findMany({ where: { status: "active", decidedAt: { gte: from } }, orderBy: { decidedAt: "desc" } }),
    db.event.findMany({ where: { status: "confirmed", startsAt: { gte: today, lte: new Date(+now + 30 * DAY) } }, orderBy: { startsAt: "asc" } }),
    db.task.findMany({ where: { status: "doing" }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }] }),
    db.task.findMany({ where: { status: "blocked" }, orderBy: { updatedAt: "desc" } }),
    // The sheet is in Google Drive: without it the update just has no spend line.
    readExpenses().catch(() => null),
    db.contact.groupBy({ by: ["stage"], _count: true, where: { kind: "customer", stage: { not: "parked" } } }),
  ]);
  const progress = goals
    .filter((g) => g.status === "active" || (g.status === "achieved" && g.achievedAt && g.achievedAt >= from))
    .map((g) => `${g.title}: ${g.status === "achieved" ? "**achieved**" : g.progress.total ? `${g.progress.done} of ${g.progress.total} tasks done` : "not started"}${g.targetDate && g.status === "active" ? `, aiming for ${formatDay(g.targetDate, "UTC", true)}` : ""}`);
  // Counts only: who the customers are is not for an update that gets forwarded.
  const count = (stage: string) => contacts.find((c) => c.stage === stage)?._count ?? 0;
  const pipeline = contacts.length ? [`## Customers`, `- ${count("active")} working with us, ${count("talking")} in talks, ${count("lead")} leads`] : [];
  const day = from.toISOString().slice(0, 10);
  const spent = spend?.expenses.filter((e) => e.date >= day).reduce((n, e) => n + e.amount, 0);
  return [
    `## Highlights`,
    `- (Write the two or three things you most want them to know.)`,
    `## Goals`,
    bullets(progress, "No goals set."),
    ...pipeline,
    `## Done since ${formatDay(from, tz)}`,
    bullets(done.map((t) => t.title), "Nothing marked done."),
    ...(decisions.length ? [`## Decisions`, bullets(decisions.map((d) => d.title), "")] : []),
    `## Next`,
    bullets([...doing.map((t) => t.title), ...events.map((e) => `${formatDay(e.startsAt, tz, e.allDay)}: ${e.title}`)], "Nothing scheduled."),
    `## Where we need help`,
    bullets(blocked.map((t) => `${t.title} (blocked)`), "(Add your ask, e.g. an intro or advice.)"),
    ...(spent !== undefined ? [`## Spend`, `- €${spent.toFixed(2)} since ${formatDay(from, tz)}`] : []),
  ].join("\n\n");
}

/** A draft from the last few days is opened again: a new one would cover almost nothing. */
export async function draftUpdate(actor: Actor, tz: string, now = new Date()) {
  const recent = await db.note.findFirst({ where: { kind: "update", archivedAt: null, createdAt: { gte: new Date(+now - 3 * DAY) } }, orderBy: { createdAt: "desc" } });
  if (recent) return recent;
  const title = `Update ${formatDay(now, tz).replace(/^\w+ /, "")}`;
  return createNote(actor, { title, kind: "update", content: await updateFacts(undefined, now, tz) });
}
