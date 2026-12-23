/**
 * The shared queue for spare AI capacity. Startup HQ never runs anything itself and never
 * sees anyone's login: each person's own AI asks what needs doing, takes a task and reports back.
 */
import type { Prisma, Task } from "@/generated/prisma/client";
import { estimate, isLive, isModel, isSize, modelOf, MODELS, weighted, planOf, room, toStart, unitsBetween, unitsFor, type Plan, type Size } from "../ai-budget";
import { by, isAI, type Actor } from "../actor";
import { db } from "../db";
import { logActivity } from "./activity";
import { briefNote, briefStaleness } from "./brief";
import { findTask, personCloses, updateTask } from "./tasks";
import { resolveUser } from "./people";

/** A repeating task is offered this long before it is due, not the moment the last round is accepted. */
const LEAD_MS = 2 * 86_400_000;
const PRIORITY: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const include = {
  assignee: true,
  goal: { select: { number: true, title: true } },
  aiRuns: { orderBy: { startedAt: "desc" as const }, take: 5 },
};

export type AiTask = Awaited<ReturnType<typeof aiTasks>>[number];

/** Every open task offered to AI, with where it stands. */
export async function aiTasks(now = new Date()) {
  const tasks = await db.task.findMany({ where: { aiSize: { not: "" }, status: { notIn: ["done", "dropped"] } }, include });
  // What people (not AIs) have done since a task was given back needing one.
  const blocked = tasks.filter((t) => t.aiRuns[0]?.outcome === "blocked");
  const answers = blocked.length
    ? await db.activity.findMany({ where: { agent: null, entityType: "task", entityId: { in: blocked.map((t) => t.id) } }, select: { entityId: true, createdAt: true } })
    : [];
  const comments = blocked.length ? await db.taskComment.findMany({ where: { agent: null, taskId: { in: blocked.map((t) => t.id) } }, select: { taskId: true, createdAt: true } }) : [];
  return tasks
    .map((t) => {
      const run = t.aiRuns.find((r) => r.id === t.aiRunId) ?? null;
      // An AI gave it back needing a person, and nobody has answered or edited the task since.
      const last = t.aiRuns[0];
      const answered = (at: Date) => answers.some((a) => a.entityId === t.id && a.createdAt > at) || comments.some((c) => c.taskId === t.id && c.createdAt > at);
      const stuck = last?.outcome === "blocked" && last.endedAt && !answered(last.endedAt) ? last.result : null;
      const state = !t.aiApproved
        ? ("unapproved" as const)
        : run?.outcome === "submitted"
          ? ("review" as const)
          : run && isLive(run, now)
            ? ("running" as const)
            : stuck !== null
              ? ("stuck" as const)
              : t.status === "blocked" || t.status === "proposed"
              ? ("held" as const)
              : t.repeat && t.dueDate && +t.dueDate - +now > LEAD_MS
                ? ("later" as const)
                : ("open" as const);
      return { ...t, run, state, stuck };
    })
    .sort(
      (a, b) =>
        (PRIORITY[a.priority] ?? 2) - (PRIORITY[b.priority] ?? 2) ||
        +(a.dueDate ?? 8.64e15) - +(b.dueDate ?? 8.64e15) ||
        a.number - b.number,
    );
}

/** Measured cost of each size, from the last fifty runs that could be measured. */
export async function unitsBySize(): Promise<Record<Size, number>> {
  const runs = await db.aiRun.findMany({ where: { units: { not: null } }, orderBy: { startedAt: "desc" }, take: 50, select: { units: true, task: { select: { aiSize: true, aiModel: true } } } });
  const of = (s: Size) => unitsFor(s, runs.filter((r) => r.task.aiSize === s).map((r) => Math.round(r.units! / MODELS[modelOf(r.task.aiModel, s)].weight)));
  return { S: of("S"), M: of("M"), L: of("L"), XL: of("XL") };
}

export const capacities = () => db.aiCapacity.findMany();

