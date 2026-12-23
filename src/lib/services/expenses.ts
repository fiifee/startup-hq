import { randomUUID } from "node:crypto";
import { actorName, listFounders } from "./people";
import { isAI, type Actor } from "../actor";
import { db } from "../db";
import { driveFileId } from "../links";
import { driveFetch, driveStatus } from "../google";
import { logActivity } from "./activity";
import { createFile, ensureFolder, fileMeta, isShared } from "./drive";

/**
 * Expenses live in a Google Sheet and stay there, like the CIMIT checklist: the app
 * reads it live and writes changes back. Two tabs: Expenses (one row per payment)
 * and Subscriptions (repeating costs, whose charges are added to Expenses as rows
 * on their due dates, at the price that applies then).
 */

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const KEY = "expenses.sheetId";
const REGISTERED_KEY = "company.registeredOn";
// The bank statement is the source document for these (RPS § 7).
const NO_PAPERWORK = "Bank & fees";

export const CATEGORIES = [
  "Software & subscriptions",
  "Company setup & legal",
  "Regulatory & standards",
  "Research & user testing",
  "Events & travel",
  "Marketing",
  "Equipment",
  "Services",
  "Bank & fees",
  "Other",
];
export const EVERY = { monthly: 1, quarterly: 3, yearly: 12 } as const;
export type Every = keyof typeof EVERY;
export const COMPANY = "Company";

// Columns in the order a new sheet gets them. Reads match headers by name, so people can move or add columns.
const TABS = {
  Expenses: {
    id: "ID", date: "Date", what: "What", why: "Why", vendor: "Vendor", category: "Category", amount: "Amount (EUR)",
    paidBy: "Paid by", reimbursed: "Reimbursed", receipt: "Receipt", invoiceNo: "Invoice no.", subscription: "Subscription", addedBy: "Added by",
  },
  Subscriptions: {
    id: "ID", what: "What", why: "Why", vendor: "Vendor", category: "Category", paidBy: "Paid by", every: "Every",
    firstCharge: "First charge", price: "Price (EUR)", introPrice: "Intro price (EUR)", regularFrom: "Regular from", ends: "Ends", addedBy: "Added by",
  },
} as const;
type Tab = keyof typeof TABS;
type Field<T extends Tab> = keyof (typeof TABS)[T];

export type Expense = {
  id: string; date: string; what: string; why: string; vendor: string; category: string; amount: number;
  paidBy: string; reimbursed: boolean; receipt: string; invoiceNo: string; subscription: string; addedBy: string;
};
export type Subscription = {
  id: string; what: string; why: string; vendor: string; category: string; paidBy: string; every: Every;
  firstCharge: string; price: number; introPrice: number | null; regularFrom: string | null; ends: string | null; addedBy: string;
};
export type ExpenseSheet = { id: string; url: string; expenses: Expense[]; subscriptions: Subscription[] };

export async function expenseSheetId() {
  return (await db.setting.findUnique({ where: { key: KEY } }))?.value ?? null;
}

export async function registeredOn() {
  return (await db.setting.findUnique({ where: { key: REGISTERED_KEY } }))?.value || null;
}

export async function setRegisteredOn(date: string) {
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Date must be YYYY-MM-DD");
  if (!date) await db.setting.deleteMany({ where: { key: REGISTERED_KEY } });
  else await db.setting.upsert({ where: { key: REGISTERED_KEY }, update: { value: date }, create: { key: REGISTERED_KEY, value: date } });
}

/** What source documents a payment still lacks. */
export function paperwork(e: Pick<Expense, "receipt" | "invoiceNo" | "category">): string[] {
  if (e.category === NO_PAPERWORK) return [];
  return [...(e.receipt ? [] : ["receipt"]), ...(e.invoiceNo ? [] : ["invoice no."])];
}

/** Paid before the company existed: a founding cost, claimed back as one expense claim. */
export const isFounding = (e: Pick<Expense, "date">, registered: string | null) => !!registered && !!e.date && e.date < registered;

// ---- Cell values

const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const str = (v: unknown) => String(v ?? "").trim();
const num = (v: unknown) => (typeof v === "number" ? v : Number(str(v).replace(/[€\s]/g, "").replace(",", ".")));

