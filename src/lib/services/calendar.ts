/**
 * A read-only calendar feed per person: confirmed events, their own task deadlines and follow-ups, for
 * Google Calendar, Apple or Outlook to subscribe to. Calendar apps cannot sign in, so the
 * address itself is the key: it is signed with APP_SECRET and can be reset.
 */
import { createHmac } from "node:crypto";
import { randomToken, safeEqual } from "../crypto";
import { db } from "../db";
import { eventLinks } from "../links";

const nonceKey = (userId: string) => `calendar:${userId}`;

async function sign(userId: string) {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 32) throw new Error("APP_SECRET must be set (32+ chars)");
  const nonce = (await db.setting.findUnique({ where: { key: nonceKey(userId) } }))?.value ?? "";
  return createHmac("sha256", secret).update(`calendar:${userId}:${nonce}`).digest("base64url");
}

export async function calendarPath(userId: string) {
  return `/api/calendar/${userId}.${await sign(userId)}`;
}

/** Makes the old address stop working. */
export async function resetCalendar(userId: string) {
  const value = randomToken("", 16);
  await db.setting.upsert({ where: { key: nonceKey(userId) }, update: { value }, create: { key: nonceKey(userId), value } });
}

/** The person a feed address belongs to, or null if it is wrong or was reset. */
export async function calendarUser(token: string) {
  const [userId, sig] = token.replace(/\.ics$/, "").split(".");
  if (!userId || !sig || !safeEqual(sig, await sign(userId))) return null;
  return db.user.findUnique({ where: { id: userId }, select: { id: true } });
}

const text = (v: string) => v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** RFC 5545 caps a line at 75 bytes; longer ones continue on lines starting with a space. */
export function fold(line: string) {
  let out = "";
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += ch;
    size += n;
  }
  return out;
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
const day = (d: Date) => stamp(d).slice(0, 8);
const nextDay = (d: Date) => new Date(+d + 86_400_000);

type Entry = { uid: string; title: string; start: Date; end?: Date | null; allDay: boolean; description?: string; location?: string; url: string; changed: Date };

function vevent(e: Entry) {
  return [
    "BEGIN:VEVENT",
    `UID:${e.uid}@startup-hq`,
    `DTSTAMP:${stamp(e.changed)}`,
    ...(e.allDay
      ? [`DTSTART;VALUE=DATE:${day(e.start)}`, `DTEND;VALUE=DATE:${day(nextDay(e.end ?? e.start))}`]
      : [`DTSTART:${stamp(e.start)}`, `DTEND:${stamp(e.end ?? new Date(+e.start + 3_600_000))}`]),
    `SUMMARY:${text(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${text(e.description)}`] : []),
    ...(e.location ? [`LOCATION:${text(e.location)}`] : []),
    `URL:${e.url}`,
    "END:VEVENT",
  ];
}

export async function calendarFeed(userId: string, origin: string) {
  const [events, tasks, contacts] = await Promise.all([
    db.event.findMany({
      where: { status: "confirmed", startsAt: { gte: new Date(Date.now() - 60 * 86_400_000) }, attendance: { none: { userId, status: "no" } } },
      orderBy: { startsAt: "asc" },
    }),
    db.task.findMany({ where: { assigneeId: userId, status: { in: ["todo", "doing", "blocked"] }, dueDate: { not: null } } }),
    db.contact.findMany({ where: { ownerId: userId, stage: { not: "parked" }, nextDate: { not: null } } }),
  ]);
  const entries: Entry[] = [
    ...events.map((e) => {
      const links = eventLinks(e);
      return {
        uid: `event-${e.id}`,
        title: e.importance === "mandatory" ? `${e.title} (mandatory)` : e.title,
        start: e.startsAt,
        end: e.endsAt,
        allDay: e.allDay,
        description: [e.description, ...links.map((l) => `${l.label}: ${l.url}`), `${origin}/timeline/${e.number}`].filter(Boolean).join("\n"),
        location: e.location || links[0]?.url,
        url: `${origin}/timeline/${e.number}`,
        changed: e.updatedAt,
      };
    }),
    ...tasks.map((t) => ({
      uid: `task-${t.id}`,
      title: `Due: T-${t.number} ${t.title}`,
      start: t.dueDate!,
      allDay: true,
      url: `${origin}/tasks/${t.number}`,
      changed: t.updatedAt,
    })),
    ...contacts.map((c) => ({
      uid: `contact-${c.id}`,
      title: `Follow up: ${c.name}${c.nextStep ? `: ${c.nextStep}` : ""}`,
      start: c.nextDate!,
      allDay: true,
      url: `${origin}/contacts/${c.number}`,
      changed: c.updatedAt,
    })),
  ];
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Startup HQ//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Startup HQ", ...entries.flatMap(vevent), "END:VCALENDAR"];
  return lines.map(fold).join("\r\n") + "\r\n";
}
