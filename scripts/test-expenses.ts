/**
 * End-to-end check of the expenses sheet logic against a stand-in Google Sheets API:
 *   DATABASE_URL=postgresql://…localhost…/hq APP_SECRET=… GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=y npm run test:expenses
 * Uses a local (seeded) database only, and replaces its expenses sheet setting.
 */
import assert from "node:assert/strict";
import { book } from "./fake-sheets";
import { human } from "@/lib/actor";
import { db } from "@/lib/db";
import { saveDriveConnection, setDriveFolder } from "@/lib/google";
import { addDueCharges, addExpense, addSubscription, createExpenseSheet, deleteExpense, readExpenses, summarize, updateExpense, updateSubscription } from "@/lib/services/expenses";

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Runs against a local database only (DATABASE_URL on localhost).");
  await db.setting.deleteMany({ where: { key: "expenses.sheetId" } });
  await saveDriveConnection("refresh", "raiko@example.com");
  await setDriveFolder("folder1", "Shared");
  const raiko = await db.user.findFirstOrThrow({ where: { email: "raiko@example.com" } });
  const actor = human(raiko.id);
  const tab = (t: string) => book.tabs.find((x) => x.title === t)!.cells;

  await createExpenseSheet(actor);
  assert.deepEqual(book.tabs.map((t) => t.title), ["Expenses", "Subscriptions"]);
  assert.equal(tab("Expenses")[0][1], "Date");
  await assert.rejects(createExpenseSheet(actor), /already/);

  const a = await addExpense(actor, { date: "2026-12-01", what: "Notary fee", amount: 85.5, category: "Company setup & legal", paidBy: "Raiko", why: "For T-77" });
  const b = await addExpense(actor, { date: "2026-11-15", what: "=HYPERLINK(\"x\")", amount: 10 });
  let s = (await readExpenses())!;
  assert.equal(s.expenses.length, 2);
  assert.equal(s.expenses[0].date, "2026-12-01");
  assert.equal(s.expenses[0].addedBy, "Raiko");
  assert.equal(s.expenses[1].what, '=HYPERLINK("x")', "formula text stays text");
  assert.equal(s.expenses[1].paidBy, "Company");

  // A row typed straight into the sheet, without an ID, dates as text
  tab("Expenses").push(["", "03.12.2026", "Coffee with Gerhard", "", "", "Events & travel", 12, "Anna", false]);
  s = (await readExpenses())!;
  const typed = s.expenses.find((e) => e.what === "Coffee with Gerhard")!;
  assert.ok(typed.id && typed.date === "2026-12-03", "typed row gets an ID and its date is read");
  assert.equal(tab("Expenses")[3][0], typed.id, "the ID is written back");

  // Someone sorts the sheet; edits still hit the right rows
  const [head, ...rest] = tab("Expenses");
  book.tabs.find((t) => t.title === "Expenses")!.cells = [head, ...rest.reverse()];
  await updateExpense(actor, a.id, { reimbursed: true });
  await updateExpense(actor, typed.id, { amount: 14 });
  s = (await readExpenses())!;
  assert.equal(s.expenses.find((e) => e.id === a.id)!.reimbursed, true);
  assert.equal(s.expenses.find((e) => e.id === typed.id)!.amount, 14);
  assert.equal(s.expenses.find((e) => e.id === b.id)!.amount, 10);

  // Domain: €1.99 the first year, €14.99 after; charges since the first are added at once
  const sub = await addSubscription(actor, { what: "iamos.ee domain", every: "yearly", firstCharge: "2025-11-29", price: 14.99, introPrice: 1.99, paidBy: "Claudia" });
  assert.equal(sub.regularFrom, "2026-11-29", "intro covers the first charge by default");
  s = (await readExpenses())!;
  const charges = s.expenses.filter((e) => e.subscription === sub.id).sort((x, y) => x.date.localeCompare(y.date));
  assert.deepEqual(charges.map((c) => [c.date, c.amount, c.paidBy]), [["2025-11-29", 1.99, "Claudia"], ["2026-11-29", 14.99, "Claudia"]]);
  assert.equal(await addDueCharges(), 0, "running again adds nothing");
  assert.equal(await addDueCharges("2027-11-29"), 1, "next year's charge on its day");
  assert.equal((await readExpenses())!.expenses.find((e) => e.id === `${sub.id}-2027-11-29`)!.amount, 14.99);

  // Ending a subscription stops charges
  await updateSubscription(actor, sub.id, { ends: "2028-01-01" });
  assert.equal(await addDueCharges("2030-01-01"), 0);

  await deleteExpense(actor, b.id);
  s = (await readExpenses())!;
  assert.ok(!s.expenses.some((e) => e.id === b.id));
  assert.equal(s.expenses.length, 5);

  const sum = summarize(s.expenses, s.subscriptions, "2026-12-06");
  assert.equal(sum.byPayer.find((p) => p.name === "Claudia")!.owed, Math.round((1.99 + 14.99 + 14.99) * 100) / 100);
  assert.equal(sum.byPayer.find((p) => p.name === "Raiko")!.owed, 0, "reimbursed");
  assert.equal(sum.subscriptions[0].next?.date, "2027-11-29");

  const log = await db.activity.findMany({ where: { entityType: "expense" }, orderBy: { createdAt: "asc" } });
  assert.ok(log.some((l) => l.summary.startsWith("Marked reimbursed")));
  console.log(`expenses e2e ok (${log.length} activity entries)`);
}
main().finally(() => db.$disconnect());
