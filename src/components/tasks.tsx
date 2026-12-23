"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, Target, X, Repeat, Bot } from "lucide-react";
import { confirmTasksAction, createTaskAction, updateTaskAction } from "@/app/actions";
import { DateInput } from "./date-input";
import { shortName } from "@/lib/names";
import { Avatar, Byline, type Founder } from "./people";
import { btnIcon, btnPrimary, btnPrimarySm, btnSecondarySm, dueLabel, inputCls, PRIORITY_META, selectCls, STATUS_META, quietLabel } from "./ui";
import { useAction } from "./use-action";

export type TaskLite = {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  repeat?: string;
  aiSize?: string;
  updatedAt?: Date;
  assigneeId: string | null;
  createdById: string | null;
  createdAgent: string | null;
  tags: string[];
  goal?: { number: number; title: string } | null;
};

export function StatusSelect({ task, compact = false }: { task: Pick<TaskLite, "number" | "status">; compact?: boolean }) {
  const { pending, run } = useAction();
  const meta = STATUS_META[task.status] ?? STATUS_META.todo;
  return (
    <select
      aria-label="Status"
      value={task.status}
      disabled={pending}
      onChange={(e) => run(() => updateTaskAction(String(task.number), { status: e.target.value }))}
      className={`${compact ? "h-7 text-xs w-[92px]" : "h-8 text-sm"} px-1.5 rounded border font-medium cursor-pointer appearance-none text-center ${meta.cls}`}
    >
      {Object.entries(STATUS_META).map(([k, v]) => (
        <option key={k} value={k}>{v.label}</option>
      ))}
    </select>
  );
}

export function TaskRow({ task, founders, showConfirm = true }: { task: TaskLite; founders: Founder[]; showConfirm?: boolean }) {
  const { pending, run } = useAction();
  const assignee = founders.find((f) => f.id === task.assigneeId);
  const due = task.status === "done" || task.status === "dropped" ? null : dueLabel(task.dueDate);
  const pr = PRIORITY_META[task.priority];
  const quiet = quietLabel(task);
  // Confirming or dropping folds the row away while the server catches up.
  const [leave, setLeave] = useState(false);
  const decide = (keep: boolean) => {
    setLeave(true);
    run(() => confirmTasksAction([String(task.number)], keep), keep ? (task.status === "backlog" ? "Moved to To do" : "Confirmed") : undefined);
  };
  return (
    <li className={`arrive flex items-center gap-3 pl-4 pr-3 py-2 min-h-12 [--mark-top:50%] [--mark-shift:-50%] ${task.createdAgent ? "ai-tint" : ""} ${pending && leave ? "leaving" : ""}`} style={{ ["--who" as string]: founders.find((f) => f.id === task.createdById)?.color ?? "#7b776f" }}>
      {/* A proposed task has its own Confirm and Drop buttons, so phones skip the status box. */}
      <span className={showConfirm && task.status === "proposed" ? "hidden sm:contents" : "contents"}>
        <StatusSelect task={task} compact />
      </span>
      <div className="flex-1 min-w-0">
        <Link href={`/tasks/${task.number}`} className={`block sm:truncate hover:underline ${task.status === "done" || task.status === "dropped" ? "text-ink-3 line-through" : ""}`}>
          <span className="ref mr-1.5">T-{task.number}</span>
          {task.title}
        </Link>
        <div className="flex items-center gap-2 flex-wrap text-xs mt-0.5">
          {task.createdAgent && <Byline founders={founders} byId={task.createdById} agent={task.createdAgent} size="xs" />}
          {(task.priority === "high" || task.priority === "urgent") && <span className={pr.cls}>{pr.label}</span>}
          {task.aiSize && task.status !== "done" && task.status !== "dropped" && <span className="text-ink-3 inline-flex items-center gap-1"><Bot className="w-3 h-3" aria-hidden />for AI</span>}
          {quiet && <span className="text-warn">{quiet}</span>}
          {task.repeat && <span className="text-ink-3 inline-flex items-center gap-1"><Repeat className="w-3 h-3" aria-hidden />{task.repeat}</span>}
          {due && <span className={due.tone === "late" ? "text-danger font-medium" : due.tone === "soon" ? "text-warn" : "text-ink-2"}>{due.text}</span>}
          {task.goal && <Link href={`/goals/${task.goal.number}`} className="text-ink-2 hover:underline truncate max-w-[220px] inline-flex items-center gap-1"><Target className="w-3 h-3 shrink-0" aria-hidden />{task.goal.title}</Link>}
          {task.tags.map((t) => <span key={t} className="text-ink-3">#{t}</span>)}
        </div>
      </div>
      {showConfirm && task.status === "backlog" && (
        <button disabled={pending} onClick={() => decide(true)} title="Move to To do" className={btnSecondarySm}>
          <Check className="w-3.5 h-3.5" /> <span className="hidden sm:inline">To do</span>
        </button>
      )}
      {showConfirm && task.status === "proposed" && (
        <div className="flex gap-1">
          <button disabled={pending} onClick={() => decide(true)} title="Confirm: move to To do" className={btnSecondarySm}>
            <Check className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Confirm</span>
          </button>
          <button disabled={pending} onClick={() => decide(false)} title="Drop" aria-label="Drop" className={btnIcon}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      <Avatar user={assignee} />
    </li>
  );
}

export function TaskList({ tasks, founders, empty = "Nothing here." }: { tasks: TaskLite[]; founders: Founder[]; empty?: string }) {
  if (!tasks.length) return <p className="px-3 py-4 text-sm text-ink-3">{empty}</p>;
  return (
    <ul className="divide-y divide-line">
      {tasks.map((t) => <TaskRow key={t.id} task={t} founders={founders} />)}
    </ul>
  );
}

export function ConfirmAll({ refs }: { refs: string[] }) {
  const { pending, run } = useAction();
  if (!refs.length) return null;
  return (
    <button disabled={pending} onClick={() => run(() => confirmTasksAction(refs, true), `Confirmed ${refs.length} tasks`)} className={btnPrimarySm}>
      <Check className="w-3.5 h-3.5" /> Confirm all {refs.length}
    </button>
  );
}

export function QuickAddTask({ founders, me, meetingId, goal, eventId, status }: { founders: Founder[]; me: string; meetingId?: string; goal?: string; eventId?: string; status?: "backlog" }) {
  const { pending, run } = useAction();
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState(me);
  const [due, setDue] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        run(
          () => createTaskAction({ title, assignee: assignee || null, due: due || null, meetingId, goal, eventId, status }),
          undefined,
          () => {
            setTitle("");
            setDue("");
          },
        );
      }}
      className="flex flex-wrap gap-2"
    >
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={status === "backlog" ? "Add to backlog…" : "Add a task…"} aria-label="New task title" className={`${inputCls} flex-1 min-w-[200px]`} />
      <select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assignee" className={selectCls}>
        <option value="">Unassigned</option>
        {founders.map((f) => <option key={f.id} value={f.id}>{shortName(f, founders)}</option>)}
      </select>
      <DateInput value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" className={`${selectCls} w-[130px]`} />
      <button disabled={pending || !title.trim()} className={btnPrimary}>Add</button>
    </form>
  );
}
