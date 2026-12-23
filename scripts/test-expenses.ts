/**
 * End-to-end check of the expenses sheet logic against a stand-in Google Sheets API:
 *   DATABASE_URL=postgresql://…localhost…/hq APP_SECRET=… GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=y npm run test:expenses
 * Uses a local (seeded) database only, and replaces its expenses sheet setting.
 */
import assert from "node:assert/strict";
import { book, drive, seedFile } from "./fake-sheets";
import { human } from "@/lib/actor";
import { db } from "@/lib/db";
import { saveDriveConnection, setDriveFolder } from "@/lib/google";
import { expensesCsv, runway, isFounding, paperwork, setRegisteredOn, addDueCharges, addExpense, addSubscription, createExpenseSheet, deleteExpense, readExpenses, summarize, updateExpense, updateSubscription } from "@/lib/services/expenses";

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Runs against a local database only (DATABASE_URL on localhost).");
  await db.setting.deleteMany({ where: { key: { in: ["expenses.sheetId", "company.registeredOn"] } } });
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

  // Several at once all survive, and typed text is not turned into numbers or dates.
  const many = await Promise.all([1, 2, 3].map((n) => addExpense(actor, { date: "2026-12-02", what: `1/${n}`, amount: n, invoiceNo: "000123" })));
  const saved = (await readExpenses())!.expenses.filter((e) => many.some((m) => m.id === e.id));
  assert.deepEqual(saved.map((e) => [e.what, e.invoiceNo]).sort(), [["1/1", "000123"], ["1/2", "000123"], ["1/3", "000123"]]);
  await Promise.all(many.map((m) => deleteExpense(actor, m.id)));
  assert.equal((await readExpenses())!.expenses.length, 3);

  // Domain: €1.99 the first year, €14.99 after; charges since the first are added at once
  const sub = await addSubscription(actor, { what: "iamos.ee domain", every: "yearly", firstCharge: "2025-11-29", price: 14.99, introPrice: 1.99, paidBy: "Claudia" });
  assert.equal(sub.regularFrom, "2026-11-29", "intro covers the first charge by default");
  s = (await readExpenses())!;
  const charges = s.expenses.filter((e) => e.subscription === sub.id).sort((x, y) => x.date.localeCompare(y.date));
  assert.deepEqual(charges.map((c) => [c.date, c.amount, c.paidBy]), [["2025-11-29", 1.99, "Claudia"], ["2026-11-29", 14.99, "Claudia"]]);
  assert.equal(await addDueCharges(), 0, "running again adds nothing");
  assert.equal(await addDueCharges("2027-11-29"), 1, "next year's charge on its day");
  assert.equal((await readExpenses())!.expenses.find((e) => e.id === `${sub.id}-2027-11-29`)!.amount, 14.99);

  // An intro price switched on later, with the date left empty, covers the first charge only.
  await updateSubscription(actor, sub.id, { regularFrom: "", introPrice: 1.99 });
  assert.equal((await readExpenses())!.subscriptions[0].regularFrom, "2026-11-29");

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

  // Runway: the three full months before this one, or the subscriptions if those cost more
  const paid = [{ date: "2026-09-10", amount: 300 }, { date: "2026-10-10", amount: 200 }, { date: "2026-11-10", amount: 100 }, { date: "2026-12-01", amount: 999 }];
  assert.deepEqual(runway(paid, 10, 1000, "2026-12-23"), { burn: 200, months: 5 });
  assert.deepEqual(runway([{ date: "2026-11-10", amount: 100 }], 0, 1000, "2026-12-23"), { burn: 100, months: 10 }, "one month of history");
  assert.deepEqual(runway([], 0, 1000, "2026-12-23"), { burn: 0, months: null });
  assert.equal(runway([], 25, 100, "2026-12-23").months, 4);

  // A charge someone deleted stays deleted, also when the first charge date is corrected
  await deleteExpense(actor, `${sub.id}-2025-11-29`);
  await updateSubscription(actor, sub.id, { firstCharge: "2025-11-30" });
  assert.equal(await addDueCharges(), 0);

  // Invoice no.: an old sheet without the column upgrades itself on the first write that needs it
  const hdr = tab("Expenses")[0];
  assert.ok(hdr.includes("Invoice no."), "new sheets have the column");
  const at = hdr.indexOf("Invoice no.");
  tab("Expenses").forEach((r) => r.length > at && r.splice(at, 1));
  assert.equal((await readExpenses())!.expenses[0].invoiceNo, "", "missing column reads as empty");
  const c = await addExpense(actor, { date: "2026-02-01", what: "Accounting", amount: 50, vendor: "Acme, OÜ", invoiceNo: "INV-7", category: "Services" });
  assert.equal(hdr.at(-1), "Invoice no.", "hdrer appended");
  s = (await readExpenses())!;
  assert.equal(s.expenses.find((e) => e.id === c.id)!.invoiceNo, "INV-7");
  const d = s.expenses.find((e) => e.id === a.id)!;
  await updateExpense(actor, d.id, { invoiceNo: "N-1" });
  assert.equal((await readExpenses())!.expenses.find((e) => e.id === d.id)!.invoiceNo, "N-1");
  assert.equal(hdr.filter((h) => h === "Invoice no.").length, 1, "hdrer added once");

  // Paperwork: Bank & fees is exempt
  assert.deepEqual(paperwork({ receipt: "", invoiceNo: "", category: "Services" }), ["receipt", "invoice no."]);
  assert.deepEqual(paperwork({ receipt: "x", invoiceNo: "", category: "Services" }), ["invoice no."]);
  assert.deepEqual(paperwork({ receipt: "", invoiceNo: "", category: "Bank & fees" }), []);
  assert.deepEqual(paperwork({ receipt: "x", invoiceNo: "1", category: "Other" }), []);

  // Founding costs
  await setRegisteredOn("2026-03-01");
  assert.ok(isFounding({ date: "2026-02-01" }, "2026-03-01") && !isFounding({ date: "2026-03-01" }, "2026-03-01") && !isFounding({ date: "2026-02-01" }, null));
  s = (await readExpenses())!;
  const fsum = summarize(s.expenses, s.subscriptions, "2026-12-06", "2026-03-01");
  assert.equal(fsum.foundingTotal, 50 + s.expenses.filter((e) => e.date < "2026-03-01" && e.id !== c.id).reduce((n, e) => n + e.amount, 0));
  assert.ok(fsum.missing > 0);

  // CSV
  const csv = expensesCsv([{ ...c, id: "i1", date: "2026-02-01", what: '=SUM(1;2) "x"', why: "", vendor: "Acme; OÜ", invoiceNo: "INV-7", category: "Services", amount: 1234.5, paidBy: "Raiko", reimbursed: false, receipt: "https://r", subscription: "", addedBy: "" }], "2026-03-01");
  assert.ok(csv.startsWith("\uFEFFKuupäev;Tarnija;Arve nr;Kirjeldus;Põhjus;Kategooria;Summa EUR;Tasus;Hüvitatud;Asutamiskulu;Dokument;ID\r\n"));
  assert.equal(csv.split("\r\n")[1], `01.02.2026;"Acme; OÜ";INV-7;"'=SUM(1;2) ""x""";;Services;1234,50;Raiko;Ei;Jah;https://r;i1`);
  console.log(csv.split("\r\n").slice(0, 2).join("\n"));

  // Receipt filing: copied into Receipts/<year> once, skipped when already there, failure keeps the link
  const orig = seedFile("scan.pdf", ["elsewhere"]);
  const r1 = await addExpense(actor, { date: "2026-05-02", what: "Laptop", amount: 999, vendor: "Apple", receipt: orig.webViewLink });
  const folders = [...drive.files.values()].filter((f) => f.mimeType === "application/vnd.google-apps.folder");
  const receipts = folders.find((f) => f.name === "Receipts" && f.parents[0] === "folder1")!;
  const y = folders.find((f) => f.name === "2026" && f.parents[0] === receipts.id)!;
  assert.ok(receipts && y, "Receipts/2026 created");
  const copy = [...drive.files.values()].find((f) => f.parents[0] === y.id && !f.mimeType.includes("folder"))!;
  assert.equal(copy.name, "2026-05-02 Apple 999.00 EUR.pdf");
  assert.equal(r1.receipt, copy.webViewLink);
  const before = drive.files.size;
  await updateExpense(actor, r1.id, { receipt: copy.webViewLink });
  assert.equal(drive.files.size, before, "already in the year folder: no second copy");
  assert.equal([...drive.files.values()].filter((f) => f.name === "Receipts").length, 1, "folder reused");
  drive.failCopy = true;
  const orig2 = seedFile("b.png", ["elsewhere"]);
  const r2 = await addExpense(actor, { date: "2026-05-03", what: "Cable", amount: 5, receipt: orig2.webViewLink });
  assert.equal(r2.receipt, orig2.webViewLink, "copy failure keeps the original link");
  drive.failCopy = false;
  const r3 = await addExpense(actor, { date: "2026-05-03", what: "Note", amount: 5, receipt: "https://example.com/r.pdf" });
  assert.equal(r3.receipt, "https://example.com/r.pdf", "non-Drive links untouched");

  const log = await db.activity.findMany({ where: { entityType: "expense" }, orderBy: { createdAt: "asc" } });
  assert.ok(log.some((l) => l.summary.startsWith("Marked reimbursed")));
  console.log(`expenses e2e ok (${log.length} activity entries)`);
}
main().finally(() => db.$disconnect());
