import Link from "next/link";
import { isLive } from "@/lib/ai-budget";
import { handOverFacts } from "@/lib/services/ai-work";
import { Markdown } from "@/components/markdown";
import { GiveToAI, ReviewButtons } from "@/components/ai-work";
import { notFound } from "next/navigation";
import { ActivityFeed } from "@/components/activity";
import { Byline } from "@/components/people";
import { SuggestionCard } from "@/components/suggestions";
import { AskButton, AskThread } from "@/components/asks";
import { CommentBox, CommentItem, DriveLinks, TaskEditor } from "@/components/task-editor";
import { cardCls, formatDate, h2Cls, relative } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { recentActivity } from "@/lib/services/activity";
import { listFounders } from "@/lib/services/people";
import { listAsks } from "@/lib/services/asks";
import { getTaskDetail } from "@/lib/services/tasks";
import { daysAgo, feedItems } from "@/lib/view";

export async function generateMetadata(props: PageProps<"/tasks/[number]">) {
  await requireUser();
  const x = await getTaskDetail((await props.params).number).catch(() => null);
  return { title: x ? `T-${x.number} ${x.title}` : "Task" };
}

export default async function TaskPage(props: PageProps<"/tasks/[number]">) {
  const user = await requireUser();
  const { number } = await props.params;
  const task = await getTaskDetail(number).catch(() => null);
  if (!task) notFound();
  const [founders, activity, suggestions, goals, asks, meetings, events] = await Promise.all([
    listFounders(),
    recentActivity({ entityType: "task", entityId: task.id, limit: 50 }),
    db.suggestion.findMany({ where: { entityType: "task", entityId: task.id, status: "open" }, orderBy: { createdAt: "asc" } }),
    db.goal.findMany({ where: { OR: [{ status: "active" }, ...(task.goalId ? [{ id: task.goalId }] : [])] }, orderBy: { number: "asc" }, select: { id: true, number: true, title: true } }),
    listAsks({ entityType: "task", entityId: task.id, status: ["open", "answered", "declined"] }),
    // What a comment can be connected to: recent meetings and current events.
    db.meeting.findMany({ orderBy: { date: "desc" }, take: 12, select: { id: true, title: true, date: true } }),
    db.event.findMany({
      where: { status: "confirmed", startsAt: { gte: daysAgo(14) } },
      orderBy: { startsAt: "asc" },
      take: 20,
      select: { id: true, number: true, title: true, startsAt: true },
    }),
  ]);

  const aiFacts = await handOverFacts(founders);
  const aiRun = task.aiRunId ? await db.aiRun.findUnique({ where: { id: task.aiRunId } }) : null;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-2 text-sm text-ink-2 flex-wrap">
        <Link href="/tasks" className="hover:text-ink">Tasks</Link>
        <span>/</span>
        <span className="ref">T-{task.number}</span>
        <span className="ml-auto inline-flex items-center gap-1.5">
          Created by <Byline founders={founders} byId={task.createdById} agent={task.createdAgent} size="xs" /> · {formatDate(task.createdAt)}
        </span>
      </div>
      {task.meeting && (
        <p className="text-sm text-ink-2">
          From meeting <Link href={`/meetings/${task.meeting.id}`} className="underline">{task.meeting.title}</Link> ({formatDate(task.meeting.date)})
        </p>
      )}

      {suggestions.map((s) => (
        <SuggestionCard
          key={s.id}
          founders={founders}
          suggestion={{ id: s.id, byId: s.byId, agent: s.agent, reason: s.reason, createdAt: s.createdAt }}
          changes={Object.entries(s.proposed as Record<string, string>).map(([field, after]) => ({
            label: field === "title" ? "Title" : "Description",
            before: field === "title" ? task.title : task.description,
            after,
          }))}
        />
      ))}

      <section className={`${cardCls} p-4 md:p-5`}>
        <TaskEditor task={task} founders={founders} goals={goals} />
        {task.status !== "done" && task.status !== "dropped" && (
          <div className="mt-4 pt-4 border-t border-line space-y-3">
            {aiRun && isLive(aiRun) && (
              <p className="text-sm text-ink-2 flex items-center gap-2 flex-wrap">
                <Byline founders={founders} byId={aiRun.userId} agent={aiRun.agent} size="xs" /> is working on this, started {relative(aiRun.startedAt)}
              </p>
            )}
            {aiRun?.outcome === "submitted" && (
              <div className="space-y-2">
                <p className="text-sm font-medium flex items-center gap-2 flex-wrap">
                  Result to check <Byline founders={founders} byId={aiRun.userId} agent={aiRun.agent} size="xs" />
                </p>
                <Markdown className="text-sm">{aiRun.result}</Markdown>
                <ReviewButtons taskRef={String(task.number)} />
              </div>
            )}
            <GiveToAI taskRef={String(task.number)} key={task.updatedAt.toISOString()} offer={{ size: task.aiSize, forId: task.aiForId, goal: task.aiGoal, model: task.aiModel }} approved={task.aiApproved} seen={task.updatedAt.toISOString()} facts={aiFacts} me={user.id} founders={founders} />
          </div>
        )}
      </section>

      <section className={`${cardCls} p-4 space-y-3`}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className={h2Cls}>Input from the team</h2>
          <AskButton entityType="task" entityId={task.id} founders={founders} me={user.id} />
        </div>
        {asks.length === 0 && <p className="text-sm text-ink-3">Need someone to look at this? Ask for input, or write @Name in a comment.</p>}
        <AskThread asks={asks} founders={founders} me={user.id} />
      </section>

      <section className={`${cardCls} p-4 space-y-3`}>
        <h2 className={h2Cls}>Drive files</h2>
        <DriveLinks links={task.links} target={{ taskId: task.id }} founders={founders} defaultName={task.title} />
      </section>

      <section className={`${cardCls}`}>
        <h2 className={`${h2Cls} px-4 py-3 border-b border-line`}>Comments</h2>
        <ul className="divide-y divide-line">
          {task.comments.map((c) => <CommentItem key={c.id} comment={c} founders={founders} me={user.id} targets={{ meetings, events }} />)}
        </ul>
        <div className="p-3 border-t border-line">
          <CommentBox taskRef={String(task.number)} founders={founders} me={user.id} />
        </div>
      </section>

      <section className={cardCls}>
        <h2 className={`${h2Cls} px-4 py-3 border-b border-line`}>History</h2>
        <ActivityFeed items={feedItems(activity)} founders={founders} />
      </section>
    </div>
  );
}
