import Link from "next/link";
import { ActivityFeed } from "@/components/activity";
import { Markdown } from "@/components/markdown";
import { Byline, firstName } from "@/components/people";
import { AskCard, AskThread } from "@/components/asks";
import { SuggestionList } from "@/components/suggestion-list";
import { ConfirmAll, QuickAddTask, TaskList } from "@/components/tasks";
import { ConfirmAllEvents, EventLinks, ImportanceChip, ProposedEvent } from "@/components/timeline";
import { cardCls, formatDate, h1Cls, h2Cls } from "@/components/ui";
import { SinceLastVisit } from "@/components/since";
import { ContactList } from "@/components/contact-list";
import { dueContacts } from "@/lib/services/contacts";
import { aiForMe, aiTasks } from "@/lib/services/ai-work";
import { expiring } from "@/lib/ai-budget";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { recentActivity } from "@/lib/services/activity";
import { briefStaleness, briefNote } from "@/lib/services/brief";
import { listFounders } from "@/lib/services/people";
import { listAsks } from "@/lib/services/asks";
import { listOpenSuggestions } from "@/lib/services/suggestions";
import { eventLinks, isJoinLink } from "@/lib/links";
import { sinceLastVisit } from "@/lib/services/since";
import { daysUntil, formatWhen, hm } from "@/lib/time";
import { daysAgo, feedItems } from "@/lib/view";

/**
 * Home is the inbox: what needs you, your tasks, the week's summary, and
 * everything that changed (with Undo).
 */
