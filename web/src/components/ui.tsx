"use client";

import clsx from "clsx";
import { ArrowLeftRight, Loader2, Mail, Package, Reply, X, type LucideIcon } from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { BrandIcon, type Tone } from "./brand-icon";
import { BRAND_ICONS } from "./brand-icons";

// ---------- one formatting module: "Tue Dec 1", thousands separators, whole dollars, a real minus sign ----------
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const NB = " ";
const asDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const fmt = {
  day: (iso?: string | null) => {
    if (!iso) return "–";
    const t = asDate(iso);
    return `${WD[t.getUTCDay()]}${NB}${MON[t.getUTCMonth()]}${NB}${t.getUTCDate()}`;
  },
  short: (iso: string) => { const t = asDate(iso); return `${MON[t.getUTCMonth()]}${NB}${t.getUTCDate()}`; },
  long: (iso: string) => { const t = asDate(iso); return `${MON[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`; },
  n0: (x: number) => Math.round(x).toLocaleString("en-US"),
  n1: (x: number) => (Math.round(x * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  n2: (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  usd: (x: number | null | undefined, d = 0) =>
    x == null ? "–" : "$" + Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }),
  pct: (x: number | null | undefined) => (x == null ? "–" : `${Math.round(x * 100)}%`),
  time: (s: string) => {
    const [h, m] = s.slice(11, 16).split(":").map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${NB}${h < 12 ? "AM" : "PM"}`;
  },
  days: (x: number | null | undefined) => (x == null ? "–" : x < 100 ? (Math.round(x * 10) / 10).toFixed(1) : String(Math.round(x))),
  minus: "−",
};
export const plural = (n: number, one: string, many = `${one}s`) => `${fmt.n0(n)} ${n === 1 ? one : many}`;

// thousands separators inside backend sentences ("Move 1594 units" -> "Move 1,594 units"); codes, ISO dates and PO ids untouched
export const sepNum = (s: string) => String(s).replace(/(?<![\w\-.$,])(\d{4,})(?![\w\-.,])/g, (m) => Number(m).toLocaleString("en-US"));
const keepDates = (s: string) =>
  s.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/g, `$1${NB}$2${NB}$3`);
const CODE = /\b([A-Z]+_\d_\d{3}|(?:CA|TX|WI)_\d|PO-\d{8}-[A-Z0-9-]+)\b/;
const NUMS = /(\$[\d,]+(?:\.\d+)?|\b\d[\d,]*(?= (?:units|spare units)))/;

/** A backend sentence as rich text. code: item, store and PO codes in mono (rows and tables only);
 *  nums: quantities and dollars in ink. */
export function rich(text: string, { code = false, nums = false, b = "font-semibold" } = {}): ReactNode[] {
  return keepDates(sepNum(text)).split(CODE).flatMap((p, i) => {
    if (i % 2) return code ? [<span key={i} className="code">{p}</span>] : [p];
    if (!nums) return [p];
    return p.split(NUMS).map((q, j) => (j % 2 ? <b key={`${i}-${j}`} className={clsx(b, "text-ink")}>{q}</b> : q));
  });
}

// ---------- marks ----------
/** The Replenish mark: the team's truck in one tone on the one dark tile. */
export function Mark({ size = 32, className }: { size?: number; className?: string }) {
  const paths = BRAND_ICONS.truck;
  const fill = { d: "var(--color-on-ink)", l: "var(--color-on-ink)", w: "var(--color-logo)" };
  return (
    <span className={clsx("grid place-items-center rounded-ctl bg-logo shrink-0", className)} style={{ width: size, height: size }}>
      <svg viewBox="40 40 432 432" width={Math.round(size * 0.62)} height={Math.round(size * 0.62)} aria-hidden="true">
        {paths.map(([t, d], i) => <path key={i} d={d} fill={fill[t]} />)}
      </svg>
    </span>
  );
}

export type DotTone = "risk" | "warn" | "over" | "ok" | "on";
export function Dot({ tone, className }: { tone: DotTone; className?: string }) {
  return (
    <span aria-hidden="true" className={clsx("inline-block size-1.5 rounded-full shrink-0",
      tone === "risk" ? "bg-risk" : tone === "warn" ? "bg-warn" : tone === "over" ? "bg-over" : tone === "ok" ? "bg-ok" : tone === "on" ? "bg-accent" : "ring-1 ring-inset ring-line-strong",
      className)} />
  );
}

/** What an email or a plan line is, in one colour and icon everywhere: green for a store move, violet for a supplier order
    (the two pass the colour-blind check, ΔE 23), grey for the rest. tile: icon square; tag: small label; bar: row stripe; soft: group band. */
export const KIND: Record<"move" | "order" | "reply" | "other", { icon: LucideIcon; tile: string; tag: string; bar: string; soft: string }> = {
  move: { icon: ArrowLeftRight, tile: "bg-[#dcefe4] text-[#1f6e4c]", tag: "bg-[#e6f3eb] text-[#1f6e4c]", bar: "bg-[#2f8a63]", soft: "bg-[#f2f8f4]" },
  order: { icon: Package, tile: "bg-[#e7e1fb] text-[#5136c4]", tag: "bg-[#efebfc] text-[#5136c4]", bar: "bg-[#6a4ce2]", soft: "bg-[#f6f4fe]" },
  reply: { icon: Reply, tile: "bg-[#e9eae5] text-ink-2", tag: "bg-subtle text-ink-2", bar: "bg-ink-4", soft: "bg-subtle" },
  other: { icon: Mail, tile: "bg-[#e9eae5] text-ink-2", tag: "bg-subtle text-ink-2", bar: "bg-line-strong", soft: "bg-subtle" },
};

/** A workflow state: grey words with a small dashed ring. Only problems get colour. */
export function StateTag({ label, className }: { label: string; className?: string }) {
  return (
    <span className={clsx("inline-flex items-center gap-1 text-12 text-ink-3 whitespace-nowrap", className)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
        <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.1 1.62" />
      </svg>
      <span>{label}</span>
    </span>
  );
}

// Content icons use the team's two-tone set, drawn neutral; UI chrome (menus, arrows, buttons) keeps thin line icons.
export function KindIcon({ name, size = 22, className }: { name: string; size?: number; tone?: Tone; className?: string }) {
  return <BrandIcon name={name} size={size} tone="muted" className={clsx("shrink-0", className)} />;
}

export function IconTile({ name, size = 40 }: { name: string; size?: number; tone?: Tone }) {
  return (
    <div className="rounded-panel grid place-items-center shrink-0 bg-subtle border border-line" style={{ width: size, height: size }}>
      <BrandIcon name={name} size={Math.round(size * 0.6)} tone="muted" />
    </div>
  );
}

// ---------- controls ----------
export type ButtonVariant = "primary" | "secondary" | "strong" | "ghost" | "soft" | "dark" | "confirm";
export function Button({
  variant = "secondary", size = "md", loading, className, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md" | "lg"; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={clsx(
        "inline-flex items-center justify-center shrink-0 rounded-ctl font-medium whitespace-nowrap transition-colors",
        "disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:shrink-0",
        size === "sm" ? "h-7 px-3 gap-1 text-12" : size === "lg" ? "h-9 px-4 gap-2 text-14" : "h-8 px-3 gap-2 text-14",
        variant === "primary" && "bg-accent text-on-accent shadow-ctl hover:bg-accent-hover",
        (variant === "secondary" || variant === "soft") && "bg-surface text-ink shadow-ctl ring-1 ring-inset ring-line-strong hover:bg-subtle",
        variant === "strong" && "bg-surface text-ink shadow-ctl ring-1 ring-inset ring-ink hover:bg-subtle",
        (variant === "dark" || variant === "confirm") && "bg-ink text-on-ink hover:bg-ink/90",
        variant === "ghost" && "text-ink-2 hover:bg-subtle hover:text-ink",
        className,
      )}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}

// Pills are for counts and exceptions only; workflow states are grey.
const PILL: Record<string, string> = {
  green: "bg-accent-soft text-accent-ink", amber: "bg-warn-soft text-warn-ink", red: "bg-risk-soft text-risk-ink",
  blue: "bg-subtle text-ink-2 ring-1 ring-inset ring-line", gray: "bg-subtle text-ink-2 ring-1 ring-inset ring-line",
};

export function Pill({ tone = "gray", children, className }: { tone?: keyof typeof PILL; children: ReactNode; className?: string }) {
  return <span className={clsx("inline-flex items-center gap-1 h-5 px-2 rounded-full text-12 font-medium whitespace-nowrap", PILL[tone], className)}>{children}</span>;
}

export const STATUS_TONE: Record<string, keyof typeof PILL> = {
  draft: "gray", returned: "amber", pending_manager: "gray", approved_waiting: "gray", sent: "gray",
  rejected: "gray", send_failed: "red", CRITICAL: "red", REORDER: "amber", OK: "gray", OVERSTOCK: "blue", "NO DATA": "gray",
};
export const STOCK_LABEL: Record<string, string> = {
  CRITICAL: "Will run out", REORDER: "Below safety stock", OK: "Healthy", OVERSTOCK: "Overstocked", "NO DATA": "No forecast",
};
export const STOCK_COLOR: Record<string, string> = {
  CRITICAL: "#dc3c3d", REORDER: "#ec9a1c", OK: "#8e938d", OVERSTOCK: "#4f7fd6", "NO DATA": "#d6d7d1",
};

/** The one level of container: a flat panel with a hairline. */
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={clsx("rounded-panel bg-surface border border-line", className)}>{children}</div>;
}

export function Stat({ value, label, note, tone }: { value: ReactNode; label: string; note?: ReactNode; tone?: "green" | "red"; icon?: string }) {
  return (
    <Card className="px-4 py-3">
      <div className="text-12 font-medium text-ink-3">{label}</div>
      <div className="text-20 font-semibold mt-1 tracking-[-0.01em]">{value}</div>
      {note && <div className={clsx("text-12 mt-1", tone === "green" ? "text-accent-ink" : tone === "red" ? "text-risk-ink" : "text-ink-3")}>{note}</div>}
    </Card>
  );
}

/** Quiet text tabs with a grey count and an ink underline (Inbox, Data). */
export function Tabs<K extends string>({ tabs, on, onChange, label, className }: {
  tabs: { key: K; label: string; n?: number | null; tone?: "risk" }[]; on: K; onChange: (k: K) => void; label?: string; className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={clsx("flex gap-6 border-b border-line overflow-x-auto no-scrollbar [scrollbar-width:none]", className)}>
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={on === t.key} onClick={() => onChange(t.key)}
          className={clsx("relative shrink-0 inline-flex items-center gap-2 h-10 text-14 font-medium whitespace-nowrap transition-colors",
            on === t.key ? "text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-ink" : "text-ink-3 hover:text-ink")}>
          {t.label}
          {t.n != null && <span className={clsx("font-normal tabular-nums", t.tone === "risk" ? "text-risk-ink" : "text-ink-3")}>{fmt.n0(t.n)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return <div className="flex items-center gap-2 text-14 text-ink-3 py-8 justify-center"><Loader2 className="size-4 animate-spin" />{label}</div>;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-ink/25 flex items-center justify-center p-4 md:p-6 animate-fade-in" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={clsx("bg-surface rounded-panel shadow-pop ring-1 ring-line w-full max-h-[88vh] overflow-y-auto thin-scroll", wide ? "max-w-3xl" : "max-w-xl")}
        onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 bg-surface flex items-center justify-between gap-4 px-6 h-14 border-b border-line">
          <div className="text-16 font-semibold">{title}</div>
          <button onClick={onClose} className="size-7 rounded-ctl grid place-items-center text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Close"><X className="size-4" /></button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}
