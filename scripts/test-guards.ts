/**
 * The rules that keep AI and undo from losing a person's work, against a seeded local database:
 *   DATABASE_URL=…localhost…/hq npm run test:guards
 */
import { readTask } from "@/lib/quick-task";
import { goalPace } from "@/lib/goal-pace";
import { nextDue } from "@/lib/time";
import assert from "node:assert/strict";
import { dmyToIso } from "@/components/date-input";
import { ai, human } from "@/lib/actor";
import { parseDeadline } from "@/lib/deadline";
import { db } from "@/lib/db";
import { safeNext } from "@/lib/google-flow";
import { revertActivity } from "@/lib/services/activity";
import { calendarFeed, calendarPath, calendarUser, resetCalendar } from "@/lib/services/calendar";
import { createContact, deleteContact, dueContacts, logContact, updateContact } from "@/lib/services/contacts";
import { createEvent, updateEvent } from "@/lib/services/events";
import { createMeeting, deleteMeeting, saveMeetingOutcome, updateMeeting } from "@/lib/services/meetings";
import { createNote, updateNote } from "@/lib/services/notes";
import { sinceLastVisit } from "@/lib/services/since";
import { resolveSuggestion } from "@/lib/services/suggestions";
import { createTask, updateTask } from "@/lib/services/tasks";
import { draftUpdate, updateFacts } from "@/lib/services/update";

