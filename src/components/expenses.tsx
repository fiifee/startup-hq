"use client";

import { useState } from "react";
import { Check, FileText, FolderOpen, Pencil, Plus, Repeat, Trash2 } from "lucide-react";
import {
  createExpenseSheetAction,
  deleteExpenseAction,
  deleteSubscriptionAction,
  saveExpenseAction,
  saveSubscriptionAction,
  setCashAction,
  setRegisteredOnAction,
  setReimbursedAction,
} from "@/app/actions";
import type { Expense, ExpenseSummary, Subscription } from "@/lib/services/expenses";
import { DrivePicker } from "./drive-picker";
import { Markdown } from "./markdown";
import { btnIcon, btnPrimary, btnPrimarySm, btnSecondarySm, btnSmall, formatDate, inputCls, labelCls, money, selectCls, textareaCls } from "./ui";
import { useAction } from "./use-action";

const COMPANY = "Company";
const today = () => new Date().toISOString().slice(0, 10);
const amount = (v: string) => Number(v.replace(/[€\s]/g, "").replace(",", "."));

export function CreateExpenseSheet() {
  const { pending, run } = useAction();
  return (
    <button disabled={pending} onClick={() => run(() => createExpenseSheetAction(), "Expenses sheet created")} className={btnPrimary}>
      {pending ? "Creating…" : "Create the expenses sheet"}
    </button>
  );
}

/** Date the company was registered; payments before it are founding costs. */
export function RegisteredOn({ value }: { value: string }) {
  const { pending, run } = useAction();
  const [v, setV] = useState(value);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setRegisteredOnAction(v), "Saved");
      }}
      className="flex items-center gap-2 text-sm text-ink-2"
    >
      <label className="flex items-center gap-2">
        Company registered on
        <input type="date" value={v} onChange={(e) => setV(e.target.value)} className={`${inputCls} w-auto h-8`} />
      </label>
      <button disabled={pending || v === value} className={btnSecondarySm}>Save</button>
    </form>
  );
}

/** Cash typed in from the bank, and how long it lasts at the recent rate of spending. */
export function Runway({ cash, stale, burn, months }: { cash: { amount: number; date: string } | null; stale: boolean; burn: number; months: number | null }) {
  const { pending, run } = useAction();
  const [v, setV] = useState(cash ? String(cash.amount) : "");
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => setCashAction(v.trim() ? amount(v) : null), "Saved");
        }}
        className="flex items-center gap-2 text-ink-2"
      >
        <label className="flex items-center gap-2 whitespace-nowrap">
          Cash in the bank €
          <input value={v} onChange={(e) => setV(e.target.value)} inputMode="decimal" className={`${inputCls} w-32 h-8`} />
        </label>
        <button disabled={pending || v === (cash ? String(cash.amount) : "")} className={btnSecondarySm}>Save</button>
      </form>
      {cash ? (
        <p className="text-ink-2">
          {months === null ? (
            "No spending recorded yet, so no runway to work out."
          ) : (
            <>
              Runway <span className={`font-semibold tabular ${months < 6 ? "text-danger" : "text-ink"}`}>{months} months</span> at {money(burn)} a month
            </>
          )}
          <span className={stale ? "text-warn" : "text-ink-3"}> · balance from {formatDate(cash.date)}{stale ? ", update it" : ""}</span>
        </p>
      ) : (
        <p className="text-ink-3">Enter the balance to see how many months it lasts.</p>
      )}
    </div>
  );
}

export type ExpenseRow = Expense & { missing: string[]; founding: boolean };

type Options = { categories: string[]; payers: string[]; me: string };

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`block ${wide ? "sm:col-span-2 lg:col-span-4" : ""}`}>
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

function ReceiptField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [browsing, setBrowsing] = useState(false);
  return (
    <div className="sm:col-span-2 lg:col-span-4 space-y-2">
      <span className={labelCls}>Receipt</span>
      <div className="flex gap-2">
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Link to the receipt" aria-label="Receipt link" className={inputCls} />
        <button type="button" onClick={() => setBrowsing((b) => !b)} className={`${btnSecondarySm} h-10 shrink-0`}>
          <FolderOpen className="w-4 h-4" aria-hidden /> From Drive
        </button>
      </div>
      {browsing && <DrivePicker linked={[]} onClose={() => setBrowsing(false)} onPick={(f) => onChange(`https://drive.google.com/file/d/${f.id}/view`)} />}
    </div>
  );
}

