import Link from "next/link";
import { PlanForm, QueueActions, ReviewButtons } from "@/components/ai-work";
import { CopyButton } from "@/components/settings";
import { Markdown } from "@/components/markdown";
import { Avatar, Byline, firstName } from "@/components/people";
import { cardCls, formatDate, h1Cls, h2Cls, relative } from "@/components/ui";
import { current, estimate, expiring, modelOf, MODELS, planOf, PLANS, room, toStart, weighted, type Reading } from "@/lib/ai-budget";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { aiTasks, capacities, reviewer, unitsBySize } from "@/lib/services/ai-work";
import { listFounders } from "@/lib/services/people";

export const metadata = { title: "AI work" };

const PHRASE = "Find what needs tokens in Startup HQ and get to work.";

function Meter({ label, used }: { label: string; used: number | null }) {
  if (used === null) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-ink-2">
      <span className="w-12">{label}</span>
      <span className="flex-1 h-1.5 rounded-full bg-sunken overflow-hidden" role="meter" aria-label={`${label} used`} aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100}>
        <span className="block h-full bg-accent" style={{ width: `${Math.min(100, used)}%` }} />
      </span>
      <span className="w-16 text-right tabular">{Math.round(100 - used)}% left</span>
    </div>
  );
}

function PersonCapacity({ reading }: { reading: Reading }) {
  const used = current(reading);
  const soon = expiring(reading);
  return (
    <div className="space-y-1.5">
      <Meter label="5 hours" used={PLANS[planOf(reading.plan)].window === null ? null : used.fiveHour} />
      <Meter label="Week" used={used.week} />
      <p className={`text-xs ${soon ? "text-warn" : "text-ink-3"}`}>
        {soon ? `${soon.unused}% of the week goes unused in ${soon.hours} h` : reading.reportedAt ? `Reported ${relative(reading.reportedAt)}` : "No usage reported"}
      </p>
    </div>
  );
}

function Takers({ takers }: { takers: string[] }) {
  return takers.length ? <span className="text-ok">fits {takers.join(", ")}</span> : null;
}

