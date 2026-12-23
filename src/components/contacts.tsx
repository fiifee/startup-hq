"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createContactAction, deleteContactAction, logContactAction, updateContactAction } from "@/app/actions";
import { shortName } from "@/lib/names";
import { DateInput } from "./date-input";
import type { Founder } from "./people";
import { btnDanger, btnPrimary, CONTACT_KIND, CONTACT_STAGE, inputCls, labelCls, selectCls, textareaCls } from "./ui";
import { useAction } from "./use-action";
import { useRecordForm } from "./use-record-form";

const options = (map: Record<string, string>) => Object.entries(map).map(([k, v]) => <option key={k} value={k}>{v}</option>);

export function NewContact() {
  const { pending, run } = useAction();
  const router = useRouter();
  const empty = { name: "", organisation: "", kind: "customer", nextStep: "", next: "" };
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => createContactAction(f), undefined, (r) => {
          const d = (r as { data?: { number: number; duplicate: boolean } }).data!;
          if (d.duplicate) toast.error(`Already there as C-${d.number}. Nothing was changed.`, { action: { label: "Open", onClick: () => router.push(`/contacts/${d.number}`) } });
          else setF(empty);
        });
      }}
      className="p-3 space-y-2"
    >
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_130px]">
        <input value={f.name} onChange={set("name")} placeholder="Name" aria-label="Name" className={inputCls} />
        <input value={f.organisation} onChange={set("organisation")} placeholder="Organisation" aria-label="Organisation" className={inputCls} />
        <select value={f.kind} onChange={set("kind")} aria-label="Kind" className={selectCls}>{options(CONTACT_KIND)}</select>
      </div>
      {f.name && (
        <div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
          <input value={f.nextStep} onChange={set("nextStep")} placeholder="Next step, e.g. send the pilot agreement" aria-label="Next step" className={inputCls} />
          <DateInput value={f.next} onChange={set("next")} aria-label="By when" className={`${selectCls} w-full`} />
          <button disabled={pending || !f.name.trim()} className={btnPrimary}>Add contact</button>
        </div>
      )}
    </form>
  );
}

type Contact = {
  number: number; name: string; organisation: string; kind: string; stage: string; reach: string; about: string;
  ownerId: string | null; nextStep: string; nextDate: Date | null;
};

const ymd = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

/** Only mail, phone and web links: whatever else was typed stays plain text. */
function reachHref(reach: string) {
  if (/^[^\s@/:?]+@[^\s@/:?]+\.[^\s@/:?]+$/.test(reach)) return `mailto:${reach}`;
  if (/^https?:\/\/\S+$/i.test(reach)) return reach;
  return /^\+?[\d ()-]{5,}$/.test(reach) ? `tel:${reach.replace(/[^\d+]/g, "")}` : null;
}

export function ContactEditor({ contact: c, founders }: { contact: Contact; founders: Founder[] }) {
  const { pending, run } = useAction();
  const router = useRouter();
  const { f, setF, changes, dirty } = useRecordForm({
    name: c.name, organisation: c.organisation, kind: c.kind, stage: c.stage, reach: c.reach, about: c.about,
    owner: c.ownerId ?? "", nextStep: c.nextStep, next: ymd(c.nextDate),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const field = (k: "name" | "organisation" | "reach" | "nextStep", label: string, placeholder = "") => (
    <label className="block">
      <span className={labelCls}>{label}</span>
      <input value={f[k]} onChange={set(k)} placeholder={placeholder} className={inputCls} />
    </label>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateContactAction(String(c.number), changes), "Saved");
      }}
      className="space-y-4"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {field("name", "Name")}
        {field("organisation", "Organisation")}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <label className="block"><span className={labelCls}>Kind</span><select value={f.kind} onChange={set("kind")} className={`${selectCls} w-full`}>{options(CONTACT_KIND)}</select></label>
        <label className="block"><span className={labelCls}>Stage</span><select value={f.stage} onChange={set("stage")} className={`${selectCls} w-full`}>{options(CONTACT_STAGE)}</select></label>
        <label className="block">
          <span className={labelCls}>Owner</span>
          <select value={f.owner} onChange={set("owner")} className={`${selectCls} w-full`}>
            <option value="">No owner</option>
            {founders.map((u) => <option key={u.id} value={u.id}>{shortName(u, founders)}</option>)}
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
        {field("nextStep", "Next step", "What we owe them next")}
        <div>
          <label htmlFor="c-next" className={labelCls}>By when</label>
          <DateInput id="c-next" value={f.next} onChange={set("next")} className={`${selectCls} w-full`} />
        </div>
      </div>
      <div>
        {field("reach", "Email, phone or link")}
        {reachHref(c.reach) && (
          <a href={reachHref(c.reach)!} target="_blank" rel="noreferrer" className="inline-block mt-1 text-sm underline underline-offset-2 text-ink-2 hover:text-ink">
            {c.reach.includes("@") ? "Write an email" : /^https?:/i.test(c.reach) ? "Open the link" : "Call"}
          </a>
        )}
      </div>
      <label className="block">
        <span className={labelCls}>About</span>
        <textarea value={f.about} onChange={set("about")} rows={3} placeholder="Who they are and why they matter" className={textareaCls} />
      </label>
      <div className="flex items-center gap-2">
        <button disabled={!dirty || pending} className={btnPrimary}>Save</button>
        <button
          type="button"
          disabled={pending}
          className={`${btnDanger} ml-auto`}
          onClick={() => confirm(`Delete ${c.name} and the history with them?`) && run(() => deleteContactAction(String(c.number)), "Deleted", () => router.push("/contacts"))}
        >
          <Trash2 className="w-4 h-4" /> Delete
        </button>
      </div>
    </form>
  );
}

/** "Called them; they want a quote by Friday" with the follow-up set in the same step. */
export function LogContact({ number }: { number: number }) {
  const { pending, run } = useAction();
  const empty = { body: "", nextStep: "", next: "" };
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => logContactAction(String(number), f), "Noted", () => setF(empty));
      }}
      className="space-y-2"
    >
      <textarea value={f.body} onChange={set("body")} rows={2} placeholder="What happened? e.g. Called, they want a quote." aria-label="What happened" className={textareaCls} />
      {f.body && (
        <div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
          <input value={f.nextStep} onChange={set("nextStep")} placeholder="Next step (optional)" aria-label="Next step" className={inputCls} />
          <DateInput value={f.next} onChange={set("next")} aria-label="By when" className={`${selectCls} w-full`} />
          <button disabled={pending || !f.body.trim()} className={btnPrimary}>Add note</button>
        </div>
      )}
    </form>
  );
}