/** Offer a task to the queue, or take it back with an empty size. A person's offer is live at once. */
export async function offerToAI(actor: Actor, ref: string | number, size: string, forWho?: string | null, seen?: string, how: { goal?: string; model?: string } = {}) {
  if (size && !isSize(size)) throw new Error("Size must be S, M, L or XL");
  const task = await findTask(ref);
  if (size && (task.status === "done" || task.status === "dropped")) throw new Error(`T-${task.number} is already ${task.status}`);
  // `seen` is the task as the person's page showed it: their OK is for that text.
  if (size && seen && task.updatedAt.toISOString() !== seen) throw new Error("The task changed since you opened it. Read it again, then OK it.");
  if (!size) await personCloses(actor, task);
  const goal = (how.goal ?? task.aiGoal).trim().slice(0, 1000);
  const model = how.model ?? task.aiModel;
  if (model && !isModel(model)) throw new Error("Model must be quick, standard or deep");
  // Without a finish line an AI either stops to ask or keeps going.
  if (size && goal.length < 20) throw new Error('Say when it is done, in one checkable sentence: "Done when ... exists / passes / is listed, with ..."');
  const aiForId = forWho === undefined ? (size ? task.aiForId : null) : await resolveUser(forWho || null, actor);
  // An AI may suggest the hand-over; a person says yes. Otherwise text from outside could set AIs to work.
  const aiApproved = !!size && (!isAI(actor) || (task.aiApproved && task.aiSize === size && task.aiForId === aiForId && task.aiGoal === goal && task.aiModel === model));
  await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id: task.id }, data: { aiSize: size, aiForId, aiApproved, aiGoal: goal, aiModel: model, ...(size ? {} : { aiRunId: null }) } });
    await logActivity(tx, actor, "task", task.id, "commented", size ? `${aiApproved ? "Offered" : "Suggested offering"} T-${task.number} to AI` : `Took T-${task.number} back from AI`);
  });
  return { ref: `T-${task.number}`, waitingForOk: !!size && !aiApproved };
}

export type Report = { plan?: string; keep?: number; fiveHourUsed?: number | null; fiveHourResetsAt?: Date | null; weekUsed?: number | null; weekResetsAt?: Date | null };

/** Remember what a person's subscription has left. */
export async function reportCapacity(userId: string, r: Report) {
  for (const v of [r.fiveHourUsed, r.weekUsed, r.keep]) {
    if (v !== undefined && v !== null && !(v >= 0 && v <= 100)) throw new Error("Percentages run from 0 to 100");
  }
  const read = [r.fiveHourUsed, r.weekUsed].some((v) => v !== undefined && v !== null);
  // A figure given without its reset time must not inherit an old, past one.
  const stale = { ...(r.fiveHourUsed != null && !r.fiveHourResetsAt ? { fiveHourResetsAt: null } : {}), ...(r.weekUsed != null && !r.weekResetsAt ? { weekResetsAt: null } : {}) };
  const data = { ...r, ...stale, ...(r.plan ? { plan: planOf(r.plan) } : {}), ...(r.keep !== undefined ? { keep: Math.round(r.keep) } : {}), ...(read ? { reportedAt: new Date() } : {}) };
  return db.aiCapacity.upsert({ where: { userId }, update: data, create: { userId, ...data } });
}

const me = (actor: Actor) => {
  if (!actor.userId || !actor.agent) throw new Error("Only a founder's own AI takes work from the queue");
  return { userId: actor.userId, agent: actor.agent };
};

/**
 * Open tasks this person's AI could take, in the order to take them, as many as fit what
 * they have left. Nothing fits is an answer too.
 */
export async function findWork(userId: string, now = new Date()) {
  const [tasks, capacity, units] = await Promise.all([aiTasks(now), db.aiCapacity.findUnique({ where: { userId } }), unitsBySize()]);
  const plan = planOf(capacity?.plan);
  const free = room(capacity, now);
  // What this person's AI is already working on is spoken for.
  const busy = tasks.filter((t) => t.state === "running" && t.run?.userId === userId).reduce((n, t) => n + weighted(units[t.aiSize as Size], t.aiModel, t.aiSize), 0);
  let left = free === null ? Infinity : free - busy;
  const open = tasks.filter((t) => t.state === "open" && (!t.aiForId || t.aiForId === userId));
  // Work meant for this person's AI comes first.
  open.sort((a, b) => Number(!a.aiForId) - Number(!b.aiForId));
  const jobs = open.map((t) => {
    const cost = weighted(units[t.aiSize as Size], t.aiModel, t.aiSize);
    const fits = toStart(cost) <= left;
    if (fits) left -= cost;
    return { task: t, units: cost, estimate: estimate(cost, plan).text, fits };
  });
  // Taken earlier and never finished (a closed session): theirs to resume.
  const inProgress = tasks.filter((t) => t.state === "running" && t.run?.userId === userId);
  return { plan, free, jobs, inProgress };
}