const last = (entityId: string) => db.activity.findFirstOrThrow({ where: { entityId, action: "updated" }, orderBy: { createdAt: "desc" } });

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Runs against a local database only (DATABASE_URL on localhost).");
  const me = (await db.user.findFirstOrThrow()).id;
  const person = human(me);
  const claude = ai(me, "Claude");

  // Undo refuses to roll back past a later change.
  const task = await createTask(person, { title: "guard: undo" });
  await updateTask(person, String(task.number), { priority: "high" });
  const first = await last(task.id);
  await updateTask(person, String(task.number), { description: "written later" });
  await assert.rejects(revertActivity(person, first.id), /Undo the later change first/);
  await revertActivity(person, (await last(task.id)).id);
  await revertActivity(person, first.id);

  // Accepting an AI tweak to the description leaves the person's title protected.
  await updateTask(person, String(task.number), { description: "mine" });
  await updateTask(claude, String(task.number), { description: "tidier" });
  const s = await db.suggestion.findFirstOrThrow({ where: { entityId: task.id, status: "open" } });
  await resolveSuggestion(person, s.id, true);
  await updateTask(claude, String(task.number), { title: "AI title" });
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: task.id } })).title, "guard: undo");

  const note = await createNote(person, { title: "guard: mine", content: "x" });
  await assert.rejects(updateNote(claude, note.id, { title: "theirs" }), /person created/);

  const meeting = await createMeeting(person, { title: "guard: meeting", transcript: "as pasted" });
  await assert.rejects(updateMeeting(claude, meeting.id, { transcript: "rewritten" }), /already has a transcript/);

  // A task dropped with its meeting can be brought back.
  const proposed = await createTask(claude, { title: "guard: from meeting", status: "proposed", meetingId: meeting.id });
  await deleteMeeting(person, meeting.id);
  await revertActivity(person, (await last(proposed.id)).id);
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: proposed.id } })).status, "proposed");

  const stamp = Date.now();
  const day1 = await createEvent(person, { title: `Guardcamp ${stamp} day 1`, startsAt: new Date("2031-03-01T10:00:00Z"), endsAt: new Date("2031-03-01T11:00:00Z") });
  const day2 = await createEvent(person, { title: `Guardcamp ${stamp} day 2`, startsAt: new Date("2031-03-01T12:00:00Z") });
  assert.equal(day2.duplicate, false);
  assert.equal((await createEvent(person, { title: `Guardcamp ${stamp} day 1`, startsAt: day1.event.startsAt })).duplicate, true);
  // A person's look-alike at another time or kind is added; an AI's is not.
  const deadline = { title: `Guardcamp ${stamp} day 1 application`, kind: "deadline", startsAt: day1.event.startsAt };
  assert.equal((await createEvent(claude, deadline)).duplicate, true);
  assert.equal((await createEvent(person, deadline)).duplicate, false);
  const moved = await updateEvent(person, String(day1.event.number), { startsAt: new Date("2031-03-05T15:00:00Z") });
  assert.equal(moved.event.endsAt?.toISOString(), "2031-03-05T16:00:00.000Z");

  assert.equal(safeNext("/tasks?who=me"), "/tasks?who=me");
  for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example"]) assert.equal(safeNext(bad), "/", bad);

  const today = "2026-12-23";
  const due = (text: string) => parseDeadline(text, today)?.date ?? null;
  assert.equal(due("Can you review section 3.2 of the deck?"), null);
  assert.equal(due("kell 14.00 koosolek, saada 28.12"), "2026-12-28");
  assert.equal(due("send by 5.1"), "2027-01-05");
  assert.equal(due("ülehommeks palun"), "2026-12-25");
  assert.equal(due("Vaata 2 nädala pärast uuesti üle"), "2027-01-06");
  assert.equal(dmyToIso("5.1", new Date(today)), "2027-01-05");
  assert.equal(dmyToIso("20.12", new Date(today)), "2026-12-20");

  // A calendar feed opens only with its own signed address, and a reset ends it.
  const path = (await calendarPath(me)).split("/").pop()!;
  assert.equal((await calendarUser(path))?.id, me);
  assert.equal(await calendarUser(`${me}.wrong`), null);
  const ics = await calendarFeed(me, "https://hq.example");
  assert.match(ics, /BEGIN:VCALENDAR[\s\S]*SUMMARY:Guardcamp[\s\S]*END:VCALENDAR/);
  assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75), "lines are folded");
  await resetCalendar(me);
  assert.equal(await calendarUser(path), null);

  // "Since your last visit" keeps its start until an hour away, and leaves out your own hand edits.
  await db.setting.deleteMany({ where: { key: `seen:${me}` } });
  const t0 = new Date();
  assert.equal((await sinceLastVisit(me, t0)).changes.length, 0);
  const mine = await createTask(person, { title: "guard: by hand" });
  const theirs = await createTask(claude, { title: "guard: by my AI" });
  const soon = await sinceLastVisit(me, new Date(+t0 + 10 * 60_000));
  assert.equal(soon.since.getTime(), t0.getTime());
  assert.ok(soon.changes.some((c) => c.entityId === theirs.id));
  assert.ok(!soon.changes.some((c) => c.entityId === mine.id));
  assert.equal((await sinceLastVisit(me, new Date(+t0 + 3 * 3_600_000))).since.getTime(), +t0 + 10 * 60_000);

  // An update draft covers what was done since the previous one, and carries no task numbers.
  const shipped = await createTask(person, { title: "guard: shipped", status: "done" });
  // Real update drafts are put aside meanwhile: a recent one would be reopened.
  const others = (await db.note.findMany({ where: { kind: "update", archivedAt: null } })).map((n) => n.id);
  await db.note.updateMany({ where: { id: { in: others } }, data: { archivedAt: new Date() } });
  await db.task.deleteMany({ where: { title: "guard: shipped", id: { not: shipped.id } } });
  const draft = await draftUpdate(person, "Europe/Tallinn");
  assert.equal((await draftUpdate(person, "Europe/Tallinn")).id, draft.id, "a fresh draft is reopened, not doubled");
  const body = (await db.block.findMany({ where: { noteId: draft.id } })).map((b) => b.content).join("\n");
  assert.match(body, /guard: shipped/);
  assert.doesNotMatch(body, /\bT-\d/);
  assert.doesNotMatch(await updateFacts(), /guard: shipped/, "the next one starts after this one");
  await db.note.delete({ where: { id: draft.id } });
  await db.note.updateMany({ where: { id: { in: others } }, data: { archivedAt: null } });
  await db.task.delete({ where: { id: shipped.id } });

  // Two summaries of one meeting: the second to finish writes nothing.
  const talk = await createMeeting(person, { title: "guard: twice", transcript: "A: hello" });
  await saveMeetingOutcome(claude, talk.id, { summary: "guard: first" }, "Claude", null);
  await assert.rejects(saveMeetingOutcome(claude, talk.id, { summary: "guard: second" }, "Claude", null), /summarised while/);

  // Contacts: no double entries, a due follow-up reaches its owner, and AI cannot rewrite a person's words.
  await db.contact.deleteMany({ where: { name: { startsWith: "guard:" } } });
  const { contact } = await createContact(person, { name: "guard: Kati", organisation: "Clinic", about: "typed by me" });
  assert.equal((await createContact(claude, { name: "GUARD: kati", organisation: "clinic" })).duplicate, true);
  await assert.rejects(updateContact(claude, contact.number, { about: "rewritten" }), /A person wrote/);
  // Filling a blank does not hand the AI the rest of what a person typed.
  await updateContact(claude, contact.number, { reach: "kati@example.com" });
  await assert.rejects(updateContact(claude, contact.number, { name: "guard: Someone" }), /A person wrote/);
  await logContact(claude, contact.number, "Called", { nextStep: "send quote", nextDate: new Date("2020-01-01") });
  assert.ok((await dueContacts(me)).some((c) => c.id === contact.id));
  await revertActivity(person, (await last(contact.id)).id);
  assert.equal((await db.contact.findUniqueOrThrow({ where: { id: contact.id } })).nextDate, null);
  await deleteContact(person, contact.number);
  assert.ok((await db.activity.findMany({ where: { entityId: contact.id } })).every((a) => !a.summary.includes("Kati") && a.before === null));

  // A repeating chore: finishing it adds the next one, once.
  assert.equal(nextDue(new Date("2027-01-31"), "monthly").toISOString().slice(0, 10), "2027-02-28");
  assert.equal(nextDue(new Date("2026-12-28"), "weekly").toISOString().slice(0, 10), "2027-01-04");
  await db.task.deleteMany({ where: { title: "guard: VAT return" } });
  const vat = await createTask(person, { title: "guard: VAT return", dueDate: new Date("2027-01-20"), repeat: "monthly" });
  for (const status of ["done", "todo", "done"]) await updateTask(person, vat.number, { status });
  const rounds = await db.task.findMany({ where: { title: "guard: VAT return" }, orderBy: { number: "asc" } });
  assert.deepEqual(rounds.map((t) => [t.status, t.dueDate!.toISOString().slice(0, 10)]), [["done", "2027-01-20"], ["todo", "2027-02-20"]]);
  // Undoing "done" takes the added round back; a second person's chore of the same name keeps its own.
  await revertActivity(person, (await last(vat.id)).id);
  assert.equal(await db.task.count({ where: { title: "guard: VAT return" } }), 1);
  const twin = await createTask(person, { title: "guard: VAT return", dueDate: new Date("2027-01-20"), repeat: "monthly" });
  for (const t of [vat, twin]) await updateTask(person, t.number, { status: "done" });
  assert.equal(await db.task.count({ where: { title: "guard: VAT return", status: "todo" } }), 2);
  await db.task.deleteMany({ where: { title: "guard: VAT return" } });

  // Goals: behind means tasks done trail the time gone by more than a quarter.
  const goal = (done: number, targetDate: string) => ({ status: "active", createdAt: new Date("2026-01-01"), targetDate: new Date(targetDate), progress: { done, total: 4 } });
  const at = new Date("2026-07-01T12:00:00Z");
  assert.equal(goalPace(goal(0, "2026-12-31"), at), "behind");
  assert.equal(goalPace(goal(2, "2026-12-31"), at), null);
  assert.equal(goalPace(goal(2, "2026-06-30"), at), "overdue");
  assert.equal(goalPace(goal(0, "2026-07-01"), at), "behind", "the target day itself is not overdue");

  // Typed dates: only at the end, only after "by" and the like.
  assert.deepEqual(readTask("VAT return every month by 20.01", "2026-12-23"), { title: "VAT return", due: "2027-01-20", repeat: "monthly" });
  assert.deepEqual(readTask("Saada arve enne reedet", "2026-12-23"), { title: "Saada arve enne reedet" });
  assert.deepEqual(readTask("Send the deck by Friday.", "2026-12-23"), { title: "Send the deck", due: "2026-12-25" });
  assert.deepEqual(readTask("Book flights for the 15.10 conference", "2026-12-23"), { title: "Book flights for the 15.10 conference" });
  assert.deepEqual(readTask("Raise the price by 1.5", "2026-12-23"), { title: "Raise the price by 1.5" });
  assert.deepEqual(readTask("Send invoice by 20.01, every month", "2026-12-23"), { title: "Send invoice", due: "2027-01-20", repeat: "monthly" });
  assert.deepEqual(readTask("Stand by the booth", "2026-12-23"), { title: "Stand by the booth" });

  // Leave the database as it was found.
  const mineOnly = { title: { startsWith: "guard:" } };
  await db.task.deleteMany({ where: mineOnly });
  await db.note.deleteMany({ where: mineOnly });
  await db.meeting.deleteMany({ where: mineOnly });
  await db.event.deleteMany({ where: { OR: [mineOnly, { title: { startsWith: "Guardcamp " } }] } });

  console.log("ok");
}

main().finally(() => db.$disconnect());
