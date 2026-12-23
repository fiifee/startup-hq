/**
 * The shared AI queue and skipping a repeat, against a seeded local database:
 *   DATABASE_URL=…localhost…/hq npm run test:ai-work
 */
import assert from "node:assert/strict";
import { ai, human } from "@/lib/actor";
import { estimate, expiring, room, unitsBetween, unitsFor, type Reading, modelOf, weighted } from "@/lib/ai-budget";
import { db } from "@/lib/db";
import { revertActivity } from "@/lib/services/activity";
import { aiTasks, claimWork, findWork, offerToAI, releaseWork, reportCapacity, reviewWork, submitWork, lastRound, previousAttempt } from "@/lib/services/ai-work";
import { addTaskComment, createTask, skipRound, updateTask } from "@/lib/services/tasks";
import { runTool } from "@/lib/tools";

const now = new Date("2026-12-23T12:00:00Z");
const reading = (r: Partial<Reading>): Reading => ({ plan: "pro", keep: 20, fiveHourUsed: null, fiveHourResetsAt: null, weekUsed: null, weekResetsAt: null, reportedAt: now, ...r });

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Runs against a local database only (DATABASE_URL on localhost).");

  // Budget maths
  assert.equal(estimate(20, "pro").percent, 20);
  assert.equal(estimate(20, "max").percent, 4);
  assert.equal(estimate(100, "ultra").of, "week");
  assert.equal(room(null), null);
  assert.equal(room(reading({ fiveHourUsed: 30 }), now), 50, "a fifth is kept back");
  assert.equal(room(reading({ plan: "max", fiveHourUsed: 30 }), now), 250);
  assert.equal(room(reading({ fiveHourUsed: 0, weekUsed: 78 }), now), 20, "the week can be the tighter limit");
  assert.equal(room(reading({ fiveHourUsed: 95, fiveHourResetsAt: new Date(+now - 1) }), now), 80, "a window that reset is empty");
  assert.equal(unitsBetween("max", 10, 18), 40);
  assert.equal(unitsBetween("pro", 80, 5), null);
  assert.equal(unitsFor("S", [9, 9]), 5);
  assert.equal(unitsFor("S", [9, 200, 11]), 11);
  assert.deepEqual(expiring(reading({ weekUsed: 40, weekResetsAt: new Date(+now + 20 * 3_600_000) }), now), { unused: 60, hours: 20 });
  assert.equal(expiring(reading({ weekUsed: 40, weekResetsAt: new Date(+now + 90 * 3_600_000) }), now), null);

  const how = { goal: "Done when the result is written down." };
  const users = await db.user.findMany({ orderBy: { createdAt: "asc" }, take: 2 });
  const [asker, runner] = [human(users[0].id), ai(users[1].id, "Claude")];
  const clean = async () => {
    await db.task.deleteMany({ where: { title: { startsWith: "aiq:" } } });
    await db.aiCapacity.deleteMany({ where: { userId: users[1].id } });
  };
  const saved = await db.aiCapacity.findUnique({ where: { userId: users[1].id } });
  await clean();
  // Real queued work is put aside so the order below is only this test's.
  const others = (await db.task.findMany({ where: { aiSize: { not: "" } } })).map((t) => ({ id: t.id, aiSize: t.aiSize }));
  await db.task.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { aiSize: "" } });
  // Restored even when an assertion fails.
  try {
    const get = async (id: string) => (await aiTasks()).find((t) => t.id === id)!;

    // An AI can only suggest handing work over; nobody can take it until a person agrees.
    const check = await createTask(asker, { title: "aiq: weekly check", repeat: "weekly", dueDate: new Date(Date.now() - 86_400_000), assignee: users[0].id });
    assert.equal((await offerToAI(ai(users[0].id, "Claude"), check.number, "S", undefined, undefined, how)).waitingForOk, true);
    await assert.rejects(claimWork(runner, check.number), /not approved/);
    await offerToAI(asker, check.number, "S", undefined, undefined, how);
    // An AI rewording it needs a new OK. (The text is the person's here, so make it the AI's first.)
    const aiText = await createTask(ai(users[0].id, "Claude"), { title: "aiq: drafted" });
    await offerToAI(asker, aiText.number, "S", undefined, undefined, how);
    await updateTask(ai(users[0].id, "Claude"), aiText.number, { title: "aiq: drafted differently" });
    assert.equal((await get(aiText.id)).state, "unapproved");

    // Fits what is left, biggest priority first
    const big = await createTask(asker, { title: "aiq: big", priority: "urgent" });
    await offerToAI(asker, big.number, "XL", undefined, undefined, how);
    await reportCapacity(users[1].id, { plan: "pro", fiveHourUsed: 40, fiveHourResetsAt: new Date(Date.now() + 3_600_000) });
    const work = await findWork(users[1].id);
    assert.deepEqual(work.jobs.map((j) => [j.task.title, j.fits]), [["aiq: big", false], ["aiq: weekly check", true]]);

    // One AI gets it
    const both = await Promise.allSettled([claimWork(runner, check.number), claimWork(ai(users[0].id, "Claude"), check.number)]);
    assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
    await releaseWork(asker, check.number, "test");
    await claimWork(runner, check.number);
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: check.id } })).status, "doing");
    await assert.rejects(submitWork(ai(users[0].id, "Claude"), check.number, "not mine"), /Claim/);
    await assert.rejects(reviewWork(runner, check.number, true), /A person/);

    // Cost is measured from the two readings
    await reportCapacity(users[1].id, { fiveHourUsed: 47, fiveHourResetsAt: (await db.aiCapacity.findUniqueOrThrow({ where: { userId: users[1].id } })).fiveHourResetsAt });
    await submitWork(runner, check.number, "All fine.");
    assert.equal((await db.aiRun.findFirstOrThrow({ where: { taskId: check.id, outcome: "submitted" } })).units, 7);
    await assert.rejects(claimWork(runner, check.number), /waiting to be checked/);

    // Accepting finishes it and offers the next round the same way
    await reviewWork(asker, check.number, true);
    const next = await db.task.findFirstOrThrow({ where: { title: "aiq: weekly check", status: "todo" } });
    assert.deepEqual([next.aiSize, next.aiApproved, next.aiRunId], ["S", true, null]);

    // The next round is not offered until it is nearly due
    assert.equal((await get(next.id)).state, "later");
    await assert.rejects(claimWork(runner, next.number), /not due/);
    await db.task.update({ where: { id: next.id }, data: { dueDate: new Date("2027-01-11") } });
    assert.equal((await aiTasks(new Date("2027-01-08T09:00:00Z"))).find((t) => t.id === next.id)!.state, "later");
    assert.equal((await aiTasks(new Date("2027-01-10T09:00:00Z"))).find((t) => t.id === next.id)!.state, "open");
    await db.task.update({ where: { id: next.id }, data: { dueDate: new Date() } });

    // Sent back goes into the queue again
    await claimWork(runner, next.number);
    await submitWork(runner, next.number, "Half done.");
    await reviewWork(asker, next.number, false, "Check the second one too");
    assert.equal((await get(next.id)).state, "open");

    // "Skip this one": this round dropped, the next added once; undo takes it back
    await db.task.update({ where: { id: next.id }, data: { dueDate: new Date("2027-01-11") } });
    const after = await skipRound(asker, next.number);
    assert.equal(await db.task.count({ where: { title: "aiq: weekly check", status: "todo" } }), 1);
    assert.equal((await db.task.findFirstOrThrow({ where: { number: after } })).dueDate!.toISOString().slice(0, 10), "2027-01-18");
    const skip = await db.activity.findFirstOrThrow({ where: { entityId: next.id, summary: { startsWith: "Skipped" } } });
    await revertActivity(asker, skip.id);
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: next.id } })).status, "todo");
    assert.equal(await db.task.count({ where: { number: after } }), 0);
    await assert.rejects(skipRound(asker, big.number), /does not repeat/);

    // A repeat starts from what was accepted last time; a closed task takes no result
    const chore = await createTask(asker, { title: "aiq: chore", repeat: "weekly", dueDate: new Date(Date.now() - 86_400_000) });
    await offerToAI(asker, chore.number, "S", undefined, undefined, how);
    await claimWork(runner, chore.number);
    await submitWork(runner, chore.number, "checked: all fine");
    await reviewWork(asker, chore.number, true);
    const again = await db.task.findFirstOrThrow({ where: { title: "aiq: chore", status: "todo" } });
    assert.equal(await lastRound(again), "checked: all fine");
    await db.task.update({ where: { id: again.id }, data: { dueDate: new Date() } });
    await claimWork(runner, again.number);
    await updateTask(asker, again.number, { status: "dropped" });
    await assert.rejects(submitWork(runner, again.number, "late"), /was closed/);

    // No finish line, no hand-over; the model defaults by size and is never deep by itself
  const vague = await createTask(asker, { title: "aiq: vague" });
  await assert.rejects(offerToAI(asker, vague.number, "S"), /Say when it is done/);
  await assert.rejects(offerToAI(asker, vague.number, "S", null, undefined, { goal: how.goal, model: "max" }), /quick, standard or deep/);
  assert.deepEqual([modelOf("", "S"), modelOf("", "XL"), modelOf("deep", "S"), weighted(20, "deep", "M")], ["quick", "standard", "deep", 40]);
  await offerToAI(asker, vague.number, "S", null, undefined, how);
  await offerToAI(runner, vague.number, "S", null, undefined, { model: "deep" });
  assert.equal((await get(vague.id)).state, "unapproved", "an AI cannot raise the model on a person's OK");

  // Two AIs asking at the same moment: one gets it
    const race = await createTask(asker, { title: "aiq: race" });
    await offerToAI(asker, race.number, "S", undefined, undefined, how);
    const rivals = await Promise.allSettled([claimWork(runner, race.number), claimWork(ai(users[0].id, "ChatGPT"), race.number)]);
    assert.deepEqual(rivals.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(await db.aiRun.count({ where: { taskId: race.id } }), 1);

    // Blocked waits for a person; the next go sees how far the last one got
    const stuck = await createTask(asker, { title: "aiq: stuck", priority: "urgent" });
    await offerToAI(asker, stuck.number, "XL", undefined, undefined, how);
    await reportCapacity(users[1].id, { plan: "pro", fiveHourUsed: 0, weekUsed: 0 });
    assert.equal((await findWork(users[1].id)).jobs.find((x) => x.units === 150)!.fits, true, "very large can still start on Pro");
    await claimWork(runner, stuck.number);
    await assert.rejects(claimWork(runner, stuck.number), /working on it/);
  await claimWork(runner, stuck.number, new Date(), true); // resuming your own is fine
  await assert.rejects(runTool(ai(users[1].id, "Claude loop"), "list_tasks", {}), /can only use/);
    assert.equal((await findWork(users[1].id)).inProgress.some((t) => t.id === stuck.id), true);
    await releaseWork(runner, stuck.number, "need the DNS login", true);
    assert.equal((await get(stuck.id)).state, "stuck");
    assert.equal(await previousAttempt(stuck.id), "need the DNS login");
    // An AI touching the task does not lift the hold
  await addTaskComment(runner, stuck.number, "me again");
  await updateTask(runner, stuck.number, { priority: "low" });
  assert.equal((await get(stuck.id)).state, "stuck");
  await addTaskComment(asker, stuck.number, "it is in the vault");
    assert.equal((await get(stuck.id)).state, "open");

    // Undoing Accept brings the result back; a waiting result cannot be skipped away
    const undo = await createTask(asker, { title: "aiq: undo", repeat: "weekly", dueDate: new Date(Date.now() - 86_400_000) });
    await offerToAI(asker, undo.number, "S", undefined, undefined, how);
    await claimWork(runner, undo.number);
    await submitWork(runner, undo.number, "result");
    await assert.rejects(skipRound(asker, undo.number), /waiting/);
    await reviewWork(asker, undo.number, true);
    const done = await db.activity.findFirstOrThrow({ where: { entityId: undo.id, action: "updated" }, orderBy: { createdAt: "desc" } });
    await revertActivity(asker, done.id);
    assert.equal((await get(undo.id)).state, "review");

    const skippy = await createTask(asker, { title: "aiq: skippy", repeat: "weekly", dueDate: new Date(Date.now() - 86_400_000) });
  await offerToAI(asker, skippy.number, "S", undefined, undefined, how);
  await claimWork(runner, skippy.number);
  await assert.rejects(skipRound(runner, skippy.number), /person has to check/);
  await assert.rejects(runTool(ai(users[1].id, "usage"), "list_tasks", {}), /can only use/);

  // An AI cannot close its own work; a person ticking it done accepts it
    const tick = await createTask(asker, { title: "aiq: tick" });
    await offerToAI(asker, tick.number, "S", undefined, undefined, how);
    await claimWork(runner, tick.number);
    await assert.rejects(updateTask(runner, tick.number, { status: "done" }), /person has to check/);
    await assert.rejects(offerToAI(runner, tick.number, ""), /person has to check/);
  await submitWork(runner, tick.number, "result");
  await assert.rejects(offerToAI(runner, tick.number, ""), /person has to check/);
    await assert.rejects(updateTask(runner, tick.number, { status: "done" }), /person has to check/);
    await updateTask(asker, tick.number, { status: "done" });
    assert.equal(await db.aiRun.count({ where: { taskId: tick.id, outcome: "accepted" } }), 1);

    // Approval does not stretch or come back
    const one = await createTask(asker, { title: "aiq: once" });
    await offerToAI(asker, one.number, "S", undefined, undefined, how);
    await updateTask(ai(users[0].id, "Claude"), one.number, { repeat: "weekly" });
    assert.equal((await get(one.id)).state, "unapproved");
    await assert.rejects(offerToAI(asker, one.number, "S", null, new Date(0).toISOString(), how), /changed since/);
    await offerToAI(asker, one.number, "S", undefined, undefined, how);
    await updateTask(asker, one.number, { priority: "high" });
    const priority = await db.activity.findFirstOrThrow({ where: { entityId: one.id, action: "updated" }, orderBy: { createdAt: "desc" } });
    await offerToAI(asker, one.number, "");
    await revertActivity(asker, priority.id);
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: one.id } })).aiSize, "", "undo does not requeue");
    await assert.rejects(runTool(ai(users[1].id, "Usage"), "list_tasks", {}), /can only use/);

    // A figure without a reset time replaces the old window
    await reportCapacity(users[1].id, { fiveHourUsed: 90, fiveHourResetsAt: new Date(Date.now() - 1000) });
    await reportCapacity(users[1].id, { fiveHourUsed: 90 });
    assert.equal((await findWork(users[1].id)).free, 0);
  } finally {
    await clean();
    for (const o of others) await db.task.update({ where: { id: o.id }, data: { aiSize: o.aiSize } });
    if (saved) await db.aiCapacity.create({ data: saved });
  }
  console.log("ok");
}
main().finally(() => db.$disconnect());
