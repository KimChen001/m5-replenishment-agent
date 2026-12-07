"use client";

import clsx from "clsx";
import { Bot, Check, ChevronRight, Send } from "lucide-react";
import { Fragment } from "react";
import { fmt } from "./ui";

/** One link in the approval chain: who, what they do, and where it stands. */
export type ChainStep = {
  who: string; why: string; state: "done" | "now" | "next";
  kind?: "person" | "agent" | "send"; mark?: string; mine?: boolean; tone?: "risk";
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Who approves an email, in order, and who gets it. The same chain on the email and on the alert. */
export function chainFor(o: {
  status: string; needsManager: boolean; role?: string; me?: string; operator: string; manager: string; to: string;
  byAgent?: boolean; submittedBy?: string | null; approvedBy?: string | null; sentAt?: string | null; managerWhy?: string;
}): ChainStep[] {
  const st = o.status;
  if (st === "rejected" || st === "superseded") return [];
  const opMine = o.role === "operator", mgMine = o.role === "line_manager";
  const op = cap(o.operator), mg = cap(o.manager);
  const named = (u: string | null | undefined, name: string) => (u && u === o.me ? "You" : name);
  const recipient: ChainStep = st === "sent" ? { who: o.to, why: o.sentAt ? `Sent ${fmt.day(o.sentAt)}, ${fmt.time(o.sentAt)}` : "Sent", state: "done", kind: "send" }
    : st === "send_failed" ? { who: o.to, why: "Couldn't send", state: "next", kind: "send", tone: "risk" }
    : st === "approved_waiting" ? { who: o.to, why: "Goes out with its order", state: "next", kind: "send" }
    : { who: o.to, why: "Gets the email", state: "next", kind: "send" };
  if (o.byAgent) return [{ who: "The agent", why: "Under your rules, no person needed", state: "done", kind: "agent" }, recipient];
  const open = st === "draft" || st === "returned";
  const steps: ChainStep[] = [
    open ? { who: opMine ? "You" : op, mark: op[0], mine: opMine, state: "now",
      why: opMine ? (st === "returned" ? "Change it or reject it" : "Reviews and approves") : "Reviews it first" }
      : { who: named(o.submittedBy ?? o.approvedBy, op), mark: op[0], why: "Approved", state: "done" },
  ];
  if (o.needsManager) {
    steps.push(open ? { who: mgMine ? "You" : mg, mark: mg[0], mine: mgMine, why: o.managerWhy ?? "Signs off after that", state: "next" }
      : st === "pending_manager" ? { who: mgMine ? "You" : mg, mark: mg[0], mine: mgMine, why: mgMine ? "Signs off now" : "Signs off next", state: "now" }
      : { who: named(o.approvedBy, mg), mark: mg[0], why: "Signed off", state: "done" });
  }
  return [...steps, recipient];
}

function Avatar({ s, small }: { s: ChainStep; small?: boolean }) {
  const icon = small ? "size-3" : "size-3.5";
  return (
    <span aria-hidden="true" className={clsx("shrink-0 rounded-full grid place-items-center font-semibold",
      small ? "size-5 text-[10px]" : "size-8 text-12",
      s.state === "done" ? "bg-accent text-on-accent"
        : s.state === "now" ? "bg-accent-soft text-accent-ink ring-2 ring-accent"
        : s.tone === "risk" ? "bg-risk-soft text-risk-ink ring-1 ring-risk"
        : "bg-surface text-ink-3 ring-1 ring-inset ring-line-strong")}>
      {s.state === "done" ? <Check className={icon} strokeWidth={3} />
        : s.kind === "send" ? <Send className={icon} strokeWidth={2} />
        : s.kind === "agent" ? <Bot className={icon} strokeWidth={2} />
        : (s.mark ?? s.who[0]).toUpperCase()}
    </span>
  );
}

/** The chain as one row: green checks for what is done, the current step lifted, then what follows. Wraps when narrow. */
export function ApprovalChain({ steps, compact, className }: { steps: ChainStep[]; compact?: boolean; className?: string }) {
  if (!steps.length) return null;
  const label = steps.map((s) => `${s.who}: ${s.why}${s.state === "done" ? " (done)" : s.state === "now" ? " (now)" : ""}`).join(", then ");
  if (compact) {
    return (
      <ol aria-label={`Approval chain. ${label}`} className={clsx("flex flex-wrap items-center gap-x-1.5 gap-y-1", className)}>
        {steps.map((s, i) => (
          <Fragment key={i}>
            {i > 0 && <li aria-hidden="true" className="flex"><ChevronRight className={clsx("size-3.5 shrink-0", steps[i - 1].state === "done" ? "text-accent" : "text-ink-4")} strokeWidth={2.25} /></li>}
            <li title={s.why} className={clsx("inline-flex items-center gap-1.5 h-7 rounded-full pl-1 pr-2.5 text-12 font-medium whitespace-nowrap",
              s.state === "now" ? "bg-accent-soft text-accent-ink" : s.state === "done" ? "text-ink-2" : "text-ink-3")}>
              <Avatar s={s} small />{s.who}{s.state === "now" && s.mine && <span className="font-normal">· your turn</span>}
            </li>
          </Fragment>
        ))}
      </ol>
    );
  }
  return (
    <ol aria-label={`Approval chain. ${label}`} className={clsx("flex flex-wrap items-center gap-y-2", className)}>
      {steps.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <li aria-hidden="true" className={clsx("flex items-center mx-1.5 @max-[560px]:hidden", steps[i - 1].state === "done" ? "text-accent" : "text-line-strong")}>
              <span className="block w-5 h-[1.5px] bg-current rounded-full" /><ChevronRight className="size-3.5 -ml-1.5" strokeWidth={2.5} />
            </li>
          )}
          <li className={clsx("flex items-center gap-2.5 min-w-0 rounded-full py-1 pl-1 pr-4 @max-[560px]:basis-full",
            s.state === "now" && "bg-surface shadow-ctl ring-1 ring-accent/50")}>
            <Avatar s={s} />
            <span className="min-w-0">
              <span className={clsx("flex items-center gap-2 text-14 leading-5 font-medium whitespace-nowrap", s.state === "next" && "text-ink-2")}>
                {s.who}
                {s.state === "now" && <span className="inline-flex items-center h-4 px-1.5 rounded-full bg-accent text-on-accent text-[10px] font-semibold uppercase tracking-[0.04em]">{s.mine ? "Your turn" : "Now"}</span>}
              </span>
              <span className={clsx("block text-12 leading-4 whitespace-nowrap", s.tone === "risk" ? "text-risk-ink" : "text-ink-3")}>{s.why}</span>
            </span>
          </li>
        </Fragment>
      ))}
    </ol>
  );
}
