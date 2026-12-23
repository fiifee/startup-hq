/** The few best matches for what is being typed into Capture, to jump straight there. */
import { db } from "../db";
import { searchAll } from "./search";

export type Hit = { href: string; ref: string; title: string };

const REF = /^([tegcd])-?\s?(\d+)$/i;

export async function quickFind(query: string): Promise<Hit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const ref = q.match(REF);
  if (ref) {
    const where = { number: Number(ref[2]) };
    const kind = ref[1].toUpperCase();
    const hit = (href: string, row: { title: string } | null) => (row ? [{ href, ref: `${kind}-${where.number}`, title: row.title }] : []);
    if (where.number > 2_000_000_000) return [];
    if (kind === "T") return hit(`/tasks/${where.number}`, await db.task.findUnique({ where }));
    if (kind === "E") return hit(`/timeline/${where.number}`, await db.event.findUnique({ where }));
    if (kind === "G") return hit(`/goals/${where.number}`, await db.goal.findUnique({ where }));
    if (kind === "D") return hit(`/decisions#D-${where.number}`, await db.decision.findUnique({ where }));
    const c = await db.contact.findUnique({ where });
    return hit(`/contacts/${where.number}`, c && { title: c.name });
  }
  const [found, events] = await Promise.all([
    searchAll(q, 4),
    db.event.findMany({ where: { title: { contains: q, mode: "insensitive" }, status: { not: "dismissed" } }, orderBy: { startsAt: "desc" }, take: 3 }),
  ]);
  // Titles first: a word deep in a transcript is what the full search page is for.
  const inTitle = (t: string) => t.toLowerCase().includes(q.toLowerCase());
  return [
    ...found.contacts.map((c) => ({ href: `/contacts/${c.number}`, ref: `C-${c.number}`, title: c.organisation ? `${c.name} · ${c.organisation}` : c.name })),
    ...found.tasks.filter((t) => inTitle(t.title)).map((t) => ({ href: `/tasks/${t.number}`, ref: `T-${t.number}`, title: t.title })),
    ...events.map((e) => ({ href: `/timeline/${e.number}`, ref: `E-${e.number}`, title: e.title })),
    ...found.decisions.filter((d) => inTitle(d.title)).map((d) => ({ href: `/decisions#D-${d.number}`, ref: `D-${d.number}`, title: d.title })),
    ...found.meetings.filter((m) => inTitle(m.title)).map((m) => ({ href: `/meetings/${m.id}`, ref: "Meeting", title: m.title })),
    ...found.notes.filter((n) => inTitle(n.title) && n.kind !== "meeting").map((n) => ({ href: n.kind === "brief" ? "/brief" : `/notes/${n.noteId}`, ref: "Note", title: n.title })),
  ].slice(0, 6);
}
