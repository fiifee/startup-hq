"use client";

import { useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

/** Run a server action, toast its error, and expose pending state. */
export function useAction() {
  const [pending, start] = useTransition();
  function run<R extends Result>(fn: () => Promise<R>, success?: string, after?: (r: R) => void) {
    start(async () => {
      let r: R;
      try {
        r = await fn();
      } catch (e) {
        unstable_rethrow(e); // redirect() and notFound() travel as errors
        // Offline or mid-deploy. Uncaught, this would replace the page and every draft on it.
        toast.error("Could not save. Check your connection and try again.");
        return;
      }
      if (!r.ok) toast.error(r.error);
      else {
        if (success) toast.success(success);
        after?.(r);
      }
    });
  }
  return { pending, run };
}
