import Link from "next/link";
import { Avatar, type Founder } from "./people";
import { CONTACT_KIND, CONTACT_STAGE, dueLabel } from "./ui";

type Row = { id: string; number: number; name: string; organisation: string; kind: string; stage: string; ownerId: string | null; nextStep: string; nextDate: Date | null };

export function ContactList({ contacts, founders, empty }: { contacts: Row[]; founders: Founder[]; empty: string }) {
  if (!contacts.length) return <p className="px-4 py-6 text-sm text-ink-3">{empty}</p>;
  return (
    <ul className="divide-y divide-line">
      {contacts.map((c) => {
        const due = c.stage === "parked" ? null : dueLabel(c.nextDate);
        return (
          <li key={c.id}>
            <Link href={`/contacts/${c.number}`} className={`flex items-center gap-3 px-4 py-2.5 hover:bg-sunken ${c.stage === "parked" ? "opacity-60" : ""}`}>
              <span className="flex-1 min-w-0">
                <span className="block sm:truncate text-sm font-medium">{c.name}{c.organisation && <span className="font-normal text-ink-2"> · {c.organisation}</span>}</span>
                <span className="block sm:truncate text-xs text-ink-2">
                  {CONTACT_KIND[c.kind]} · {CONTACT_STAGE[c.stage]}
                  {c.nextStep && <> · Next: {c.nextStep}</>}
                  {due && <span className={due.tone === "late" ? "text-danger font-medium" : due.tone === "soon" ? "text-warn" : ""}> · {due.text}</span>}
                </span>
              </span>
              <Avatar user={founders.find((f) => f.id === c.ownerId)} size={20} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
