import { getUser } from "@/lib/auth";
import { expensesCsv, readExpenses, registeredOn } from "@/lib/services/expenses";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Expenses as a CSV for the accountant / e-arveldaja. Defaults to the current calendar year. */
export async function GET(req: Request) {
  if (!(await getUser())) return new Response("Unauthorized", { status: 401 });
  const p = new URL(req.url).searchParams;
  const year = new Date().toISOString().slice(0, 4);
  const [from, to] = [p.get("from") ?? (p.has("to") ? "" : `${year}-01-01`), p.get("to") ?? (p.has("from") ? "" : `${year}-12-31`)];
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) return new Response("from and to must be YYYY-MM-DD", { status: 400 });
  const sheet = await readExpenses();
  if (!sheet) return new Response("No expenses sheet yet", { status: 404 });
  const rows = sheet.expenses.filter((e) => (!from || e.date >= from) && (!to || e.date <= to));
  return new Response(expensesCsv(rows, await registeredOn()), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="expenses-${from || "start"}-${to || "end"}.csv"`,
    },
  });
}