export default async function Home() {
  const user = await requireUser();
  const brief = await briefNote();
  const [founders, mine, proposed, suggestions, activity, agenda, lastMeeting, staleness, weekly, proposedEvents, comingUp, asksToMe, myAsks, followUps, aiQueue, myCapacity] = await Promise.all([
    listFounders(),
    db.task.findMany({
      where: { assigneeId: user.id, status: { in: ["todo", "doing", "blocked"] } },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { number: "desc" }],
      take: 30,
      include: { goal: { select: { number: true, title: true } } },
    }),
    db.task.findMany({ where: { status: "proposed" }, orderBy: { number: "asc" }, include: { goal: { select: { number: true, title: true } } } }),
    listOpenSuggestions(),
    recentActivity({ limit: 20 }),
    db.agendaItem.findMany({ where: { meetingId: null, done: false }, orderBy: { createdAt: "asc" }, take: 4 }),
    db.meeting.findFirst({ orderBy: { date: "desc" } }),
    briefStaleness(brief.id),
    db.note.findFirst({
      where: { kind: "weekly", archivedAt: null, createdAt: { gte: daysAgo(7) } },
      orderBy: { createdAt: "desc" },
      include: { blocks: { orderBy: { position: "asc" }, take: 12 } },
    }),
    db.event.findMany({ where: { status: "proposed" }, include: { attendance: true }, orderBy: { startsAt: "asc" } }),
    db.event.findMany({
      where: { status: "confirmed", startsAt: { gte: daysAgo(0.5) } },
      include: { attendance: true },
      orderBy: { startsAt: "asc" },
      take: 4,
    }),
    listAsks({ toId: user.id, status: ["open"] }),
    listAsks({ involving: user.id, since: daysAgo(14), status: ["open", "answered", "declined"], limit: 30 }),
    dueContacts(user.id, user.timezone),
    aiTasks(),
    db.aiCapacity.findUnique({ where: { userId: user.id } }),
  ]);
  const aiMine = aiForMe(aiQueue, user.id);
  // Capacity about to be lost, while there is work it could take.
  const spare = expiring(myCapacity);
  const aiOpen = aiQueue.filter((t) => t.state === "open" && (!t.aiForId || t.aiForId === user.id)).length;
  const aiHanded = aiQueue.filter((t) => t.state === "open" && t.aiForId === user.id).length;
  const away = await sinceLastVisit(user.id);
  const awayAt = formatWhen(away.since, false, user.timezone).main;
  // The server runs on UTC, so the hour is read in the viewer's own zone.
  const hour = Number(hm(new Date(), user.timezone).slice(0, 2));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  // Recent requests either way, minus open ones to me (those are under Needs you).
  const pastAsks = myAsks
    .filter((a) => !(a.status === "open" && a.toId === user.id))
    .sort((a, b) => +(b.answeredAt ?? b.createdAt) - +(a.answeredAt ?? a.createdAt));
  const needsYou = proposed.length + suggestions.length + proposedEvents.length + asksToMe.length + followUps.length + aiMine.length;

  // The AI's Progress / Stuck / Needs a decision, without the fact lists below it (they start at the bold date range).
  const factsAt = weekly ? weekly.blocks.findIndex((b) => /^\*\*\d{2}\.\d{2}\.\d{2}/.test(b.content)) : -1;
  const weeklyPreview = weekly ? weekly.blocks.slice(0, factsAt > 0 ? factsAt : 3).map((b) => b.content).join("\n\n") : "";
  const groupHead = "flex items-center justify-between gap-3 px-4 pt-3 pb-1";
  const groupLabel = "text-sm font-medium text-ink-2";
  const link = "text-sm text-ink-2 hover:text-ink";

  return (
    <div className="max-w-5xl mx-auto space-y-10">
      <header>
        <h1 className={h1Cls}>{greeting}, {firstName(user)}</h1>
        <p className="text-ink-2 mt-1">
          {needsYou ? `${needsYou} thing${needsYou === 1 ? "" : "s"} need${needsYou === 1 ? "s" : ""} you. ` : "Nothing waiting for you. "}
          {mine.length ? `${mine.length} open task${mine.length === 1 ? "" : "s"} on you.` : ""}
        </p>
      </header>

      {weekly && (
        <section className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className={h2Cls}>{weekly.title}</h2>
            <span className="inline-flex items-center gap-3">
              <Byline founders={founders} byId={weekly.createdById} agent={weekly.createdAgent} size="xs" />
              <Link href={`/notes/${weekly.id}`} className={link}>Read →</Link>
            </span>
          </div>
          <Link href={`/notes/${weekly.id}`} className="block rounded-md -mx-2 px-2 py-1 hover:bg-ink/[0.03]">
            <Markdown className="text-sm text-ink-2">{weeklyPreview}</Markdown>
          </Link>
        </section>
      )}

      {aiHanded > 0 && (
        <p className="text-sm text-ink-2">
          {aiHanded} task{aiHanded === 1 ? " was" : "s were"} handed to your AI. Tell it “find what needs tokens”. <Link href="/ai" className="underline">See the queue</Link>
        </p>
      )}

      {spare && aiOpen > 0 && (
        <p className="text-sm text-warn">
          {spare.unused}% of your AI week goes unused in {spare.hours} h, and {aiOpen} task{aiOpen === 1 ? " is" : "s are"} waiting. <Link href="/ai" className="underline">Put it to work</Link>
        </p>
      )}

      {needsYou > 0 && (
        <section className="space-y-3">
          <h2 className={h2Cls}>Needs you</h2>
          <div className={`${cardCls} divide-y divide-line overflow-hidden`}>
            {asksToMe.length > 0 && (
              <div>
                <h3 className={`${groupHead} ${groupLabel}`}>Asked of you</h3>
                <ul className="divide-y divide-line">{asksToMe.map((a) => <AskCard key={a.id} ask={a} founders={founders} />)}</ul>
              </div>
            )}
            {aiMine.length > 0 && (
              <div>
                <h3 className={`${groupHead} ${groupLabel}`}>AI work to check</h3>
                <ul className="divide-y divide-line">
                  {aiMine.map((t) => (
                    <li key={t.id} className="px-4 py-2.5 text-sm">
                      <Link href={`/tasks/${t.number}`} className="hover:underline"><span className="ref mr-1.5">T-{t.number}</span>{t.title}</Link>
                      <span className="text-xs text-ink-3"> · {t.state === "review" ? "finished, check it" : t.state === "stuck" ? "given back, needs you" : "an AI suggests handing this over"}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {followUps.length > 0 && (
              <div>
                <h3 className={`${groupHead} ${groupLabel}`}>Follow up</h3>
                <ContactList contacts={followUps} founders={founders} empty="" />
              </div>
            )}
            {proposed.length > 0 && (
              <div>
                <div className={groupHead}>
                  <h3 className={groupLabel}>Proposed tasks</h3>
                  <ConfirmAll refs={proposed.map((t) => String(t.number))} />
                </div>
                <TaskList tasks={proposed} founders={founders} />
              </div>
            )}
            {proposedEvents.length > 0 && (
              <div>
                <div className={groupHead}>
                  <h3 className={groupLabel}>Dates found in chats</h3>
                  <ConfirmAllEvents refs={proposedEvents.map((e) => String(e.number))} />
                </div>
                <ul className="divide-y divide-line">
                  {proposedEvents.map((e) => <ProposedEvent key={e.id} event={e} founders={founders} tz={user.timezone} />)}
                </ul>
              </div>
            )}
            {suggestions.length > 0 && (
              <div>
                <h3 className={`${groupHead} ${groupLabel}`}>Suggested edits to your text</h3>
                <div className="divide-y divide-line"><SuggestionList suggestions={suggestions} founders={founders} flat /></div>
              </div>
            )}
          </div>
        </section>
      )}

      {away.changes.length > 0 && <SinceLastVisit when={awayAt} changes={away.changes} founders={founders} />}

      {pastAsks.length > 0 && (
        <section>
          <AskThread asks={pastAsks} founders={founders} me={user.id} withTarget title="Requests" />
        </section>
      )}

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_300px]">
        <div className="space-y-10 min-w-0">
          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className={h2Cls}>Your tasks</h2>
              <Link href="/tasks?who=me" className={link}>All tasks →</Link>
            </div>
            <div className={cardCls}>
              <div className="p-3 border-b border-line"><QuickAddTask founders={founders} me={user.id} /></div>
              <TaskList tasks={mine} founders={founders} empty="No open tasks. Add one above, or press Capture." />
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className={h2Cls}>What changed</h2>
              <Link href="/activity" className={link}>Full history →</Link>
            </div>
            <div className={cardCls}>
              <ActivityFeed items={feedItems(activity).slice(0, 8)} founders={founders} />
            </div>
          </section>
        </div>

        <aside className="space-y-8 lg:border-l lg:border-line lg:pl-8">
          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h2 className={h2Cls}>Coming up</h2>
              <Link href="/timeline" className={link}>Timeline →</Link>
            </div>
            {comingUp.length === 0 && <p className="text-sm text-ink-3">Nothing on the timeline.</p>}
            <ul className="space-y-3">
              {comingUp.map((e) => {
                const mine = e.attendance.find((a) => a.userId === user.id)?.status;
                return (
                  <li key={e.id} className="text-sm">
                    <Link href={`/timeline/${e.number}`} className="hover:underline font-medium">{e.title}</Link>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-ink-2 mt-0.5">
                      <span className="ref text-ink-2">{formatWhen(e.startsAt, e.allDay, user.timezone, e.timezone).main}</span>
                      {e.importance === "mandatory" && <ImportanceChip importance="mandatory" />}
                      <span className={mine ? "text-ink-3" : e.importance === "mandatory" ? "text-danger" : "text-ink-3"}>
                        {mine === "going" ? "You're going" : mine === "maybe" ? "Maybe" : mine === "no" ? "Not going" : "No answer yet"}
                      </span>
                    </div>
                    <div className="mt-1">
                      <EventLinks links={eventLinks(e).filter((l) => isJoinLink(l.url))} today={daysUntil(e.startsAt, user.timezone, e.allDay) === 0} compact />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="space-y-2">
            <div className="flex items-baseline justify-between">
              <h2 className={h2Cls}>Next meeting</h2>
              <Link href="/meetings" className={link}>Agenda →</Link>
            </div>
            {agenda.length ? (
              <ul className="text-sm list-disc pl-5 space-y-0.5 marker:text-ink-3">{agenda.map((a) => <li key={a.id}>{a.text}</li>)}</ul>
            ) : (
              <p className="text-sm text-ink-3">No topics yet.</p>
            )}
            {lastMeeting && (
              <p className="text-xs text-ink-3">
                Last: <Link href={`/meetings/${lastMeeting.id}`} className="underline underline-offset-2">{lastMeeting.title}</Link>, <span className="ref">{formatDate(lastMeeting.date, false)}</span>
              </p>
            )}
          </section>
          <section className="space-y-1">
            <div className="flex items-baseline justify-between">
              <h2 className={h2Cls}>Company brief</h2>
              <Link href="/brief" className={link}>Open →</Link>
            </div>
            <p className="text-sm text-ink-2">
              {staleness.changes.length
                ? `${staleness.changes.length} change${staleness.changes.length === 1 ? "" : "s"} since the story was updated.`
                : "Up to date."}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
