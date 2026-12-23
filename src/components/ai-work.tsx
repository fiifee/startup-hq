"use client";

import { useState } from "react";
import Link from "next/link";
import { Bot, Check, CornerUpLeft, X } from "lucide-react";
import { offerToAIAction, releaseWorkAction, reviewWorkAction, saveAiPlanAction } from "@/app/actions";
import { shortName } from "@/lib/names";
import { MODELS, modelOf, PLANS, SIZES } from "@/lib/ai-budget";
import type { Founder } from "./people";
import { btnPrimarySm, btnSecondarySm, btnSmall, inputCls, selectCls } from "./ui";
import { useAction } from "./use-action";

type Offer = { size: string; forId: string | null; goal: string; model: string };

/** "Give to AI": how big, the finish line, which model and whose AI. Nothing is queued until it is sent. */
export function GiveToAI({ taskRef, offer, approved, seen, founders, facts }: { taskRef: string; offer: Offer; approved: boolean; seen: string; founders: Founder[]; facts: Record<string, { cost: string; costFor: Record<string, string>; room: string[] }> }) {
  const { pending, run } = useAction();
  const [size, setSize] = useState(offer.size);
  const [goal, setGoal] = useState(offer.goal);
  const [model, setModel] = useState(offer.model);
  const [who, setWho] = useState(offer.forId ?? "");
  const changed = size !== offer.size || goal !== offer.goal || model !== offer.model || who !== (offer.forId ?? "");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => offerToAIAction(taskRef, size, who, seen, goal, model), size ? "In the AI queue" : "Taken out of the AI queue");
      }}
      className="space-y-2 text-sm"
    >
      <label className="flex items-center gap-2 max-w-full">
        <span className="shrink-0 inline-flex items-center gap-1.5">
          <Bot className="w-4 h-4 text-ink-3" aria-hidden /> Give to AI
        </span>
        <select value={size} onChange={(e) => setSize(e.target.value)} className={`${selectCls} h-8 min-w-0`}>
          <option value="">No</option>
          {Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}: {v.hint}</option>)}
        </select>
      </label>
      {size && (
        <>
          <textarea
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            required
            minLength={20}
            rows={2}
            aria-label="Done when"
            placeholder="Done when … (something the AI and you can check, e.g. “three options are listed with price and one pick”)"
            className={`${inputCls} w-full py-1.5`}
          />
          <div className="flex flex-wrap items-center gap-2">
            <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model" className={`${selectCls} h-8`}>
              <option value="">{MODELS[modelOf("", size)].label} (by size)</option>
              {Object.entries(MODELS).map(([k, v]) => <option key={k} value={k}>{v.label}: {v.hint}</option>)}
            </select>
            <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Whose AI" className={`${selectCls} h-8`}>
              <option value="">Anyone&apos;s AI</option>
              {founders.map((u) => <option key={u.id} value={u.id}>{shortName(u, founders)}&apos;s AI</option>)}
            </select>
          </div>
          {facts[size] && (
            <p className="text-xs text-ink-3">
              {(who && facts[size].costFor[who]) || facts[size].cost}
              {modelOf(model, size) !== "standard" && ` (×${MODELS[modelOf(model, size)].weight} for the ${MODELS[modelOf(model, size)].label.toLowerCase()})`}
              {facts[size].room.length > 0 && <span className="text-ok"> · room right now: {facts[size].room.join(", ")}</span>}
            </p>
          )}
        </>
      )}
      {(changed || (size && !approved)) && (
        <button disabled={pending} className={btnPrimarySm}>
          <Check className="w-3.5 h-3.5" aria-hidden /> {!size ? "Take out of the queue" : !changed ? "OK for AI" : "Put in the queue"}
        </button>
      )}
    </form>
  );
}

/** Accept a result, or send it back with what is missing. */
export function ReviewButtons({ taskRef }: { taskRef: string }) {
  const { pending, run } = useAction();
  const [note, setNote] = useState("");
  const [back, setBack] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button disabled={pending} onClick={() => run(() => reviewWorkAction(taskRef, true, ""), "Accepted")} className={btnPrimarySm}>
        <Check className="w-3.5 h-3.5" aria-hidden /> Accept
      </button>
      {back ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => reviewWorkAction(taskRef, false, note), "Sent back to the queue");
          }}
          className="flex flex-1 min-w-[220px] gap-2"
        >
          <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="What is missing?" aria-label="What is missing" className={`${inputCls} h-8 flex-1`} />
          <button disabled={pending || !note.trim()} className={btnSecondarySm}>Send back</button>
        </form>
      ) : (
        <button onClick={() => setBack(true)} className={btnSecondarySm}>
          <CornerUpLeft className="w-3.5 h-3.5" aria-hidden /> Send back
        </button>
      )}
    </div>
  );
}

export function QueueActions({ taskRef, running, approved }: { taskRef: string; running: boolean; approved: boolean }) {
  const { pending, run } = useAction();
  return (
    <span className="flex items-center gap-1 shrink-0">
      {/* The OK is given on the task itself, next to the text being approved. */}
      {!approved && <Link href={`/tasks/${taskRef}`} className={btnPrimarySm}>Review</Link>}
      {running && <button disabled={pending} onClick={() => run(() => releaseWorkAction(taskRef), "Freed")} className={btnSmall}>Free it</button>}
      <button disabled={pending} onClick={() => run(() => offerToAIAction(taskRef, "", "", ""), "Taken out of the AI queue")} aria-label={`Take ${taskRef} out of the AI queue`} title="Take out of the AI queue" className="p-1.5 rounded text-ink-3 hover:text-ink hover:bg-sunken">
        <X className="w-4 h-4" />
      </button>
    </span>
  );
}

export function PlanForm({ plan, keep }: { plan: string; keep: number }) {
  const { pending, run } = useAction();
  const [p, setP] = useState(plan);
  const [k, setK] = useState(String(keep));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveAiPlanAction(p, Number(k)), "Saved");
      }}
      className="flex flex-wrap items-center gap-2 text-sm"
    >
      <label className="flex items-center gap-2">
        Your plan
        <select value={p} onChange={(e) => setP(e.target.value)} className={`${selectCls} h-8`}>
          {Object.entries(PLANS).map(([id, v]) => <option key={id} value={id}>{v.label}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2">
        Keep for yourself
        <input type="number" min={0} max={100} value={k} onChange={(e) => setK(e.target.value)} className={`${inputCls} h-8 w-20`} />
        %
      </label>
      <button disabled={pending || (p === plan && k === String(keep))} className={btnSecondarySm}>Save</button>
    </form>
  );
}
