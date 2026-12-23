/**
 * How much of a person's AI subscription a piece of work takes. Providers publish only ratios
 * between plans, no token counts, so sizes start as guesses in "units": one unit is 1% of a
 * Pro five-hour window. Real readings replace the guesses once there are a few.
 */
export const SIZES = {
  S: { label: "Small", units: 5, hint: "a check, a lookup, a short draft" },
  M: { label: "Medium", units: 20, hint: "a document, a research question, a small fix" },
  L: { label: "Large", units: 60, hint: "a feature, a long analysis" },
  XL: { label: "Very large", units: 150, hint: "hours of agent work, over several windows" },
} as const;
export type Size = keyof typeof SIZES;

/**
 * Which model does a task, so nothing runs on the biggest one by default. `weight` scales the
 * estimate: an assumption, like the sizes, until runs are measured.
 */
export const MODELS = {
  quick: { label: "Quick model", claude: "haiku", weight: 0.5, hint: "lookups, checks, lists, short drafts" },
  standard: { label: "Standard model", claude: "sonnet", weight: 1, hint: "most writing, research and code" },
  deep: { label: "Deep model", claude: "opus", weight: 2, hint: "hard design or a bug nobody understands" },
} as const;
export type Model = keyof typeof MODELS;
export const isModel = (m: string): m is Model => Object.hasOwn(MODELS, m);
/** Unset: small jobs go to the quick model, everything else to the standard one. Never deep by itself. */
export const modelOf = (model: string, size: string): Model => (isModel(model) ? model : size === "S" ? "quick" : "standard");
export const weighted = (units: number, model: string, size: string) => Math.max(1, Math.round(units * MODELS[modelOf(model, size)].weight));

/** What has to be free to start: a very large job runs over several windows. */
export const toStart = (units: number) => Math.min(units, SIZES.L.units);

/** Plan ratios as published: Pro 1x, Max 5x, Ultra 10x a week with no five-hour limit. */
export const PLANS = {
  pro: { label: "Pro", window: 1 as number | null, week: 1 },
  max: { label: "Max", window: 5 as number | null, week: 5 },
  ultra: { label: "Ultra", window: null as number | null, week: 10 },
} as const;
export type Plan = keyof typeof PLANS;

/** An assumption, not a published number: a Pro week holds about ten full five-hour windows. */
const WINDOWS_PER_WEEK = 10;

export const isSize = (s: string): s is Size => Object.hasOwn(SIZES, s);
export const planOf = (p: string | null | undefined): Plan => (p && Object.hasOwn(PLANS, p) ? (p as Plan) : "pro");

/** "About 4% of your 5-hour window" or, without one, of the week. */
export function estimate(units: number, plan: Plan) {
  const p = PLANS[plan];
  const percent = p.window === null ? units / (WINDOWS_PER_WEEK * p.week) : units / p.window;
  const of = p.window === null ? "week" : "5-hour window";
  return { percent: Math.max(1, Math.round(percent)), of, text: `about ${Math.max(1, Math.round(percent))}% of ${p.label === "Ultra" ? "an" : "a"} ${p.label} ${of}` };
}

export type Reading = {
  plan: string;
  keep: number;
  fiveHourUsed: number | null;
  fiveHourResetsAt: Date | null;
  weekUsed: number | null;
  weekResetsAt: Date | null;
  reportedAt: Date | null;
};

/** What a reading says now: a window that has reset since is empty again. */
export function current(r: Reading, now = new Date()) {
  // Without a reset time, a figure is good for as long as its window could last.
  const live = (used: number | null, resets: Date | null, hours: number) =>
    used === null ? null : resets ? (resets <= now ? 0 : used) : r.reportedAt && +now - +r.reportedAt > hours * 3_600_000 ? null : used;
  return { fiveHour: live(r.fiveHourUsed, r.fiveHourResetsAt, 5), week: live(r.weekUsed, r.weekResetsAt, 7 * 24) };
}

/**
 * Units a person can still give away, keeping `keep` percent for their own work.
 * Null when we have never heard from them.
 */
export function room(r: Reading | null, now = new Date()): number | null {
  if (!r) return null;
  const plan = PLANS[planOf(r.plan)];
  const used = current(r, now);
  const left = (percent: number) => Math.max(0, 100 - r.keep - percent) / 100;
  const limits = [
    used.fiveHour === null || plan.window === null ? null : left(used.fiveHour) * 100 * plan.window,
    used.week === null ? null : left(used.week) * 100 * WINDOWS_PER_WEEK * plan.week,
  ].filter((n): n is number => n !== null);
  return limits.length ? Math.floor(Math.min(...limits)) : null;
}

/** What a run really cost, from two readings of the same window. Null when they can't be compared. */
// shortcut: readings are whole percents up to two minutes old and include the person's own use,
// so small jobs often go unmeasured; report at claim and submit from the runner if sizes drift.
export function unitsBetween(plan: Plan, before: number | null, after: number | null) {
  if (before === null || after === null || after <= before) return null;
  const p = PLANS[plan];
  return Math.round((after - before) * (p.window ?? WINDOWS_PER_WEEK * p.week));
}

/** The guess until three real readings exist, then their median (one busy afternoon won't skew it). */
export function unitsFor(size: Size, measured: number[]) {
  if (measured.length < 3) return SIZES[size].units;
  const sorted = [...measured].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Unused week about to be lost: worth pointing out. */
export function expiring(r: Reading | null, now = new Date()) {
  if (!r?.weekResetsAt || r.weekUsed === null || r.weekResetsAt <= now) return null;
  const hours = (+r.weekResetsAt - +now) / 3_600_000;
  const unused = 100 - r.weekUsed;
  return hours <= 48 && unused >= 30 ? { unused: Math.round(unused), hours: Math.round(hours) } : null;
}

/** A claim nobody finished is open again after this. */
const LEASE_MS = 6 * 3_600_000;

/** Claimed and not yet given up on. */
export const isLive = (run: { outcome: string; startedAt: Date }, now = new Date()) => !run.outcome && +now - +run.startedAt < LEASE_MS;