/** Take a task. Two AIs asking at once: one gets it. */
export async function claimWork(actor: Actor, ref: string | number, now = new Date(), resume = false) {
  const { userId, agent } = me(actor);
  const found = await findTask(ref);
  const t = (await aiTasks(now)).find((x) => x.id === found.id);
  if (!t) throw new Error(`T-${found.number} is not offered to AI`);
  // Only when asked for: otherwise two sessions of one person would both do the job.
  if (resume && t.state === "running" && t.run?.userId === userId) return t.number;
  if (t.state !== "open") throw new Error({ unapproved: "A person has not approved this yet", review: "Its result is waiting to be checked", running: "Another AI is working on it", held: "It is blocked or not confirmed yet", later: "This round is not due yet", stuck: "It was given back and needs a person first" }[t.state]);
  if (t.aiForId && t.aiForId !== userId) throw new Error("This one is for another person's AI");
  const capacity = await db.aiCapacity.findUnique({ where: { userId } });
  await db.$transaction(async (tx) => {
    const run = await tx.aiRun.create({ data: { taskId: t.id, userId, agent, plan: planOf(capacity?.plan), ...reading(capacity, planOf(capacity?.plan), now) } });
    const won = await tx.task.updateMany({ where: { id: t.id, aiRunId: t.aiRunId }, data: { aiRunId: run.id } });
    if (!won.count) throw new Error("Another AI just took it");
  });
  if (t.status !== "doing") await updateTask(actor, t.number, { status: "doing" });
  return t.number;
}

/** The usage figure a run is measured against: the five-hour window, or the week on a plan without one. */
function reading(c: { fiveHourUsed: number | null; fiveHourResetsAt: Date | null; weekUsed: number | null; weekResetsAt: Date | null; reportedAt: Date | null } | null, plan: Plan, now: Date) {
  // An old figure says nothing about the start of this run.
  if (!c?.reportedAt || +now - +c.reportedAt > 30 * 60_000) return { startUsed: null, startResets: null };
  return plan === "ultra" ? { startUsed: c.weekUsed, startResets: c.weekResetsAt } : { startUsed: c.fiveHourUsed, startResets: c.fiveHourResetsAt };
}

/** The result a person accepted for an earlier round of the same repeating task: where the next one starts. */
export async function lastRound(task: { id: string; title: string; repeat: string }) {
  if (!task.repeat) return null;
  const run = await db.aiRun.findFirst({ where: { outcome: "accepted", taskId: { not: task.id }, task: { title: task.title, repeat: task.repeat } }, orderBy: { startedAt: "desc" } });
  return run?.result ?? null;
}

/** A person's own open tasks nobody has offered to AI: something to suggest when the queue is empty. */
export const ownTasks = (userId: string) =>
  db.task.findMany({ where: { assigneeId: userId, status: "todo", aiSize: "" }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { number: "asc" }], take: 5, select: { number: true, title: true } });

/** Two people, or a person and the AI, acting at once: the second finds the run already moved. */
async function move(tx: Prisma.TransactionClient, id: string, from: string, data: Prisma.AiRunUpdateManyMutationInput) {
  if (!(await tx.aiRun.updateMany({ where: { id, outcome: from }, data })).count) throw new Error("Someone else just changed this. Reload and look again.");
}

async function myRun(actor: Actor, task: Task) {
  const run = task.aiRunId ? await db.aiRun.findUnique({ where: { id: task.aiRunId } }) : null;
  if (!run || run.outcome || run.userId !== actor.userId) throw new Error(`Claim T-${task.number} first`);
  if (task.status === "done" || task.status === "dropped") throw new Error(`T-${task.number} was closed (${task.status}) while you worked on it. Nothing to submit.`);
  return run;
}

/** Hand the result to a person. The task is done only when they accept it. */
export async function submitWork(actor: Actor, ref: string | number, result: string) {
  const { userId } = me(actor);
  const text = result.trim();
  if (!text) throw new Error("Say what you did and where to find it");
  const task = await findTask(ref);
  const run = await myRun(actor, task);
  const now = new Date();
  const after = reading(await db.aiCapacity.findUnique({ where: { userId } }), planOf(run.plan), now);
  const sameWindow = !!run.startResets && +run.startResets === +(after.startResets ?? 0);
  await db.$transaction(async (tx) => {
    await move(tx, run.id, "", { outcome: "submitted", endedAt: now, result: text.slice(0, 20_000), units: sameWindow ? unitsBetween(planOf(run.plan), run.startUsed, after.startUsed) : null });
    await tx.taskComment.create({ data: { taskId: task.id, body: text.slice(0, 20_000), ...by(actor) } });
    await logActivity(tx, actor, "task", task.id, "commented", `Finished T-${task.number} for checking: ${text.slice(0, 80)}`);
  });
}

