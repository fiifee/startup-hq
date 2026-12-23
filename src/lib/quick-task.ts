/** "VAT return every month by 20.01" → the title, when it is due and how often it comes back. */
import { parseDeadline } from "./deadline";

const EVERY: Record<string, string> = { week: "weekly", month: "monthly", quarter: "quarterly", year: "yearly", nädal: "weekly", kuu: "monthly", kvartal: "quarterly", aasta: "yearly" };

/**
 * Only the end of the line is read, and a date only after "by", "due", "before"…, so that
 * "book flights for the 15.10 conference" stays as typed. `today` is "YYYY-MM-DD".
 */
export function readTask(text: string, today: string): { title: string; due?: string; repeat?: string } {
  let title = text.trim();
  let due: string | undefined;
  let repeat: string | undefined;
  for (let i = 0; i < 2; i++) {
    const r = title.match(/^(.*\S)[\s,]+(?:every|iga) (week|month|quarter|year|nädal|kuu|kvartal|aasta)\.?$/i);
    if (r && !repeat) [title, repeat] = [r[1].replace(/,+$/, ""), EVERY[r[2].toLowerCase()]];
    const d = title.match(/^(.*\S)[\s,]+(?:by|due|before|enne|hiljemalt|tähtaeg) (\S.{0,30}?)\.?$/i);
    // "by 1.5" or "by 1/2" is an amount more often than a date.
    if (d && !due && !/^\d{1,2}[./]\d$/.test(d[2])) {
      const found = parseDeadline(`by ${d[2]}`, today);
      if (found?.phrase.toLowerCase() === `by ${d[2]}`.toLowerCase()) [title, due] = [d[1], found.date];
    }
  }
  return { title, ...(due ? { due } : {}), ...(repeat ? { repeat } : {}) };
}
