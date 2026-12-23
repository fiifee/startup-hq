import Link from "next/link";
import { cardCls, h1Cls, formatDate, money } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { isFounding, readExpenses, registeredOn } from "@/lib/services/expenses";
import { PrintButton } from "./print-button";

export const metadata = { title: "Expense claim" };

/** Kuluaruanne: what one founder paid out of pocket and is still owed, ready to print and sign. */
export default async function ClaimPage(props: PageProps<"/expenses/claim">) {
  await requireUser();
  const sp = await props.searchParams;
  const who = typeof sp.who === "string" ? sp.who : "";
  let sheet: Awaited<ReturnType<typeof readExpenses>>;
  try {
    sheet = await readExpenses();
  } catch (e) {
    // A claim with no rows would read as "all paid back", so say what failed instead.
    return <p className="max-w-4xl mx-auto text-sm text-danger">{e instanceof Error ? e.message : String(e)}</p>;
  }
  const registered = await registeredOn();
  const rows = (sheet?.expenses ?? []).filter((e) => e.paidBy === who && !e.reimbursed).sort((a, b) => a.date.localeCompare(b.date));
  const total = Math.round(rows.reduce((n, e) => n + e.amount, 0) * 100) / 100;
  const cell = "px-2 py-2 align-top";

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="print:hidden flex items-center justify-between gap-3">
        <Link href="/expenses" className="text-sm text-ink-2 hover:text-ink">Back to expenses</Link>
        <PrintButton />
      </div>
      <h1 className={h1Cls}>Kuluaruanne / Expense claim</h1>
      <p>Claimant: <span className="font-medium">{who || "(no one chosen)"}</span></p>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-2">Nothing to claim: every payment by {who || "this person"} has been paid back.</p>
      ) : (
        <div className={`${cardCls} print:border-0 print:shadow-none overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead className="text-xs text-ink-3 text-left">
              <tr className="border-b border-line">
                {["Date", "What", "Vendor", "Invoice no.", "Receipt"].map((h) => <th key={h} className={`${cell} font-medium`}>{h}</th>)}
                <th className={`${cell} font-medium text-right`}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="border-b border-line">
                  <td className={`${cell} whitespace-nowrap`}>{formatDate(e.date)}</td>
                  <td className={cell}>
                    {e.what}
                    {isFounding(e, registered) && <span className="block text-xs text-ink-2">Founding cost</span>}
                  </td>
                  <td className={cell}>{e.vendor}</td>
                  <td className={cell}>{e.invoiceNo}</td>
                  <td className={`${cell} break-all text-[12px]`}>{e.receipt ? <a href={e.receipt} className="underline">{e.receipt}</a> : <span className="text-warn">missing</span>}</td>
                  <td className={`${cell} text-right tabular whitespace-nowrap`}>{money(e.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr><td colSpan={5} className={`${cell} text-right font-medium`}>Total</td><td className={`${cell} text-right tabular font-semibold`}>{money(total)}</td></tr>
            </tfoot>
          </table>
        </div>
      )}
      <div className="space-y-6 pt-6 text-sm">
        <p>Prepared by ______________________ date ______________</p>
        <p>Approved by board member ______________________ date ______________</p>
      </div>
    </div>
  );
}
