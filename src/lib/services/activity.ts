import { takeBackNext } from "./tasks";
import type { Prisma } from "@/generated/prisma/client";
import type { Actor } from "../actor";
import { db } from "../db";

export type Tx = Prisma.TransactionClient;

export async function logActivity(
  tx: Tx,
  actor: Actor,
  entityType: string,
  entityId: string,
  action: string,
  summary: string,
  before?: unknown,
) {
  await tx.activity.create({
    data: {
      entityType,
      entityId,
      action,
      summary: summary.slice(0, 500),
      before: before === undefined ? undefined : (JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue),
      byId: actor.userId,
      agent: actor.agent,
    },
  });
}

export async function recentActivity(opts: { since?: Date; limit?: number; entityType?: string; entityId?: string } = {}) {
  return db.activity.findMany({
    where: {
      ...(opts.since ? { createdAt: { gte: opts.since } } : {}),
      ...(opts.entityType ? { entityType: opts.entityType } : {}),
      ...(opts.entityId ? { entityId: opts.entityId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: Math.min(opts.limit ?? 30, 200),
  });
}

/** Which logged changes can be undone with one click. */
export function isRevertible(a: { entityType: string; action: string; revertedAt: Date | null }) {
  if (a.revertedAt) return false;
  return (
    (a.entityType === "task" && (a.action === "updated" || a.action === "created")) ||
    (a.entityType === "block" && ["updated", "created", "deleted"].includes(a.action)) ||
    (a.entityType === "decision" && (a.action === "created" || a.action === "updated")) ||
    (a.entityType === "goal" && a.action === "updated") ||
    (a.entityType === "contact" && a.action === "updated") ||
    (a.entityType === "event" && (a.action === "updated" || a.action === "created")) ||
    (a.entityType === "comment" && (a.action === "updated" || a.action === "deleted"))
  );
}

/** Undo one change. The undo is itself logged, by the person who clicked it. */
export async function revertActivity(actor: Actor, activityId: string) {
  return db.$transaction(async (tx) => {
    const a = await tx.activity.findUniqueOrThrow({ where: { id: activityId } });
    if (!isRevertible(a)) throw new Error("This change cannot be undone");
    const before = (a.before ?? {}) as Record<string, unknown>;
    // Undo puts the whole old row back, so anything changed since would be lost with it.
    // Undoing a new task or event only hides it, which loses nothing.
    const onlyHides = a.action === "created" && (a.entityType === "task" || a.entityType === "event");
    const later = onlyHides
      ? null
      : await tx.activity.findFirst({
          where: { entityType: a.entityType, entityId: a.entityId, action: { in: ["updated", "deleted"] }, revertedAt: null, createdAt: { gt: a.createdAt } },
        });
    if (later) throw new Error(`Undo the later change first: ${later.summary}`);

    if (a.entityType === "task") {
      if (a.action === "created") {
        await tx.task.update({ where: { id: a.entityId }, data: { status: "dropped" } });
      } else {
        const { id: _id, number: _n, createdAt: _c, updatedAt: _u, nextId: _x, aiRunId: _r, aiSize: _s, aiForId: _f, aiApproved: _o, aiGoal: _g, aiModel: _m, ...fields } = before as Record<string, unknown>;
        void _id; void _n; void _c; void _u; void _x; void _r; void _s; void _f; void _o; void _g; void _m;
        const now = await tx.task.findUnique({ where: { id: a.entityId } });
        // Undoing "done" or "skip" also takes back the round it added.
        const closed = (s: unknown) => s === "done" || s === "dropped";
        const clear = !!now && closed(now.status) && !closed(fields.status) && (await takeBackNext(tx, now.nextId));
        // Undoing an accepted AI result puts it back to be checked.
        let aiRunId: string | undefined;
        const linked = before.aiRunId as string | null | undefined;
        if (linked && now?.status === "done" && fields.status !== "done") {
          if ((await tx.aiRun.updateMany({ where: { id: linked, outcome: "accepted" }, data: { outcome: "submitted" } })).count) aiRunId = linked;
        }
        await tx.task.update({
          where: { id: a.entityId },
          data: {
            ...fields,
            ...(aiRunId ? { aiRunId } : {}),
            ...(clear ? { nextId: null } : {}),
            // Undo restores the task, never an offer to AI; older wording needs a new OK.
            ...(now && (fields.title !== now.title || fields.description !== now.description) ? { aiApproved: false } : {}),
            dueDate: fields.dueDate ? new Date(fields.dueDate as string) : null,
            completedAt: fields.completedAt ? new Date(fields.completedAt as string) : null,
          } as Prisma.TaskUncheckedUpdateInput,
        });
      }
    } else if (a.entityType === "block") {
      if (a.action === "created") {
        await tx.block.deleteMany({ where: { id: a.entityId } });
      } else if (a.action === "updated") {
        await tx.block.update({
          where: { id: a.entityId },
          data: { content: before.content as string, byId: before.byId as string | null, agent: before.agent as string | null },
        });
      } else if (a.action === "deleted") {
        await tx.block.create({
          data: {
            id: a.entityId,
            noteId: before.noteId as string,
            position: before.position as number,
            content: before.content as string,
            byId: before.byId as string | null,
            agent: before.agent as string | null,
          },
        });
      }
    } else if (a.entityType === "comment") {
      if (a.action === "updated") {
        await tx.taskComment.update({
          where: { id: a.entityId },
          data: { body: before.body as string, editedById: (before.editedById as string | null) ?? null, editedAt: before.editedAt ? new Date(before.editedAt as string) : null },
        });
      } else {
        await tx.taskComment.create({
          data: {
            id: a.entityId,
            taskId: before.taskId as string,
            body: before.body as string,
            byId: before.byId as string | null,
            agent: before.agent as string | null,
            createdAt: new Date(before.createdAt as string),
          },
        });
      }
    } else if (a.entityType === "event") {
      if (a.action === "created") {
        await tx.event.update({ where: { id: a.entityId }, data: { status: "dismissed" } });
      } else {
        await tx.event.update({
          where: { id: a.entityId },
          data: {
            title: before.title as string,
            description: before.description as string,
            kind: before.kind as string,
            importance: before.importance as string,
            status: before.status as string,
            location: before.location as string,
            url: before.url as string,
            links: (before.links ?? []) as Prisma.InputJsonValue,
            allDay: before.allDay as boolean,
            timezone: before.timezone as string,
            startsAt: new Date(before.startsAt as string),
            endsAt: before.endsAt ? new Date(before.endsAt as string) : null,
            textById: before.textById as string | null,
            textAgent: before.textAgent as string | null,
          },
        });
      }
    } else if (a.entityType === "contact") {
      const { id: _id, number: _n, createdAt: _c, updatedAt: _u, ...fields } = before;
      void _id; void _n; void _c; void _u;
      await tx.contact.update({
        where: { id: a.entityId },
        data: { ...fields, nextDate: fields.nextDate ? new Date(fields.nextDate as string) : null } as Prisma.ContactUncheckedUpdateInput,
      });
    } else if (a.entityType === "goal") {
      await tx.goal.update({
        where: { id: a.entityId },
        data: {
          title: before.title as string,
          description: before.description as string,
          status: before.status as string,
          horizon: before.horizon as string,
          targetDate: before.targetDate ? new Date(before.targetDate as string) : null,
          achievedAt: before.achievedAt ? new Date(before.achievedAt as string) : null,
          ownerId: before.ownerId as string | null,
          textById: before.textById as string | null,
          textAgent: before.textAgent as string | null,
        },
      });
    } else if (a.entityType === "decision") {
      if (a.action === "created") {
        await tx.decision.delete({ where: { id: a.entityId } });
      } else {
        await tx.decision.update({
          where: { id: a.entityId },
          data: {
            title: before.title as string,
            rationale: before.rationale as string,
            status: before.status as string,
            decidedAt: new Date(before.decidedAt as string),
            textById: (before.textById as string | null) ?? null,
            textAgent: (before.textAgent as string | null) ?? null,
          },
        });
      }
    }

    await tx.activity.update({ where: { id: a.id }, data: { revertedAt: new Date() } });
    await logActivity(tx, actor, a.entityType, a.entityId, "reverted", `Undid: ${a.summary}`);
  });
}