/** Give a task back unfinished, saying why. */
export async function releaseWork(actor: Actor, ref: string | number, why: string, needsPerson = false) {
  const task = await findTask(ref);
  const run = task.aiRunId ? await db.aiRun.findUnique({ where: { id: task.aiRunId } }) : null;
  if (!run || run.outcome) throw new Error(`Nobody is working on T-${task.number}`);
  if (isAI(actor) && run.userId !== actor.userId) throw new Error("Another person's AI has this one");
  await db.$transaction(async (tx) => {
    await move(tx, run.id, "", { outcome: needsPerson ? "blocked" : "released", endedAt: new Date(), result: why.trim().slice(0, 2000) });
    await tx.task.update({ where: { id: task.id }, data: { aiRunId: null } });
    if (why.trim()) await tx.taskComment.create({ data: { taskId: task.id, body: `Gave this back: ${why.trim().slice(0, 2000)}`, ...by(actor) } });
  });
  if (task.status === "doing") await updateTask(actor, task.number, { status: "todo" });
  // Stamped after our own writes, so only a person's later answer reopens a blocked one.
  await db.aiRun.update({ where: { id: run.id }, data: { endedAt: new Date() } });
}

/** What an earlier go at this task left behind, so the next one does not start from nothing. */
export async function previousAttempt(taskId: string) {
  const run = await db.aiRun.findFirst({ where: { taskId, outcome: { in: ["sent_back", "released", "blocked"] } }, orderBy: { startedAt: "desc" } });
  return run?.result || null;
}

/** A person accepts a result (the task is done) or sends it back into the queue with a note. */
export async function reviewWork(actor: Actor, ref: string | number, accept: boolean, note = "") {
  if (isAI(actor)) throw new Error("A person checks AI work");
  const task = await findTask(ref);
  const run = task.aiRunId ? await db.aiRun.findUnique({ where: { id: task.aiRunId } }) : null;
  if (run?.outcome !== "submitted") throw new Error(`T-${task.number} has no result to check`);
  await db.$transaction(async (tx) => {
    await move(tx, run.id, "submitted", { outcome: accept ? "accepted" : "sent_back" });
    // An accepted run stays linked, so undoing "done" can bring the result back.
    if (!accept) await tx.task.update({ where: { id: task.id }, data: { aiRunId: null } });
    if (note.trim()) await tx.taskComment.create({ data: { taskId: task.id, body: note.trim().slice(0, 2000), ...by(actor) } });
  });
  // Done adds the next round of a repeating task, offered to AI the same way.
  await updateTask(actor, task.number, { status: accept ? "done" : "todo" });
}

/** Whose job it is to check a result: the owner of the task, else whoever added it. */
export const reviewer = (t: { assigneeId: string | null; createdById: string | null }) => t.assigneeId ?? t.createdById;

/** What in the queue waits on this person: results to check, and hand-overs an AI suggested on their tasks. */
export const aiForMe = (tasks: AiTask[], userId: string) => tasks.filter((t) => (t.state === "review" || t.state === "unapproved" || t.state === "stuck") && reviewer(t) === userId);

/** For each size and model: what it costs on each person's plan, and who has room for it now. */
export async function handOverFacts(founders: { id: string; name: string | null; email: string }[]) {
  const [rows, units] = await Promise.all([capacities(), unitsBySize()]);
  const rowOf = (id: string) => rows.find((r) => r.userId === id) ?? null;
  const facts: Record<string, { costFor: Record<string, string>; room: string[] }> = {};
  for (const size of Object.keys(units) as Size[]) {
    for (const model of Object.keys(MODELS)) {
      const cost = weighted(units[size], model, size);
      facts[`${size} ${model}`] = {
        costFor: Object.fromEntries(founders.map((f) => [f.id, estimate(cost, planOf(rowOf(f.id)?.plan)).text])),
        room: founders.filter((f) => (room(rowOf(f.id)) ?? 0) >= toStart(cost)).map((f) => (f.name ?? f.email).split(/[ @]/)[0]),
      };
    }
  }
  return facts;
}

/** Upkeep any AI can do with its own tools when the queue is empty. Nothing here needs approval: it only drafts or summarises. */
export async function upkeep() {
  const [meetings, brief] = await Promise.all([
    db.meeting.findMany({ where: { processedAt: null, transcript: { not: "" } }, orderBy: { date: "desc" }, take: 3, select: { id: true, title: true } }),
    briefNote(),
  ]);
  const stale = await briefStaleness(brief.id);
  return [
    ...meetings.map((m) => `Summarise the meeting "${m.title}" (get_meeting ${m.id}, then save_meeting_outcome). About a Small job.`),
    ...(stale.changes.length >= 10 ? [`Bring the company brief up to date: ${stale.changes.length >= 200 ? "many" : stale.changes.length} changes since it was last looked at (get_brief). About a Small job.`] : []),
  ];
}