/** A sheet date (serial day number, or text a person typed) as YYYY-MM-DD; "" when empty or unreadable. */
export function isoDate(v: unknown): string {
  if (typeof v === "number") return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000).toISOString().slice(0, 10);
  const s = str(v);
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const dmy = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/);
  if (dmy) return `${dmy[3].length === 2 ? "20" + dmy[3] : dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return "";
}

// ---- Subscriptions → charges

/** Charge dates from the first charge, every 1/3/12 months, up to and including `until` (and not past `ends`). */
export function chargeDates(s: Pick<Subscription, "firstCharge" | "every" | "ends">, until: string): string[] {
  const [y, m, d] = s.firstCharge.split("-").map(Number);
  if (!y) return [];
  const last = s.ends && s.ends < until ? s.ends : until;
  const out: string[] = [];
  for (let k = 0; ; k++) {
    const month = m - 1 + k * EVERY[s.every];
    // The 31st becomes the last day of a shorter month, without drifting later charges.
    const day = Math.min(d, new Date(Date.UTC(y, month + 1, 0)).getUTCDate());
    const date = new Date(Date.UTC(y, month, day)).toISOString().slice(0, 10);
    if (date > last) return out;
    out.push(date);
  }
}

/** What a charge on `date` costs: the intro price before the regular price starts. */
export function priceOn(s: Pick<Subscription, "price" | "introPrice" | "regularFrom">, date: string) {
  return s.introPrice !== null && s.regularFrom && date < s.regularFrom ? s.introPrice : s.price;
}

/** The next charge after today, its price, and the previous charge's price (to show a price change). */
export function nextCharge(s: Subscription, today: string) {
  const dates = chargeDates(s, addMonths(today, EVERY[s.every] + 1));
  const next = dates.find((d) => d > today);
  if (!next) return null;
  const prev = dates.filter((d) => d <= today).at(-1);
  const amount = priceOn(s, next);
  return { date: next, amount, from: prev ? priceOn(s, prev) : null };
}

function addMonths(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  // The 31st becomes the last day of a shorter month, as in chargeDates.
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()))).toISOString().slice(0, 10);
}

const chargeId = (subId: string, date: string) => `${subId}-${date}`;
const chargedKey = (subId: string) => `subscription-charged:${subId}`;

// ---- Reading

type Raw = { headers: string[]; rows: unknown[][] };

async function readRaw(id: string): Promise<Record<Tab, Raw>> {
  const q = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" });
  for (const tab of Object.keys(TABS)) q.append("ranges", `'${tab}'!A1:Z5000`);
  const res = await driveFetch(`${SHEETS}/${encodeURIComponent(id)}/values:batchGet?${q}`);
  const { valueRanges }: { valueRanges: { values?: unknown[][] }[] } = await res.json();
  const [e, s] = valueRanges.map((r) => ({ headers: (r.values?.[0] ?? []).map(str), rows: r.values?.slice(1) ?? [] }));
  return { Expenses: e, Subscriptions: s };
}

function cols<T extends Tab>(tab: T, raw: Raw) {
  const fields = TABS[tab] as Record<string, string>;
  const at = Object.fromEntries(Object.entries(fields).map(([k, h]) => [k, raw.headers.findIndex((x) => x.toLowerCase() === h.toLowerCase())])) as Record<Field<T>, number>;
  if (at["id" as Field<T>] < 0) throw new Error(`The "${tab}" tab has no "ID" column. Put the header row back, or create a new expenses sheet.`);
  return at;
}

function parse(raw: Record<Tab, Raw>) {
  const ea = cols("Expenses", raw.Expenses);
  const sa = cols("Subscriptions", raw.Subscriptions);
  const cell = (row: unknown[], i: number) => (i < 0 ? undefined : row[i]);
  const expenses: (Expense & { row: number })[] = [];
  raw.Expenses.rows.forEach((r, i) => {
    if (!r.some((c) => str(c))) return;
    expenses.push({
      row: i + 2,
      id: str(cell(r, ea.id)),
      date: isoDate(cell(r, ea.date)),
      what: str(cell(r, ea.what)),
      why: str(cell(r, ea.why)),
      vendor: str(cell(r, ea.vendor)),
      category: str(cell(r, ea.category)) || "Other",
      amount: num(cell(r, ea.amount)) || 0,
      paidBy: str(cell(r, ea.paidBy)) || COMPANY,
      reimbursed: cell(r, ea.reimbursed) === true || /^(true|yes|jah)$/i.test(str(cell(r, ea.reimbursed))),
      receipt: str(cell(r, ea.receipt)),
      invoiceNo: str(cell(r, ea.invoiceNo)),
      subscription: str(cell(r, ea.subscription)),
      addedBy: str(cell(r, ea.addedBy)),
    });
  });
  const subscriptions: (Subscription & { row: number })[] = [];
  raw.Subscriptions.rows.forEach((r, i) => {
    if (!r.some((c) => str(c))) return;
    const every = str(cell(r, sa.every)).toLowerCase();
    const intro = cell(r, sa.introPrice);
    subscriptions.push({
      row: i + 2,
      id: str(cell(r, sa.id)),
      what: str(cell(r, sa.what)),
      why: str(cell(r, sa.why)),
      vendor: str(cell(r, sa.vendor)),
      category: str(cell(r, sa.category)) || "Software & subscriptions",
      paidBy: str(cell(r, sa.paidBy)) || COMPANY,
      every: (every in EVERY ? every : "monthly") as Every,
      firstCharge: isoDate(cell(r, sa.firstCharge)),
      price: num(cell(r, sa.price)) || 0,
      introPrice: str(intro) === "" || Number.isNaN(num(intro)) ? null : num(intro),
      regularFrom: isoDate(cell(r, sa.regularFrom)) || null,
      ends: isoDate(cell(r, sa.ends)) || null,
      addedBy: str(cell(r, sa.addedBy)),
    });
  });
  return { expenses, subscriptions, at: { Expenses: ea, Subscriptions: sa } };
}

/**
 * The whole sheet. Rows people typed straight into Sheets get an ID here, so the
 * app can edit them later even if the sheet is sorted.
 */
export async function readExpenses(): Promise<ExpenseSheet | null> {
  const id = await expenseSheetId();
  if (!id) return null;
  const p = parse(await readRaw(id));
  const missing = [
    ...p.expenses.filter((e) => !e.id).map((e) => ({ tab: "Expenses" as Tab, row: e, col: p.at.Expenses.id })),
    ...p.subscriptions.filter((s) => !s.id).map((s) => ({ tab: "Subscriptions" as Tab, row: s, col: p.at.Subscriptions.id })),
  ];
  if (missing.length) {
    for (const m of missing) m.row.id = newId();
    await writeCells(id, missing.map((m) => ({ range: `'${m.tab}'!${column(m.col)}${m.row.row}`, value: m.row.id })));
  }
  return { id, url: `https://docs.google.com/spreadsheets/d/${id}/edit`, expenses: p.expenses, subscriptions: p.subscriptions };
}

