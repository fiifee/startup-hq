"use client";

import { btnSecondary, h1Cls } from "@/components/ui";

/** Keeps the sidebar when a page throws. Production hides server error messages, so none is shown. */
export default function Error({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <h1 className={h1Cls}>This page didn’t load</h1>
      <p className="text-sm text-ink-2">Something went wrong on our side. Your data is safe.</p>
      <button type="button" className={btnSecondary} onClick={() => retry()}>Try again</button>
    </div>
  );
}
