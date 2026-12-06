"use client";

import { Printer } from "lucide-react";
import { btnSecondarySm } from "@/components/ui";

export function PrintButton() {
  return (
    <button onClick={() => window.print()} className={btnSecondarySm}>
      <Printer className="w-4 h-4" aria-hidden /> Print
    </button>
  );
}