// ---- Writing

const newId = () => randomUUID().slice(0, 8);

/**
 * One write at a time: each reads where the rows are and then writes there, so two at once
 * (three receipts added in one AI step) would land on the same row or delete a neighbour.
 * shortcut: holds within one server instance; use the Sheets append call if that stops being enough.
 */
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function writeCells(id: string, data: { range: string; value: unknown }[]) {
  if (!data.length) return;
  await driveFetch(`${SHEETS}/${encodeURIComponent(id)}/values:batchUpdate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ valueInputOption: "USER_ENTERED", data: data.map((d) => ({ range: d.range, values: [[d.value]] })) }),
  });
}

/**
 * A value as the sheet should receive it: dates as ISO text (Sheets reads it as a date),
 * nulls as empty. Text people typed stays text: an invoice "000123" or "1/2026" is not a number or date.
 */
const TYPED = new Set(["what", "why", "vendor", "invoiceNo"]);
const out = (v: unknown, key: string) => (v === null || v === undefined ? "" : typeof v === "string" && v && (TYPED.has(key) || /^[=+\-@]/.test(v)) ? `'${v}` : v);

/** Old sheets lack newer columns: add the header of each column about to be written, at the end of the header row. */
async function addMissingHeaders<T extends Tab>(id: string, tab: T, headers: string[], at: Record<Field<T>, number>, keys: string[]) {
  const fields = TABS[tab] as Record<string, string>;
  const data: { range: string; value: unknown }[] = [];
  for (const k of keys) {
    if (!(k in fields) || at[k as Field<T>] >= 0) continue;
    at[k as Field<T>] = headers.length;
    data.push({ range: `'${tab}'!${column(headers.length)}1`, value: fields[k] });
    headers.push(fields[k]);
  }
  await writeCells(id, data);
}

const filled = (r: Record<string, unknown>) => Object.entries(r).filter(([, v]) => v !== undefined && v !== "").map(([k]) => k);

async function appendRows<T extends Tab>(id: string, tab: T, rows: Partial<Record<Field<T>, unknown>>[], raw?: Record<Tab, Raw>) {
  if (!rows.length) return;
  raw ??= await readRaw(id);
  const at = cols(tab, raw[tab]);
  await addMissingHeaders(id, tab, raw[tab].headers, at, [...new Set(rows.flatMap(filled))]);
  const width = Math.max(...Object.values<number>(at)) + 1;
  const values = rows.map((r) => {
    const line: unknown[] = Array(width).fill("");
    for (const [k, v] of Object.entries(r)) if (at[k as Field<T>] >= 0) line[at[k as Field<T>]] = out(v, k);
    return line;
  });
  // Written below the last row in use, so a gap or a total row people added does not catch new rows.
  const start = raw[tab].rows.length + 2;
  await driveFetch(`${SHEETS}/${encodeURIComponent(id)}/values/${encodeURIComponent(`'${tab}'!A${start}`)}?valueInputOption=USER_ENTERED`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ values }),
  });
}

