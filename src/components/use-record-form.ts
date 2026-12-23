"use client";

import { useState } from "react";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// The server tidies what it saves ("a,b" comes back as "a, b"), which must not count as still edited.
const tidy = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "string" ? x.trim().toLowerCase().replace(/\s*,\s*/g, ",") : x));

/**
 * A form over a record that others (a teammate, an AI) can change while it is open: fields you
 * have not touched follow the record, and only the ones you changed are sent when you save.
 */
export function useRecordForm<T extends object>(latest: T) {
  const [base, setBase] = useState(latest);
  const [f, setF] = useState(latest);
  if (!same(base, latest)) {
    setBase(latest);
    setF((cur) => Object.fromEntries(Object.entries(latest).map(([k, v]) => [k, same(cur[k as keyof T], base[k as keyof T]) || tidy(cur[k as keyof T]) === tidy(v) ? v : cur[k as keyof T]])) as T);
  }
  const changes = Object.fromEntries(Object.entries(f).filter(([k, v]) => !same(v, base[k as keyof T]))) as Partial<T>;
  return { f, setF, changes, dirty: Object.keys(changes).length > 0 };
}
