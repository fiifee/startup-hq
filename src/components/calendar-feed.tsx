"use client";

import { resetCalendarAction } from "@/app/actions";
import { CodeBlock } from "./settings";
import { btnSecondary } from "./ui";
import { useAction } from "./use-action";

export function CalendarFeed({ url }: { url: string }) {
  const { pending, run } = useAction();
  return (
    <div className="space-y-3">
      <CodeBlock code={url} />
      <ul className="text-sm space-y-1 list-disc pl-5">
        <li>Google Calendar: Other calendars → + → From URL. Google refreshes it every few hours.</li>
        <li>iPhone or Mac: Calendar → New calendar subscription.</li>
      </ul>
      <button
        type="button"
        disabled={pending}
        className={btnSecondary}
        onClick={() => confirm("Make a new address? Calendars using the old one stop updating.") && run(() => resetCalendarAction(), "New address made")}
      >
        New address
      </button>
    </div>
  );
}