async function locate<T extends Tab>(tab: T, rowId: string) {
  const id = await expenseSheetId();
  if (!id) throw new Error("No expenses sheet yet. Create it on the Expenses page.");
  const raw = await readRaw(id);
  const p = parse(raw);
  const list = tab === "Expenses" ? p.expenses : p.subscriptions;
  const row = (list as { id: string; row: number }[]).find((r) => r.id === rowId);
  if (!row) throw new Error(`No ${tab === "Expenses" ? "expense" : "subscription"} with ID ${rowId}. It may have been deleted in the sheet.`);
  return { id, row: row as T extends "Expenses" ? Expense & { row: number } : Subscription & { row: number }, at: p.at[tab] as Record<Field<T>, number>, headers: raw[tab].headers };
}

const updateRow = <T extends Tab>(tab: T, rowId: string, patch: Partial<Record<Field<T>, unknown>>) => locked(async () => {
  const { id, row, at, headers } = await locate(tab, rowId);
  await addMissingHeaders(id, tab, headers, at, filled(patch));
  const data = Object.entries(patch)
    .filter(([k, v]) => v !== undefined && at[k as Field<T>] >= 0 && k !== "id")
    .map(([k, v]) => ({ range: `'${tab}'!${column(at[k as Field<T>])}${row.row}`, value: out(v, k) }));
  await writeCells(id, data);
  return row;
});