/** Who has AI capacity to spare, and the work waiting for it. */
export default async function AiPage() {
  const user = await requireUser();
  const [tasks, founders, rows, units, done] = await Promise.all([
    aiTasks(),
    listFounders(),
    capacities(),
    unitsBySize(),
    db.aiRun.findMany({ where: { outcome: "accepted" }, orderBy: { endedAt: "desc" }, take: 8, include: { task: { select: { number: true, title: true } } } }),
  ]);
  const mine = rows.find((r) => r.userId === user.id);
  const myPlan = planOf(mine?.plan);
  const review = tasks.filter((t) => t.state === "review");
  const queue = tasks.filter((t) => t.state !== "review");
  const who = (id: string | null) => founders.find((f) => f.id === id);
  const sub = "px-4 py-3 border-b border-line";
  /** Who has room for something this big, from what their machines reported. */
  const takers = (cost: number) => founders.filter((f) => (room(rows.find((r) => r.userId === f.id) ?? null) ?? 0) >= toStart(cost)).map((f) => firstName(f));

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className={h1Cls}>AI work</h1>
        <p className="text-ink-2 mt-1">Hand tasks to whoever has capacity to spare. Say this to your own AI:</p>
        <div className="mt-2 flex items-center gap-2 flex-wrap">
          <code className="text-sm bg-sunken rounded px-2 py-1">{PHRASE}</code>
          <CopyButton text={PHRASE} />
        </div>
      </div>

      <section className={cardCls}>
        <h2 className={`${h2Cls} ${sub}`}>Capacity</h2>
        <ul className="grid gap-4 p-4 sm:grid-cols-3">
          {founders.map((f) => {
            const r = rows.find((x) => x.userId === f.id);
            return (
              <li key={f.id} className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Avatar user={f} size={20} />
                  {firstName(f)}
                  {r && <span className="text-xs font-normal text-ink-3">{PLANS[planOf(r.plan)].label}</span>}
                </div>
                {r ? <PersonCapacity reading={r} /> : <p className="text-xs text-ink-3">No usage reported</p>}
              </li>
            );
          })}
        </ul>
        <div className="px-4 py-3 border-t border-line"><PlanForm plan={myPlan} keep={mine?.keep ?? 20} /></div>
      </section>

      {review.length > 0 && (
        <section className={cardCls}>
          <h2 className={`${h2Cls} ${sub}`}>To check</h2>
          <ul className="divide-y divide-line">
            {review.map((t) => (
              <li key={t.id} className="px-4 py-3 space-y-2">
                <div className="text-sm">
                  <Link href={`/tasks/${t.number}`} className="font-medium hover:underline"><span className="ref mr-1.5">T-{t.number}</span>{t.title}</Link>
                  <div className="flex items-center gap-2 text-xs text-ink-3 mt-0.5">
                    {t.run && <><Byline founders={founders} byId={t.run.userId} agent={t.run.agent} size="xs" />{t.run.endedAt && relative(t.run.endedAt)}</>}
                    {reviewer(t) && reviewer(t) !== user.id && <span>for {firstName(who(reviewer(t))!)} to check</span>}
                  </div>
                </div>
                {t.run && <Markdown className="text-sm">{t.run.result}</Markdown>}
                <ReviewButtons taskRef={String(t.number)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={cardCls}>
        <h2 className={`${h2Cls} ${sub}`}>Queue</h2>
        {queue.length === 0 && <p className="px-4 py-6 text-sm text-ink-3">Nothing handed to AI. Open a task and pick a size under “Give to AI”.</p>}
        <ul className="divide-y divide-line">
          {queue.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="flex-1 min-w-0">
                <Link href={`/tasks/${t.number}`} className="block sm:truncate text-sm hover:underline"><span className="ref mr-1.5">T-{t.number}</span>{t.title}</Link>
                <div className="text-xs text-ink-2 flex flex-wrap gap-x-2">
                  <span>{estimate(weighted(units[t.aiSize as keyof typeof units], t.aiModel, t.aiSize), t.aiForId ? planOf(rows.find((r) => r.userId === t.aiForId)?.plan) : myPlan).text}</span>
                  {t.aiGoal && <span className="basis-full">{t.aiGoal}</span>}
                  <span>{MODELS[modelOf(t.aiModel, t.aiSize)].label.toLowerCase()}</span>
                  {t.aiForId && <span>for {firstName(who(t.aiForId)!)}&apos;s AI</span>}
                  {t.repeat && <span>{t.repeat}</span>}
                  {t.state === "running" && t.run && <span className="text-ok">{firstName(who(t.run.userId)!)}&apos;s {t.run.agent} is on it, started {relative(t.run.startedAt)}</span>}
                  {t.state === "unapproved" && <span className="text-warn">an AI suggests this</span>}
                  {t.state === "later" && t.dueDate && <span className="text-ink-3">opens 2 days before {formatDate(t.dueDate, false)}</span>}
                  {t.state === "open" && !t.aiForId && <Takers takers={takers(weighted(units[t.aiSize as keyof typeof units], t.aiModel, t.aiSize))} />}
                  {t.state === "stuck" && <span className="text-warn">given back, needs a person: {t.stuck}</span>}
                  {t.state === "held" && <span className="text-ink-3">{t.status === "blocked" ? "blocked" : "not confirmed yet"}</span>}
                </div>
              </div>
              <QueueActions taskRef={String(t.number)} running={t.state === "running"} approved={t.aiApproved} />
            </li>
          ))}
        </ul>
      </section>

      {done.length > 0 && (
        <section className={cardCls}>
          <h2 className={`${h2Cls} ${sub}`}>Done by AI</h2>
          <ul className="divide-y divide-line">
            {done.map((r) => (
              <li key={r.id} className="flex items-center gap-2 px-4 py-2 text-sm">
                <Link href={`/tasks/${r.task.number}`} className="flex-1 min-w-0 truncate hover:underline"><span className="ref mr-1.5">T-{r.task.number}</span>{r.task.title}</Link>
                <Byline founders={founders} byId={r.userId} agent={r.agent} size="xs" />
              </li>
            ))}
          </ul>
        </section>
      )}

      <details className={cardCls}>
        <summary className="px-4 py-3 text-sm cursor-pointer font-medium">Setting it up</summary>
        <div className="px-4 pb-4 border-t border-line pt-3">
          <Markdown className="text-sm">{`- **Connect your AI** to Startup HQ under Settings (Claude, ChatGPT, or a token for Claude Code).
- **Let it see your usage** (Claude Code): add the status line script in agent/claude-code (Codex: agent/codex), with a token whose AI name is Usage. It sends only percentages and reset times. Without it, tell your AI roughly how much you have left.
- **Leave it running**: agent/claude-code/spare-loop.py takes work that fits, with the model each task names, on your own login.
- **Every hand-over needs a goal** ("Done when …"), so an AI never has to stop and ask.
- Each person runs their own AI on their own plan. Nobody's login is shared or stored here, and Startup HQ runs nothing by itself.
- Sizes are estimates until a few finished runs have been measured.`}</Markdown>
        </div>
      </details>
    </div>
  );
}
