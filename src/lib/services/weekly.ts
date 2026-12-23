import { generateText } from "ai";
import { ai as aiActor, type Actor } from "../actor";
import { db } from "../db";
import { modelFor } from "../llm";
import { todayStart } from "../time";
import { createNote } from "./notes";
import { actorName, listFounders } from "./people";

/** "05.10.26", day first. */
const fmt = (d: Date) => `${d.toISOString().slice(8, 10)}.${d.toISOString().slice(5, 7)}.${d.toISOString().slice(2, 4)}`;

/** The week in plain facts, built from the data with no AI involved. */
export async function weeklyFacts(end = new Date()) {
  const start = new Date(end.getTime() - 7 * 86_400_000);
  const day = (d: Date) => new Date(d.toISOString().slice(0, 10));
  // Meetings and decisions carry a date at 00:00 UTC, so they are counted by whole days. The Monday run
  // stops before its own Monday: a meeting added later that day then lands in the next summary.
  const dated = { gte: day(start), lt: end.getUTCDay() === 1 ? day(end) : end };
  const [founders, done, created, overdue, decisions, meetings, activity, talks] = await Promise.all([
    listFounders(),
    db.task.findMany({ where: { completedAt: { gte: start, lte: end } }, include: { assignee: true } }),
    db.task.findMany({ where: { createdAt: { gte: start, lte: end } } }),
    db.task.findMany({ where: { status: { in: ["todo", "doing", "blocked"] }, dueDate: { lt: todayStart(undefined, end) } }, include: { assignee: true } }),
    db.decision.findMany({ where: { decidedAt: dated, status: { not: "open" } } }),
    db.meeting.findMany({ where: { date: dated }, orderBy: { date: "asc" } }),
    db.activity.findMany({ where: { createdAt: { gte: start, lte: end } } }),
    db.contactNote.findMany({ where: { createdAt: { gte: start, lte: end } }, include: { contact: true }, orderBy: { createdAt: "asc" } }),
  ]);
  const who = (u: { name: string | null; email: string } | null) => (u ? (u.name?.split(" ")[0] ?? u.email) : "unassigned");
  const aiChanges = activity.filter((a) => a.agent).length;
  const lines = [
    `**${fmt(start)} – ${fmt(end)}**`,
    `## Done (${done.length})`,
    ...(done.length ? done.map((t) => `- T-${t.number} ${t.title} — ${who(t.assignee)}`) : ["- Nothing marked done."]),
    `## Late (${overdue.length})`,
    ...(overdue.length ? overdue.map((t) => `- T-${t.number} ${t.title} — ${who(t.assignee)}, due ${fmt(t.dueDate!)}`) : ["- Nothing overdue."]),
    `## Decided (${decisions.length})`,
    ...(decisions.length ? decisions.map((d) => `- D-${d.number} ${d.title}`) : ["- No decisions recorded."]),
    `## Meetings (${meetings.length})`,
    ...(meetings.length ? meetings.map((m) => `- ${fmt(m.date)} ${m.title}`) : ["- No meetings."]),
    ...(talks.length
      ? // Refs and counts only: this note is kept, and a deleted contact must not live on in it.
        [`## Contacts (${talks.length})`, ...[...new Set(talks.map((n) => n.contact.number))].map((num) => `- C-${num}: ${talks.filter((n) => n.contact.number === num).length} noted`)]
      : []),
    `## Activity`,
    `- ${created.length} tasks created, ${activity.length} changes in total, ${aiChanges} of them by AI.`,
    ...founders.map((f) => {
      const mine = activity.filter((a) => a.byId === f.id);
      return `- ${actorName(founders, f.id, null)}: ${mine.filter((a) => !a.agent).length} by hand, ${mine.filter((a) => a.agent).length} via AI`;
    }),
  ];
  return { start, end, markdown: lines.join("\n\n") };
}

/**
 * Write this week's summary as a note. With `userId`, that founder's own AI key
 * writes a short narrative on top of the facts; without a key it is facts only.
 */
export async function generateWeeklySummary(userId: string | null, triggeredBy?: Actor) {
  const facts = await weeklyFacts();
  let narrative = "";
  let actor: Actor = triggeredBy ?? aiActor(null, "Digest");
  const m = userId ? await modelFor(userId) : null;
  if (m) {
    const { text } = await generateText({
      model: m.model,
      system: [
        "You write the top of a weekly update for a three-person startup team. The facts (counts, task lists, activity) are shown under your text, so do not repeat numbers or statistics.",
        "Use exactly these three markdown headings, in this order, each with 1-3 short bullets (one line each, under 20 words, task refs like T-12 where useful):",
        "### Progress\n### Stuck\n### Needs a decision",
        "Under a heading with nothing to say, write a single bullet: \"- Nothing.\" No intro, no closing line, no praise, no filler.",
        "Translate the headings and write in the language most of the task and decision titles are in.",
      ].join("\n"),
      prompt: facts.markdown,
    });
    narrative = text.trim();
    actor = aiActor(userId, m.agent);
  }
  const content = (narrative ? `${narrative}\n\n` : "") + facts.markdown;
  return createNote(actor, { title: `Week of ${fmt(facts.start)}`, kind: "weekly", content });
}
