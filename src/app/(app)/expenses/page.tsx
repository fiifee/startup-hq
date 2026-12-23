import { isRecent } from "@/lib/view";
import Link from "next/link";
import { Download, ExternalLink, X } from "lucide-react";
import { CreateExpenseSheet, ExpenseTable, RegisteredOn, SubscriptionTable, Runway } from "@/components/expenses";
import { AutoRefresh } from "@/components/shell";
import { cardCls, h1Cls, h2Cls, money } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { CATEGORIES, COMPANY, isFounding, paperwork, readExpenses, registeredOn, summarize, type ExpenseSheet, cashInBank, runway } from "@/lib/services/expenses";
import { listFounders } from "@/lib/services/people";

export const metadata = { title: "Expenses" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;

/** Months to show: the chosen year up to now, or every month from the first expense. */
function monthRange(first: string | undefined, year: string, today: string) {
  const start = year === "all" ? (first ?? today).slice(0, 7) : `${year}-01`;
  const end = year === "all" || year === today.slice(0, 4) ? today.slice(0, 7) : `${year}-12`;
  const out: string[] = [];
  for (let [y, m] = start.split("-").map(Number); `${y}-${String(m).padStart(2, "0")}` <= end; m === 12 ? (y++, (m = 1)) : m++) out.push(`${y}-${String(m).padStart(2, "0")}`);
  return out;
}

function Figure({ label, value, note }: { label: string; value: string; note?: React.ReactNode }) {
  return (
    <div>
      <p className="text-sm text-ink-2">{label}</p>
      <p className="text-[1.625rem] font-semibold tracking-[-0.02em] tabular leading-tight">{value}</p>
      {note && <p className="text-[13px] text-ink-2 mt-0.5">{note}</p>}
    </div>
  );
}

/** One series of bars per month. Values show on hover; the table below is the full record. */
function MonthBars({ months }: { months: { name: string; total: number }[] }) {
  const max = Math.max(...months.map((m) => m.total), 1);
  return (
    <div className="flex items-end gap-[2px] h-40 pt-6" role="list" aria-label="Spending per month">
      {months.map((m) => (
        <div key={m.name} role="listitem" aria-label={`${monthLabel(m.name)}: ${money(m.total)}`} className="group relative flex-1 h-full flex flex-col justify-end items-center min-w-0">
          <span className="absolute -top-0.5 text-xs tabular text-ink whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity">{money(m.total)}</span>
          <div className="w-full max-w-10 rounded-t-[4px] bg-accent/75 group-hover:bg-accent transition-colors" style={{ height: m.total ? `max(2px, ${(m.total / max) * 100}%)` : 0 }} />
          <span className="mt-1.5 text-[11px] text-ink-3">{MONTHS[Number(m.name.slice(5)) - 1]}</span>
        </div>
      ))}
    </div>
  );
}

/** Name, a bar for its share of the largest, and the total. Names can filter the list below. */
function Breakdown({ title, rows, href, extra }: { title: string; rows: { name: string; total: number }[]; href?: (name: string) => string; extra?: (name: string) => React.ReactNode }) {
  const max = Math.max(...rows.map((r) => r.total), 1);
  return (
    <section className={`${cardCls} p-4`}>
      <h2 className={`${h2Cls} mb-2`}>{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-3">Nothing yet.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {rows.map((r) => (
            <li key={r.name} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-3">
              {href ? <Link href={href(r.name)} className="truncate hover:underline">{r.name}</Link> : <span className="truncate">{r.name}</span>}
              <span className="block h-2 rounded-r-[4px] bg-accent/60" style={{ width: `${(r.total / max) * 100}%` }} aria-hidden />
              <span className="tabular text-right">{money(r.total)}{extra?.(r.name)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Expenses, read live from their Google Sheet; changes here are written back to it. */
export default async function ExpensesPage(props: PageProps<"/expenses">) {
  const user = await requireUser();
  const sp = await props.searchParams;
  const param = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const today = new Date().toISOString().slice(0, 10);
  const year = param("year") || today.slice(0, 4);
  const category = param("category");
  const who = param("who");
  const missing = param("missing") === "1";

  let sheet: ExpenseSheet | null = null;
  let error = "";
  try {
    sheet = await readExpenses();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  if (!sheet) {
    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <h1 className={h1Cls}>Expenses</h1>
        {error ? (
          <p className="text-sm text-danger">{error}</p>
        ) : (
          <div className={`${cardCls} p-5 space-y-3`}>
            <p>
              Expenses live in a Google Sheet in the shared Drive folder, so anyone can also open and edit them there. This page reads it live and
              writes your changes back.
            </p>
            <p className="text-sm text-ink-2">The sheet gets two tabs: Expenses (one row per payment) and Subscriptions (repeating costs, which add each charge to Expenses on its date).</p>
            <CreateExpenseSheet />
          </div>
        )}
      </div>
    );
  }

  const founders = await listFounders();
  const first = (u: { name: string | null; email: string }) => (u.name ?? u.email).split(" ")[0];
  const me = founders.find((f) => f.id === user.id);
  const opts = { categories: CATEGORIES, payers: [COMPANY, ...founders.map(first)], me: me ? first(me) : COMPANY };

  const registered = await registeredOn();
  const all = summarize(sheet.expenses, sheet.subscriptions, today, registered);
  const owed = all.byPayer.filter((p) => p.owed > 0);
  const cash = await cashInBank();
  const left = runway(sheet.expenses, all.monthlySubscriptions, cash?.amount ?? 0, today);
  const inYear = sheet.expenses.filter((e) => year === "all" || e.date.startsWith(year));
  const inYearMissing = inYear.filter((e) => paperwork(e).length).length;
  const rows = inYear
    .filter((e) => (!category || e.category === category) && (!who || e.paidBy === who) && (!missing || paperwork(e).length))
    .sort((a, b) => b.date.localeCompare(a.date));
  const s = summarize(rows, sheet.subscriptions, today, registered);
  const tableRows = rows.map((e) => ({ ...e, missing: paperwork(e), founding: isFounding(e, registered) }));
  const exportHref = year === "all" ? "/api/expenses/export?from=&to=" : `/api/expenses/export?from=${year}-01-01&to=${year}-12-31`;
  const byMonth = new Map(s.byMonth.map((m) => [m.name, m.total]));
  const oldest = sheet.expenses.map((e) => e.date).filter(Boolean).sort()[0];
  const years = [...new Set([today.slice(0, 4), ...sheet.expenses.map((e) => e.date.slice(0, 4)).filter(Boolean)])].sort().reverse();

  const link = (patch: Record<string, string>) => {
    const q = new URLSearchParams({ ...(year !== today.slice(0, 4) ? { year } : {}), ...(category ? { category } : {}), ...(who ? { who } : {}), ...(missing ? { missing: "1" } : {}), ...patch });
    for (const [k, v] of [...q]) if (!v) q.delete(k);
    return `/expenses${q.size ? `?${q}` : ""}`;
  };
  const period = year === "all" ? "All time" : year;

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Picks up edits made in the sheet while this page is open. */}
      <AutoRefresh seconds={20} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className={h1Cls}>Expenses</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-ink-2">
          <a href={exportHref} className="hover:text-ink inline-flex items-center gap-1.5">
            Export for e-arveldaja (CSV) <Download className="w-3.5 h-3.5" aria-hidden />
          </a>
          <a href={sheet.url} target="_blank" rel="noreferrer" className="hover:text-ink inline-flex items-center gap-1.5">
            Open in Google Sheets <ExternalLink className="w-3.5 h-3.5" aria-hidden />
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4">
        <Figure label="This month" value={money(all.thisMonth)} />
        <Figure label={`This year (${today.slice(0, 4)})`} value={money(all.thisYear)} />
        <Figure label="Subscriptions a month" value={money(all.monthlySubscriptions)} note={`${all.subscriptions.length} active`} />
        <Figure
          label="Owed to founders"
          value={money(owed.reduce((n, p) => n + p.owed, 0))}
          note={owed.length ? owed.map((p) => `${p.name} ${money(p.owed)}`).join(" · ") : "Nobody is out of pocket"}
        />
      </div>

      <Runway cash={cash} stale={!!cash && !isRecent(new Date(cash.date), 35 * 24 * 60)} burn={left.burn} months={left.months} />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <nav aria-label="Period" className="flex gap-1 p-1 rounded-lg bg-sunken">
          {[...years, "all"].map((y) => (
            <Link key={y} href={link({ year: y === today.slice(0, 4) ? "" : y })} aria-current={y === year ? "page" : undefined} className={`h-8 px-3 rounded-md inline-flex items-center ${y === year ? "bg-surface shadow-sm font-medium" : "text-ink-2 hover:text-ink"}`}>
              {y === "all" ? "All time" : y}
            </Link>
          ))}
        </nav>
        {[["category", category], ["who", who], ["missing", missing ? "1" : ""]].filter(([, v]) => v).map(([k, v]) => (
          <Link key={k} href={link({ [k]: "" })} className="h-8 px-3 rounded-full bg-accent-soft inline-flex items-center gap-1.5">
            {k === "who" ? `Paid by ${v}` : k === "missing" ? "Missing paperwork" : v} <X className="w-3.5 h-3.5" aria-label="Clear filter" />
          </Link>
        ))}
        {inYearMissing > 0 && !missing && (
          <Link href={link({ missing: "1" })} className="h-8 px-3 rounded-full bg-warn-soft text-warn inline-flex items-center">
            {inYearMissing} payment{inYearMissing === 1 ? "" : "s"} missing paperwork
          </Link>
        )}
        <span className="ml-auto text-ink-2 tabular">{period}{category || who || missing ? " · filtered" : ""}: <span className="text-ink font-medium">{money(s.total)}</span> in {rows.length} payment{rows.length === 1 ? "" : "s"}</span>
      </div>

      <section className={`${cardCls} p-4`}>
        <h2 className={h2Cls}>By month</h2>
        <MonthBars months={monthRange(oldest, year, today).map((m) => ({ name: m, total: byMonth.get(m) ?? 0 }))} />
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        <Breakdown title="By category" rows={s.byCategory} href={(c) => link({ category: c })} />
        <Breakdown title="By vendor" rows={s.byVendor.slice(0, 8)} />
        <Breakdown
          title="Who paid"
          rows={s.byPayer}
          href={(p) => link({ who: p })}
          extra={(p) => {
            const o = s.byPayer.find((x) => x.name === p)?.owed ?? 0;
            return o > 0 ? (
              <span className="block text-[12px] text-warn">
                {money(o)} owed · <Link href={`/expenses/claim?who=${encodeURIComponent(p)}`} className="underline">Expense claim</Link>
              </span>
            ) : null;
          }}
        />
      </div>

      <section className={cardCls}>
        <SubscriptionTable subs={all.subscriptions} total={all.monthlySubscriptions} opts={opts} />
      </section>

      <section className={cardCls}>
        <ExpenseTable rows={tableRows} opts={opts} />
        <div className="px-4 py-3 border-t border-line flex flex-wrap items-center gap-x-6 gap-y-1">
          <RegisteredOn value={registered ?? ""} />
          {all.foundingTotal > 0 && <span className="text-sm text-ink-2 tabular">Founding costs (before registration): <span className="text-ink font-medium">{money(all.foundingTotal)}</span></span>}
        </div>
      </section>
    </div>
  );
}
