import Link from "next/link";
import { ContactList } from "@/components/contact-list";
import { NewContact } from "@/components/contacts";
import { cardCls, CONTACT_KIND, h1Cls } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listContacts } from "@/lib/services/contacts";
import { listFounders } from "@/lib/services/people";

export const metadata = { title: "Contacts" };

export default async function ContactsPage(props: PageProps<"/contacts">) {
  await requireUser();
  const sp = await props.searchParams;
  const kind = typeof sp.kind === "string" && sp.kind in CONTACT_KIND ? sp.kind : "";
  const [contacts, founders] = await Promise.all([listContacts({ kind: kind || undefined }), listFounders()]);
  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div>
        <h1 className={h1Cls}>Contacts</h1>
        <p className="text-ink-2 mt-1">Clinics, investors, mentors and partners, with what we owe each of them next.</p>
      </div>
      <div className="flex gap-1 p-1 rounded-lg bg-sunken w-fit max-w-full overflow-x-auto">
        {[["", "All"], ...Object.entries(CONTACT_KIND)].map(([k, label]) => (
          <Link key={k} href={k ? `/contacts?kind=${k}` : "/contacts"} className={`h-8 px-3 rounded-md text-sm inline-flex items-center whitespace-nowrap ${kind === k ? "bg-surface shadow-sm font-medium" : "text-ink-2 hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </div>
      <div className={`${cardCls} divide-y divide-line`}>
        <NewContact />
        <ContactList contacts={contacts} founders={founders} empty="No contacts yet. Add one above, or tell your AI who you spoke to." />
      </div>
    </div>
  );
}
