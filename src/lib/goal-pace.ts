/** Is an active goal keeping up with its target date? Compares tasks done with time gone. */
export function goalPace(
  g: { status: string; createdAt: Date | string; targetDate: Date | string | null; progress: { done: number; total: number } },
  now = new Date(),
): "overdue" | "behind" | "no tasks yet" | null {
  if (g.status !== "active" || !g.targetDate) return null;
  const DAY = 86_400_000;
  const target = +new Date(g.targetDate);
  // Target dates sit at midnight or noon UTC; the whole day still counts.
  if (+now >= target + DAY) return "overdue";
  if (!g.progress.total) return target - +now < 30 * DAY ? "no tasks yet" : null;
  const span = target - +new Date(g.createdAt);
  const elapsed = span > 0 ? (+now - +new Date(g.createdAt)) / span : 1;
  // A quarter of slack, so a goal is not "behind" the week it was made.
  return g.progress.done / g.progress.total < elapsed - 0.25 ? "behind" : null;
}