function ExpenseForm({ initial, opts, onDone }: { initial?: Expense; opts: Options; onDone: () => void }) {
  const { pending, run } = useAction();
  const [f, setF] = useState({
    date: initial?.date ?? today(),
    what: initial?.what ?? "",
    amount: initial ? String(initial.amount) : "",
    category: initial?.category ?? "Other",
    paidBy: initial?.paidBy ?? opts.me,
    vendor: initial?.vendor ?? "",
    why: initial?.why ?? "",
    receipt: initial?.receipt ?? "",
    invoiceNo: initial?.invoiceNo ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const valid = f.what.trim() && Number.isFinite(amount(f.amount)) && f.amount.trim() && f.date;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) run(() => saveExpenseAction(initial?.id ?? null, { ...f, amount: amount(f.amount) }), initial ? "Expense saved" : "Expense added", onDone);
      }}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 p-4 bg-sunken/50 border-b border-line"
    >
      <Field label="What"><input autoFocus value={f.what} onChange={set("what")} placeholder="iamos.ee domain, 1 year" className={inputCls} /></Field>
      <Field label="Amount (EUR)"><input value={f.amount} onChange={set("amount")} inputMode="decimal" placeholder="0.00" className={`${inputCls} tabular`} /></Field>
      <Field label="Date"><input type="date" value={f.date} onChange={set("date")} className={inputCls} /></Field>
      <Field label="Paid by">
        <select value={f.paidBy} onChange={set("paidBy")} className={`${selectCls} w-full`}>
          {opts.payers.map((p) => <option key={p}>{p}</option>)}
        </select>
      </Field>
      <Field label="Category">
        <select value={f.category} onChange={set("category")} className={`${selectCls} w-full`}>
          {[...new Set([...opts.categories, f.category])].map((c) => <option key={c}>{c}</option>)}
        </select>
      </Field>
      <Field label="Vendor"><input value={f.vendor} onChange={set("vendor")} placeholder="Zone.ee" className={inputCls} /></Field>
      <Field label="Why" wide><textarea value={f.why} onChange={set("why")} rows={2} placeholder="What it's for. T-29 or D-17 become links." className={textareaCls} /></Field>
      <Field label="Invoice no."><input value={f.invoiceNo} onChange={set("invoiceNo")} placeholder="As printed on the invoice" className={inputCls} /></Field>
      <ReceiptField value={f.receipt} onChange={(receipt) => setF({ ...f, receipt })} />
      <div className="sm:col-span-2 lg:col-span-4 flex gap-2">
        <button disabled={!valid || pending} className={btnPrimarySm}>{initial ? "Save" : "Add expense"}</button>
        <button type="button" onClick={onDone} className={btnSecondarySm}>Cancel</button>
      </div>
    </form>
  );
}