const deleteRow = <T extends Tab>(tab: T, rowId: string) => locked(async () => {
  const { id, row } = await locate(tab, rowId);
  const res = await driveFetch(`${SHEETS}/${encodeURIComponent(id)}?fields=sheets.properties(sheetId,title)`);
  const { sheets }: { sheets: { properties: { sheetId: number; title: string } }[] } = await res.json();
  const sheetId = sheets.find((s) => s.properties.title === tab)?.properties.sheetId;
  if (sheetId === undefined) throw new Error(`The sheet has no "${tab}" tab`);
  await driveFetch(`${SHEETS}/${encodeURIComponent(id)}:batchUpdate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requests: [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: row.row - 1, endIndex: row.row } } }] }),
  });
  return row;
});

async function addedBy(actor: Actor) {
  return actorName(await listFounders(), actor.userId, actor.agent);
}

const log = (actor: Actor, id: string, action: string, summary: string) => db.$transaction((tx) => logActivity(tx, actor, "expense", id, action, summary));
const eur = (n: number) => `€${n.toFixed(2)}`;

export type ExpenseInput = {
  date: string; what: string; amount: number; category?: string; why?: string; vendor?: string;
  paidBy?: string; reimbursed?: boolean; receipt?: string; invoiceNo?: string;
};

/**
 * A receipt that is a Drive file is copied into Receipts/<year> in the team folder, so the
 * paperwork sits in one place. Any failure keeps the original link: saving must not depend on it.
 */
async function filedReceipt(actor: Actor, e: { date: string; what: string; vendor?: string; amount: number; receipt: string }) {
  const fileId = driveFileId(e.receipt);
  if (!fileId) return e.receipt;
  try {
    const root = (await driveStatus()).folderId;
    if (!root) return e.receipt;
    const folder = await ensureFolder(e.date.slice(0, 4), await ensureFolder("Receipts", root));
    // An AI must not pull a private file (a backup, say) into the team folder by naming it as a receipt.
    if (isAI(actor) && !(await isShared(fileId))) return e.receipt;
    const meta = await fileMeta(fileId);
    if (meta.parents?.includes(folder)) return e.receipt;
    const ext = meta.name.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] ?? "";
    const name = `${e.date} ${e.vendor || e.what} ${e.amount.toFixed(2)} EUR${ext}`.slice(0, 200);
    const res = await driveFetch(`/drive/v3/files/${encodeURIComponent(fileId)}/copy?fields=webViewLink&supportsAllDrives=true`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, parents: [folder] }),
    });
    return ((await res.json()).webViewLink as string) || e.receipt;
  } catch (err) {
    console.error("Could not file the receipt in Drive", err);
    return e.receipt;
  }
}

function check(i: Partial<ExpenseInput>) {
  if (i.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(i.date)) throw new Error("Date must be YYYY-MM-DD");
  if (i.amount !== undefined && !Number.isFinite(i.amount)) throw new Error("Amount must be a number");
  if (i.what !== undefined && !i.what.trim()) throw new Error("Say what the expense was");
}

export async function addExpense(actor: Actor, input: ExpenseInput) {
  check(input);
  const id = await expenseSheetId();
  if (!id) throw new Error("No expenses sheet yet. Create it on the Expenses page.");
  if (input.receipt) input = { ...input, receipt: await filedReceipt(actor, { ...input, receipt: input.receipt }) };
  const row = { id: newId(), ...input, what: input.what.trim(), category: input.category || "Other", paidBy: input.paidBy || COMPANY, reimbursed: input.reimbursed ?? false, addedBy: await addedBy(actor) };
  await locked(() => appendRows(id, "Expenses", [row]));
  await log(actor, row.id, "created", `Added expense "${row.what}" ${eur(input.amount)}`);
  return row;
}

export async function updateExpense(actor: Actor, rowId: string, patch: Partial<ExpenseInput>) {
  check(patch);
  if (patch.receipt) {
    const cur = (await locate("Expenses", rowId)).row;
    // The form sends the receipt back on every save: only a new link is filed, so a person fixing an
    // amount does not copy a file an AI was not allowed to pull in.
    if (patch.receipt !== cur.receipt) patch = { ...patch, receipt: await filedReceipt(actor, { date: cur.date, what: cur.what, vendor: cur.vendor, amount: cur.amount, ...patch, receipt: patch.receipt }) };
  }
  const row = await updateRow("Expenses", rowId, patch);
  const what = Object.keys(patch).length === 1 && patch.reimbursed !== undefined ? (patch.reimbursed ? "Marked reimbursed:" : "Marked not reimbursed:") : "Updated expense";
  await log(actor, rowId, "updated", `${what} "${patch.what ?? row.what}"`);
}

export async function deleteExpense(actor: Actor, rowId: string) {
  const row = await deleteRow("Expenses", rowId);
  await log(actor, rowId, "deleted", `Deleted expense "${row.what}" ${eur(row.amount)}`);
}

export type SubscriptionInput = {
  what: string; every: Every; firstCharge: string; price: number; introPrice?: number | null; regularFrom?: string | null;
  ends?: string | null; category?: string; why?: string; vendor?: string; paidBy?: string;
};

function checkSub(i: Partial<SubscriptionInput>) {
  for (const k of ["firstCharge", "regularFrom", "ends"] as const) if (i[k] && !/^\d{4}-\d{2}-\d{2}$/.test(i[k])) throw new Error(`${k} must be YYYY-MM-DD`);
  if (i.every !== undefined && !(i.every in EVERY)) throw new Error("Every must be monthly, quarterly or yearly");
  if (i.price !== undefined && !Number.isFinite(i.price)) throw new Error("Price must be a number");
  if (i.introPrice !== undefined && i.introPrice !== null && !Number.isFinite(i.introPrice)) throw new Error("Intro price must be a number");
}

/** An intro price given without a date covers the first charge only: the regular price starts with the second. */
const defaultRegularFrom = (s: Pick<SubscriptionInput, "firstCharge" | "every">) => addMonths(s.firstCharge, EVERY[s.every]);

export async function addSubscription(actor: Actor, input: SubscriptionInput) {
  checkSub(input);
  const id = await expenseSheetId();
  if (!id) throw new Error("No expenses sheet yet. Create it on the Expenses page.");
  const intro = input.introPrice ?? null;
  const row = {
    id: newId(), ...input, what: input.what.trim(), category: input.category || "Software & subscriptions", paidBy: input.paidBy || COMPANY,
    introPrice: intro, regularFrom: intro === null ? null : input.regularFrom || defaultRegularFrom(input), addedBy: await addedBy(actor),
  };
  await locked(() => appendRows(id, "Subscriptions", [row]));
  await log(actor, row.id, "created", `Added subscription "${row.what}" ${eur(input.price)} ${input.every}`);
  await addDueCharges();
  return row;
}

export async function updateSubscription(actor: Actor, rowId: string, patch: Partial<SubscriptionInput>) {
  checkSub(patch);
  // Ticking "Discounted at first" without a date means the same as when adding: the first charge only.
  if (patch.introPrice != null && !patch.regularFrom) {
    const cur = (await locate("Subscriptions", rowId)).row;
    if (patch.regularFrom !== undefined || !cur.regularFrom) {
      patch = { ...patch, regularFrom: defaultRegularFrom({ firstCharge: patch.firstCharge ?? cur.firstCharge, every: patch.every ?? cur.every }) };
    }
  }
  const row = await updateRow("Subscriptions", rowId, patch);
  await log(actor, rowId, "updated", patch.ends ? `Ended subscription "${row.what}" on ${patch.ends}` : `Updated subscription "${patch.what ?? row.what}"`);
  await addDueCharges();
}

export async function deleteSubscription(actor: Actor, rowId: string) {
  const row = await deleteRow("Subscriptions", rowId);
  await log(actor, rowId, "deleted", `Deleted subscription "${row.what}" (charges already added stay)`);
}

/**
 * Adds every subscription charge that is due by today and not in Expenses yet, at
 * the price that applies on its date. A charge's ID is fixed (subscription + date),
 * so running this again never adds it twice.
 */
export const addDueCharges = (today = new Date().toISOString().slice(0, 10)) => locked(async () => {
  const id = await expenseSheetId();
  if (!id) return 0;
  const raw = await readRaw(id);
  const { expenses, subscriptions } = parse(raw);
  const have = new Set(expenses.map((e) => e.id));
  const live = subscriptions.filter((s) => s.id && s.firstCharge);
  // How far each one is already charged: a deleted or re-dated charge must not be added again.
  const settings = await db.setting.findMany({ where: { key: { in: live.map((s) => chargedKey(s.id)) } } });
  const chargedUntil = (subId: string) =>
    [settings.find((x) => x.key === chargedKey(subId))?.value ?? "", ...expenses.filter((e) => e.subscription === subId).map((e) => e.date)].sort().at(-1)!;
  const rows = live.flatMap((s) => {
    const after = chargedUntil(s.id);
    return chargeDates(s, today)
          .filter((d) => d > after && !have.has(chargeId(s.id, d)))
          .map((d) => ({
            id: chargeId(s.id, d), date: d, what: s.what, why: s.why, vendor: s.vendor, category: s.category,
            amount: priceOn(s, d), paidBy: s.paidBy, reimbursed: false, subscription: s.id, addedBy: "Startup HQ (subscription)",
          }));
  });
  await appendRows(id, "Expenses", rows, raw);
  for (const s of live) {
    // Nothing charged yet: a mistyped first date must still be correctable.
    if (!chargedUntil(s.id) && !rows.some((r) => r.subscription === s.id)) continue;
    const value = [chargedUntil(s.id), today].sort().at(-1)!;
    await db.setting.upsert({ where: { key: chargedKey(s.id) }, update: { value }, create: { key: chargedKey(s.id), value } });
  }
  return rows.length;
});

// ---- Creating the sheet

export async function createExpenseSheet(actor: Actor) {
  if (await expenseSheetId()) throw new Error("There is already an expenses sheet");
  const founders = await listFounders();
  const payers = [COMPANY, ...founders.map((f) => (f.name ?? f.email).split(" ")[0])];
  const file = await createFile(actor, "sheet", "Expenses (Startup HQ)");
  const id = file.id;
  const tabs = Object.entries(TABS).map(([title, fields], sheetId) => ({ title, sheetId, headers: Object.values(fields) as string[] }));
  const colOf = (tab: number, header: string) => tabs[tab].headers.indexOf(header);
  const range = (sheetId: number, col: number) => ({ sheetId, startRowIndex: 1, startColumnIndex: col, endColumnIndex: col + 1 });
  const list = (sheetId: number, col: number, values: string[]) => ({
    setDataValidation: { range: range(sheetId, col), rule: { condition: { type: "ONE_OF_LIST", values: values.map((v) => ({ userEnteredValue: v })) }, showCustomUi: true, strict: false } },
  });
  const format = (sheetId: number, col: number, type: "DATE" | "CURRENCY", pattern: string) => ({
    repeatCell: { range: range(sheetId, col), cell: { userEnteredFormat: { numberFormat: { type, pattern } } }, fields: "userEnteredFormat.numberFormat" },
  });
  const requests = [
    { updateSheetProperties: { properties: { sheetId: 0, title: tabs[0].title, gridProperties: { frozenRowCount: 1 } }, fields: "title,gridProperties.frozenRowCount" } },
    { addSheet: { properties: { sheetId: 1, title: tabs[1].title, gridProperties: { frozenRowCount: 1 } } } },
    ...tabs.map((t) => ({ repeatCell: { range: { sheetId: t.sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } })),
    format(0, colOf(0, "Date"), "DATE", "dd.mm.yyyy"),
    format(0, colOf(0, "Amount (EUR)"), "CURRENCY", '#,##0.00 "€"'),
    list(0, colOf(0, "Category"), CATEGORIES),
    list(0, colOf(0, "Paid by"), payers),
    { setDataValidation: { range: range(0, colOf(0, "Reimbursed")), rule: { condition: { type: "BOOLEAN" } } } },
    ...["First charge", "Regular from", "Ends"].map((h) => format(1, colOf(1, h), "DATE", "dd.mm.yyyy")),
    ...["Price (EUR)", "Intro price (EUR)"].map((h) => format(1, colOf(1, h), "CURRENCY", '#,##0.00 "€"')),
    list(1, colOf(1, "Category"), CATEGORIES),
    list(1, colOf(1, "Paid by"), payers),
    list(1, colOf(1, "Every"), Object.keys(EVERY)),
  ];
  await driveFetch(`${SHEETS}/${encodeURIComponent(id)}:batchUpdate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requests }) });
  await driveFetch(`${SHEETS}/${encodeURIComponent(id)}/values:batchUpdate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ valueInputOption: "RAW", data: tabs.map((t) => ({ range: `'${t.title}'!A1`, values: [t.headers] })) }),
  });
  await db.setting.upsert({ where: { key: KEY }, update: { value: id }, create: { key: KEY, value: id } });
  return file;
}

// ---- Overview

export type ExpenseSummary = ReturnType<typeof summarize>;

/** Totals and breakdowns for the overview and for AIs. `expenses` is whatever the caller filtered. */
export function summarize(expenses: Expense[], subscriptions: Subscription[], today = new Date().toISOString().slice(0, 10), registered: string | null = null) {
  const sum = (list: Expense[]) => Math.round(list.reduce((n, e) => n + e.amount, 0) * 100) / 100;
  const group = (key: (e: Expense) => string) => {
    const m = new Map<string, Expense[]>();
    for (const e of expenses) m.set(key(e), [...(m.get(key(e)) ?? []), e]);
    return [...m].map(([name, list]) => ({ name, total: sum(list), count: list.length })).sort((a, b) => b.total - a.total);
  };
  const active = subscriptions.filter((s) => !s.ends || s.ends >= today);
  return {
    total: sum(expenses),
    missing: expenses.filter((e) => paperwork(e).length).length,
    foundingTotal: sum(expenses.filter((e) => isFounding(e, registered))),
    thisMonth: sum(expenses.filter((e) => e.date.slice(0, 7) === today.slice(0, 7))),
    thisYear: sum(expenses.filter((e) => e.date.slice(0, 4) === today.slice(0, 4))),
    byMonth: group((e) => e.date.slice(0, 7)).sort((a, b) => a.name.localeCompare(b.name)),
    byCategory: group((e) => e.category),
    byVendor: group((e) => e.vendor || "(no vendor)"),
    byPayer: group((e) => e.paidBy).map((p) => ({ ...p, owed: sum(expenses.filter((e) => e.paidBy === p.name && p.name !== COMPANY && !e.reimbursed)) })),
    // What subscriptions cost per month at today's prices.
    monthlySubscriptions: Math.round(active.reduce((n, s) => n + priceOn(s, today) / EVERY[s.every], 0) * 100) / 100,
    subscriptions: active.map((s) => ({ ...s, now: priceOn(s, today), perMonth: Math.round((priceOn(s, today) / EVERY[s.every]) * 100) / 100, next: nextCharge(s, today) })),
  };
}

// ---- CSV for the accountant (Estonian Excel / e-arveldaja: BOM, semicolons, decimal comma)

const dmy = (iso: string) => (iso ? `${iso.slice(8)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const cellText = (v: string) => {
  const t = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function expensesCsv(expenses: Expense[], registered: string | null) {
  const head = ["Kuupäev", "Tarnija", "Arve nr", "Kirjeldus", "Põhjus", "Kategooria", "Summa EUR", "Tasus", "Hüvitatud", "Asutamiskulu", "Dokument", "ID"];
  const lines = [...expenses].sort((a, b) => a.date.localeCompare(b.date)).map((e) =>
    [
      dmy(e.date), cellText(e.vendor), cellText(e.invoiceNo), cellText(e.what), cellText(e.why), cellText(e.category),
      e.amount.toFixed(2).replace(".", ","), cellText(e.paidBy), e.paidBy === COMPANY ? "" : e.reimbursed ? "Jah" : "Ei",
      isFounding(e, registered) ? "Jah" : "", cellText(e.receipt), cellText(e.id),
    ].join(";"),
  );
  return "\uFEFF" + [head.join(";"), ...lines].join("\r\n") + "\r\n";
}

// ---- Runway: how many months the cash lasts at the recent rate of spending

const CASH_KEY = "cash";
export type Cash = { amount: number; date: string };

export async function cashInBank(): Promise<Cash | null> {
  const row = await db.setting.findUnique({ where: { key: CASH_KEY } });
  return row ? (JSON.parse(row.value) as Cash) : null;
}

export async function setCashInBank(amount: number | null, date = new Date().toISOString().slice(0, 10)) {
  if (amount === null) return void (await db.setting.deleteMany({ where: { key: CASH_KEY } }));
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Cash must be a number, 0 or more");
  const value = JSON.stringify({ amount, date });
  await db.setting.upsert({ where: { key: CASH_KEY }, update: { value }, create: { key: CASH_KEY, value } });
}

/**
 * Monthly burn is the average of the last three full months, or what subscriptions alone cost if
 * that is more. It knows only what is in the sheet: no income, and salaries only if entered.
 */
export function runway(expenses: Pick<Expense, "date" | "amount">[], monthlySubscriptions: number, cash: number, today: string) {
  const thisMonth = today.slice(0, 7);
  const from = addMonths(`${thisMonth}-01`, -3).slice(0, 7);
  const recent = expenses.filter((e) => e.date.slice(0, 7) >= from && e.date.slice(0, 7) < thisMonth);
  // A sheet younger than three months is averaged over the months it has.
  const first = recent.map((e) => e.date.slice(0, 7)).sort()[0];
  const months = first ? [3, 2, 1].filter((n) => addMonths(`${thisMonth}-01`, -n).slice(0, 7) >= first).length : 1;
  const burn = Math.round(Math.max(recent.reduce((n, e) => n + e.amount, 0) / months, monthlySubscriptions) * 100) / 100;
  return { burn, months: burn > 0 ? Math.round((cash / burn) * 10) / 10 : null };
}
