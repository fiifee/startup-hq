import Link from "next/link";
import { Markdown } from "./markdown";
import { Byline, type Founder } from "./people";
import { cardCls, h2Cls } from "./ui";

type Change = { id: string; summary: string; byId: string | null; agent: string | null };

const SHOWN = 4;

/** Changes by others since the last visit, grouped by who made them. */
export function SinceLastVisit({ when, changes, founders }: { when: string; changes: Change[]; founders: Founder[] }) {
  const groups = new Map<string, Change[]>();
  for (const c of changes) {
    const key = `${c.byId}:${c.agent}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className={h2Cls}>Since {when}</h2>
        <Link href="/activity" className="text-sm text-ink-2 hover:text-ink">Full history →</Link>
      </div>
      <ul className={`${cardCls} divide-y divide-line`}>
        {[...groups.values()].map((g) => (
          <li key={g[0].id} className="px-4 py-3 space-y-1">
            <Byline founders={founders} byId={g[0].byId} agent={g[0].agent} size="xs" />
            {/* Markdown turns refs such as T-12 into links. */}
            <Markdown className="text-sm">{g.slice(0, SHOWN).map((c) => `- ${c.summary.replace(/\n+/g, " ")}`).join("\n")}</Markdown>
            {g.length > SHOWN && <p className="text-xs text-ink-3">and {g.length - SHOWN} more</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