/** The expense rows: add, edit, delete, and mark what a founder paid as reimbursed. */
export function ExpenseTable({ rows, opts }: { rows: ExpenseRow[]; opts: Options }) {
  const { pending, run } = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div>
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-line">
        <h2 className="text-[1.0625rem] font-semibold tracking-[-0.01em]">Payments</h2>
        {editing !== "new" && (
          <button onClick={() => setEditing("new")} className={btnSmall}><Plus className="w-4 h-4" aria-hidden /> Add expense</button>
        )}
      </div>
      {editing === "new" && <ExpenseForm opts={opts} onDone={() => setEditing(null)} />}
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-3">No expenses here yet.</p>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="text-xs text-ink-3 text-left">
            <tr className="border-b border-line">
              <th className="font-medium px-4 py-2 w-20">Date</th>
              <th className="font-medium px-2 py-2">What</th>
              <th className="font-medium px-2 py-2 hidden md:table-cell">Category</th>
              <th className="font-medium px-2 py-2">Paid by</th>
              <th className="font-medium px-2 py-2 text-right">Amount</th>
              <th className="px-4 py-2 w-24"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) =>
              editing === e.id ? (
                <tr key={e.id}><td colSpan={6} className="p-0"><ExpenseForm initial={e} opts={opts} onDone={() => setEditing(null)} /></td></tr>
              ) : (
                <tr key={e.id} className="arrive group border-b border-line last:border-0 align-top hover:bg-sunken/40">
                  <td className="px-4 py-2.5 ref">{formatDate(e.date)}</td>
                  <td className="px-2 py-2.5">
                    <span className="inline-flex items-center gap-1.5">
                      {e.subscription && <Repeat className="w-3.5 h-3.5 text-ink-3" aria-label="Subscription charge" />}
                      {e.what}
                    </span>
                    {e.vendor && <span className="block text-ink-2 text-[13px]">{e.vendor}</span>}
                    {(e.missing.length > 0 || e.founding) && (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {e.missing.length > 0 && <span className="text-xs rounded-full px-2 h-5 inline-flex items-center text-warn bg-warn-soft">{e.missing[0] === "receipt" ? "No receipt" : "No invoice no."}</span>}
                        {e.founding && <span className="text-xs rounded-full px-2 h-5 inline-flex items-center bg-accent-soft">Founding cost</span>}
                      </span>
                    )}
                    {e.why && <Markdown className="text-ink-2 text-[13px]">{e.why}</Markdown>}
                  </td>
                  <td className="px-2 py-2.5 text-ink-2 hidden md:table-cell">{e.category}</td>
                  <td className="px-2 py-2.5 whitespace-nowrap">
                    {e.paidBy}
                    {e.paidBy !== COMPANY && (
                      <button
                        disabled={pending}
                        onClick={() => run(() => setReimbursedAction(e.id, !e.reimbursed))}
                        aria-pressed={e.reimbursed}
                        title={e.reimbursed ? "Paid back. Click to undo." : "Not paid back yet. Click when it is."}
                        className={`ml-2 text-xs rounded-full px-2 h-5 inline-flex items-center gap-1 ${e.reimbursed ? "text-ok bg-ok-soft" : "text-warn bg-warn-soft"}`}
                      >
                        {e.reimbursed ? <><Check className="w-3 h-3" aria-hidden /> Paid back</> : "Owed"}
                      </button>
                    )}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular whitespace-nowrap">{money(e.amount)}</td>
                  <td className="px-4 py-1.5">
                    <div className="flex justify-end gap-0.5">
                      {e.receipt && (
                        <a href={e.receipt} target="_blank" rel="noreferrer" aria-label={`Receipt for ${e.what}`} title="Receipt" className={btnIcon}><FileText className="w-4 h-4" /></a>
                      )}
                      <button onClick={() => setEditing(e.id)} aria-label={`Edit ${e.what}`} className={`${btnIcon} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}><Pencil className="w-4 h-4" /></button>
                      <button
                        disabled={pending}
                        onClick={() => confirm(`Delete "${e.what}" (${money(e.amount)}) from the sheet?`) && run(() => deleteExpenseAction(e.id), "Expense deleted")}
                        aria-label={`Delete ${e.what}`}
                        className={`${btnIcon} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

function SubscriptionForm({ initial, opts, onDone }: { initial?: Subscription; opts: Options; onDone: () => void }) {
  const { pending, run } = useAction();
  const [f, setF] = useState({
    what: initial?.what ?? "",
    vendor: initial?.vendor ?? "",
    every: initial?.every ?? "monthly",
    firstCharge: initial?.firstCharge ?? today(),
    price: initial ? String(initial.price) : "",
    discounted: initial?.introPrice != null,
    introPrice: initial?.introPrice != null ? String(initial.introPrice) : "",
    regularFrom: initial?.regularFrom ?? "",
    paidBy: initial?.paidBy ?? opts.me,
    category: initial?.category ?? "Software & subscriptions",
    why: initial?.why ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const valid = f.what.trim() && f.price.trim() && Number.isFinite(amount(f.price)) && (!f.discounted || (f.introPrice.trim() && Number.isFinite(amount(f.introPrice))));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const { discounted, ...rest } = f;
        const input = {
          ...rest,
          every: f.every as Subscription["every"],
          price: amount(f.price),
          introPrice: discounted ? amount(f.introPrice) : null,
          regularFrom: discounted ? f.regularFrom || null : null,
        };
        run(() => saveSubscriptionAction(initial?.id ?? null, input), initial ? "Subscription saved" : "Subscription added", onDone);
      }}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 p-4 bg-sunken/50 border-b border-line"
    >
      <Field label="What"><input autoFocus value={f.what} onChange={set("what")} placeholder="iamos.ee domain" className={inputCls} /></Field>
      <Field label="Vendor"><input value={f.vendor} onChange={set("vendor")} placeholder="Zone.ee" className={inputCls} /></Field>
      <Field label="Every">
        <select value={f.every} onChange={set("every")} className={`${selectCls} w-full`}>
          <option value="monthly">Month</option>
          <option value="quarterly">Quarter</option>
          <option value="yearly">Year</option>
        </select>
      </Field>
      <Field label="First charge"><input type="date" value={f.firstCharge} onChange={set("firstCharge")} className={inputCls} /></Field>
      <Field label="Regular price (EUR)"><input value={f.price} onChange={set("price")} inputMode="decimal" placeholder="14.99" className={`${inputCls} tabular`} /></Field>
      <Field label="Paid by">
        <select value={f.paidBy} onChange={set("paidBy")} className={`${selectCls} w-full`}>
          {opts.payers.map((p) => <option key={p}>{p}</option>)}
        </select>
      </Field>
      <Field label="Category">
        <select value={f.category} onChange={set("category")} className={`${selectCls} w-full`}>
          {[...new Set([...opts.categories, f.category])].map((c) => <option key={c}>{c}</option>)}
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm self-end h-10">
        <input type="checkbox" checked={f.discounted} onChange={(e) => setF({ ...f, discounted: e.target.checked })} className="w-4 h-4" />
        Discounted at first
      </label>
      {f.discounted && (
        <>
          <Field label="Intro price (EUR)"><input value={f.introPrice} onChange={set("introPrice")} inputMode="decimal" placeholder="1.99" className={`${inputCls} tabular`} /></Field>
          <Field label="Regular price from">
            <input type="date" value={f.regularFrom} onChange={set("regularFrom")} className={inputCls} />
          </Field>
          <p className="sm:col-span-2 text-[13px] text-ink-2 self-end pb-2">Leave the date empty if only the first charge is discounted.</p>
        </>
      )}
      <Field label="Why" wide><textarea value={f.why} onChange={set("why")} rows={2} placeholder="What it's for" className={textareaCls} /></Field>
      <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-3">
        <button disabled={!valid || pending} className={btnPrimarySm}>{initial ? "Save" : "Add subscription"}</button>
        <button type="button" onClick={onDone} className={btnSecondarySm}>Cancel</button>
        {!initial && <span className="text-[13px] text-ink-2">Each charge is added to the payments on its date. Charges since the first one are added now.</span>}
      </div>
    </form>
  );
}

type SubRow = ExpenseSummary["subscriptions"][number];
const EVERY_LABEL = { monthly: "month", quarterly: "quarter", yearly: "year" } as const;

/** Active subscriptions with what they cost now, their next charge and any coming price change. */
export function SubscriptionTable({ subs, total, opts }: { subs: SubRow[]; total: number; opts: Options }) {
  const { pending, run } = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div>
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-line">
        <h2 className="text-[1.0625rem] font-semibold tracking-[-0.01em]">
          Subscriptions <span className="font-normal text-ink-2 text-sm tabular">· {money(total)} a month</span>
        </h2>
        {editing !== "new" && (
          <button onClick={() => setEditing("new")} className={btnSmall}><Plus className="w-4 h-4" aria-hidden /> Add subscription</button>
        )}
      </div>
      {editing === "new" && <SubscriptionForm opts={opts} onDone={() => setEditing(null)} />}
      {subs.length === 0 ? (
        <p className="px-4 py-6 text-sm text-ink-3">No subscriptions yet. Add domains, software and anything else that charges again.</p>
      ) : (
        <ul className="divide-y divide-line">
          {subs.map((s) =>
            editing === s.id ? (
              <li key={s.id}><SubscriptionForm initial={s} opts={opts} onDone={() => setEditing(null)} /></li>
            ) : (
              <li key={s.id} className="arrive group flex flex-wrap items-baseline gap-x-6 gap-y-1 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="font-medium">{s.what}</span>
                  <span className="block text-[13px] text-ink-2">{[s.vendor, s.paidBy === COMPANY ? "company card" : `paid by ${s.paidBy}`].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="tabular w-40">
                  {money(s.now)} a {EVERY_LABEL[s.every]}
                  {s.every !== "monthly" && <span className="block text-[13px] text-ink-2">{money(s.perMonth)} a month</span>}
                </span>
                <span className="w-56">
                  {s.next ? (
                    <>
                      Next <span className="tabular">{formatDate(s.next.date)}</span>: <span className="tabular">{money(s.next.amount)}</span>
                      {s.next.from !== null && s.next.from !== s.next.amount && (
                        <span className={`block text-[13px] ${s.next.amount > s.next.from ? "text-warn" : "text-ok"}`}>
                          {s.next.amount > s.next.from ? "Price rises" : "Price drops"} from {money(s.next.from)}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-ink-3">No more charges</span>
                  )}
                </span>
                <span className="flex gap-0.5 ml-auto">
                  <button onClick={() => setEditing(s.id)} aria-label={`Edit ${s.what}`} className={`${btnIcon} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}><Pencil className="w-4 h-4" /></button>
                  <button
                    disabled={pending}
                    onClick={() => confirm(`End "${s.what}" today? No more charges are added; past ones stay.`) && run(() => saveSubscriptionAction(s.id, { ends: today() }), "Subscription ended")}
                    className={`${btnSmall} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
                  >
                    End
                  </button>
                  <button
                    disabled={pending}
                    onClick={() => confirm(`Delete "${s.what}" from the sheet? Charges already added stay.`) && run(() => deleteSubscriptionAction(s.id), "Subscription deleted")}
                    aria-label={`Delete ${s.what}`}
                    className={`${btnIcon} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </span>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}
