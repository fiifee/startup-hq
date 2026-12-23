"use client";

import { useFormStatus } from "react-dom";

/** A form's submit button that cannot be pressed twice while the form is being saved. */
export function SubmitButton({ className, children }: { className: string; children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <button disabled={pending} className={className}>{children}</button>;
}
