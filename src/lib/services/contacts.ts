/** People outside the team, with what we owe each of them next. */
import { Prisma } from "@/generated/prisma/client";
import { by, isAI, type Actor } from "../actor";
import { db } from "../db";
import { todayStart } from "../time";
import { logActivity } from "./activity";
import { resolveUser } from "./people";

export const CONTACT_KINDS = ["customer", "investor", "mentor", "partner", "other"] as const;
export const CONTACT_STAGES = ["lead", "talking", "active", "parked"] as const;

/** Accepts 3, "3", "C-3", "#3" or a contact id. */
export async function findContact(ref: string | number) {
  const s = String(ref).trim();
  const num = s.match(/^(?:c-?|#)?(\d+)$/i);
  const c = await db.contact.findUnique({ where: num ? { number: Number(num[1]) } : { id: s } });
  if (!c) throw new Error(`Contact ${s} not found`);
  return c;
}

export async function getContactDetail(ref: string | number) {
  const c = await findContact(ref);
  const log = await db.contactNote.findMany({ where: { contactId: c.id }, orderBy: { createdAt: "desc" } });
  return { ...c, log };
}

/** Soonest next step first; parked ones only when asked for. */
export async function listContacts(f: { kind?: string; stage?: string; search?: string; ownerId?: string; limit?: number } = {}) {
  const contains = f.search ? { contains: f.search, mode: "insensitive" as const } : undefined;
  return db.contact.findMany({
    where: {
      ...(f.kind ? { kind: f.kind } : {}),
      ...(f.stage ? { stage: f.stage } : {}),
      ...(f.ownerId ? { ownerId: f.ownerId } : {}),
      ...(contains ? { OR: [{ name: contains }, { organisation: contains }, { about: contains }, { nextStep: contains }] } : {}),
    },
    orderBy: [{ nextDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
    take: Math.min(f.limit ?? 200, 500),
  });
}

/** Follow-ups due today or earlier. */
export function dueContacts(ownerId: string, tz?: string, now = new Date()) {
  return db.contact.findMany({ where: { ownerId, stage: { not: "parked" }, nextDate: { lte: todayStart(tz, now) } }, orderBy: { nextDate: "asc" } });
}

export type ContactInput = {
  name?: string; organisation?: string; kind?: string; stage?: string; reach?: string; about?: string;
  owner?: string | null; nextStep?: string; nextDate?: Date | null;
};

function check(i: ContactInput) {
  if (i.kind !== undefined && !(CONTACT_KINDS as readonly string[]).includes(i.kind)) throw new Error(`kind must be one of: ${CONTACT_KINDS.join(", ")}`);
  if (i.stage !== undefined && !(CONTACT_STAGES as readonly string[]).includes(i.stage)) throw new Error(`stage must be one of: ${CONTACT_STAGES.join(", ")}`);
}

const clean = (i: ContactInput) => ({
  ...(i.name !== undefined ? { name: i.name.trim().slice(0, 200) } : {}),
  ...(i.organisation !== undefined ? { organisation: i.organisation.trim().slice(0, 200) } : {}),
  ...(i.kind !== undefined ? { kind: i.kind } : {}),
  ...(i.stage !== undefined ? { stage: i.stage } : {}),
  ...(i.reach !== undefined ? { reach: i.reach.trim().slice(0, 300) } : {}),
  ...(i.about !== undefined ? { about: i.about.trim().slice(0, 5000) } : {}),
  ...(i.nextStep !== undefined ? { nextStep: i.nextStep.trim().slice(0, 300) } : {}),
  ...(i.nextDate !== undefined ? { nextDate: i.nextDate } : {}),
});

/** Returns the existing contact of the same name and organisation instead of making a second one. */
export async function createContact(actor: Actor, input: ContactInput) {
  check(input);
  const data = clean(input);
  if (!data.name) throw new Error("Name is required");
  const same = await db.contact.findFirst({
    where: { name: { equals: data.name, mode: "insensitive" }, organisation: { equals: data.organisation ?? "", mode: "insensitive" } },
  });
  if (same) return { contact: same, duplicate: true };
  const ownerId = input.owner === undefined ? actor.userId : await resolveUser(input.owner, actor);
  return db.$transaction(async (tx) => {
    const contact = await tx.contact.create({ data: { ...data, name: data.name!, ownerId, ...by(actor, "created"), ...by(actor, "text") } });
    await logActivity(tx, actor, "contact", contact.id, "created", `Added contact C-${contact.number} "${contact.name}"`);
    return { contact, duplicate: false };
  });
}

export async function updateContact(actor: Actor, ref: string | number, patch: ContactInput) {
  check(patch);
  const current = await findContact(ref);
  const next = { ...clean(patch), ...(patch.owner !== undefined ? { ownerId: await resolveUser(patch.owner, actor) } : {}) } as Prisma.ContactUncheckedUpdateInput & Record<string, unknown>;
  if (next.name === "") delete next.name;
  const changed = Object.fromEntries(
    Object.entries(next).filter(([k, v]) => String((current as Record<string, unknown>)[k] ?? "") !== String(v ?? "")),
  );
  if (!Object.keys(changed).length) return current;
  const wording = ["name", "organisation", "about", "reach"].filter((k) => k in changed);
  // Filling a blank is fine; replacing what a person wrote is not.
  if (isAI(actor) && !current.textAgent && wording.some((k) => (current as Record<string, unknown>)[k])) {
    throw new Error(`A person wrote the ${wording.join(" and ")} of C-${current.number}. Add what you learned with log_contact instead.`);
  }
  return db.$transaction(async (tx) => {
    const c = await tx.contact.update({ where: { id: current.id }, data: { ...changed, ...(wording.length && (!isAI(actor) || current.textAgent) ? by(actor, "text") : {}) } });
    await logActivity(tx, actor, "contact", c.id, "updated", `Updated contact C-${c.number} "${c.name}"`, current);
    return c;
  });
}

/** Note what happened, and optionally set what comes next. */
export async function logContact(actor: Actor, ref: string | number, body: string, next: Pick<ContactInput, "nextStep" | "nextDate" | "stage"> = {}) {
  const text = body.trim();
  if (!text) throw new Error("Write what happened");
  const c = await findContact(ref);
  await db.$transaction(async (tx) => {
    await tx.contactNote.create({ data: { contactId: c.id, body: text.slice(0, 5000), ...by(actor) } });
    await logActivity(tx, actor, "contact", c.id, "commented", `C-${c.number} ${c.name}: ${text.slice(0, 120)}`);
  });
  return updateContact(actor, c.number, next);
}

export async function deleteContact(actor: Actor, ref: string | number) {
  if (isAI(actor)) throw new Error("AI cannot delete contacts. Set the stage to 'parked' instead.");
  const c = await findContact(ref);
  await db.$transaction(async (tx) => {
    await tx.contact.delete({ where: { id: c.id } });
    // They asked to be gone, or we are done with them: the history keeps no name, address or notes.
    await tx.activity.updateMany({ where: { entityType: "contact", entityId: c.id }, data: { summary: `Contact C-${c.number}`, before: Prisma.DbNull } });
    await logActivity(tx, actor, "contact", c.id, "deleted", `Deleted contact C-${c.number}`);
  });
}
