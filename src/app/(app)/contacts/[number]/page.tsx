import Link from "next/link";
import { notFound } from "next/navigation";
import { ActivityFeed } from "@/components/activity";
import { ContactEditor, LogContact } from "@/components/contacts";
import { Markdown } from "@/components/markdown";
import { Byline } from "@/components/people";
import { cardCls, h2Cls, relative } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { recentActivity } from "@/lib/services/activity";
import { getContactDetail } from "@/lib/services/contacts";
import { listFounders } from "@/lib/services/people";
import { feedItems } from "@/lib/view";

export async function generateMetadata(props: PageProps<"/contacts/[number]">) {
  await requireUser();
  const c = await getContactDetail((await props.params).number).catch(() => null);
  return { title: c ? c.name : "Contact" };
}

export default async function ContactPage(props: PageProps<"/contacts/[number]">) {
  await requireUser();
  const c = await getContactDetail((await props.params).number).catch(() => null);
  if (!c) notFound();
  const [founders, activity] = await Promise.all([listFounders(), recentActivity({ entityType: "contact", entityId: c.id, limit: 30 })]);
  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center gap-2 text-sm text-ink-2 flex-wrap">
        <Link href="/contacts" className="hover:text-ink">Contacts</Link>
        <span>/</span>
        <span className="ref">C-{c.number}</span>
        <span className="ml-auto inline-flex items-center gap-1.5">Added by <Byline founders={founders} byId={c.createdById} agent={c.createdAgent} size="xs" /></span>
      </div>
      <div className={`${cardCls} p-4 md:p-5`}><ContactEditor contact={c} founders={founders} /></div>
      <section className={`${cardCls} p-4 space-y-3`}>
        <h2 className={h2Cls}>History</h2>
        <LogContact number={c.number} />
        <ul className="divide-y divide-line">
          {c.log.map((n) => (
            <li key={n.id} className="py-2.5 space-y-1">
              <div className="flex items-center gap-2 text-xs text-ink-3">
                <Byline founders={founders} byId={n.byId} agent={n.agent} size="xs" /> {relative(n.createdAt)}
              </div>
              <Markdown className="text-sm">{n.body}</Markdown>
            </li>
          ))}
        </ul>
      </section>
      <details className={cardCls}>
        <summary className="px-4 py-2.5 text-sm cursor-pointer">Changes, with undo</summary>
        <div className="border-t border-line"><ActivityFeed items={feedItems(activity)} founders={founders} /></div>
      </details>
    </div>
  );
}
