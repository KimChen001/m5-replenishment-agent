"use client";

import clsx from "clsx";
import { Loader2, X } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { BrandIcon, type Tone } from "./brand-icon";

// Content icons use the team's two-tone Figma set; UI chrome (menus, arrows, buttons) keeps thin line icons.
export function KindIcon({ name, size = 22, tone = "green", className }: { name: string; size?: number; tone?: Tone; className?: string }) {
  return <BrandIcon name={name} size={size} tone={tone} className={clsx("shrink-0", className)} />;
}

export function IconTile({ name, size = 40, tone = "green" }: { name: string; size?: number; tone?: Tone }) {
  return (
    <div className={clsx("rounded-xl grid place-items-center shrink-0", tone === "amber" ? "bg-warn-50" : tone === "blue" ? "bg-info-50" : tone === "red" ? "bg-risk-50" : "bg-brand-50")}
      style={{ width: size, height: size }}>
      <BrandIcon name={name} size={Math.round(size * 0.66)} tone={tone} />
    </div>
  );
}

export function Button({
  variant = "secondary", size = "md", loading, className, children, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "soft" | "dark"; size?: "sm" | "md"; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:opacity-50",
        size === "sm" ? "text-[12.5px] px-3 py-1.5" : "text-[13.5px] px-3.5 py-2",
        variant === "primary" && "bg-brand-600 text-white hover:bg-brand-700",
        variant === "secondary" && "border border-line bg-white hover:bg-canvas",
        variant === "ghost" && "text-mute hover:text-ink hover:bg-canvas",
        variant === "soft" && "border border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100",
        variant === "dark" && "bg-ink text-white hover:opacity-90",
        className,
      )}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  );
}

const PILL: Record<string, string> = {
  green: "bg-brand-50 text-brand-700", amber: "bg-warn-50 text-warn-700", red: "bg-risk-50 text-risk-700",
  blue: "bg-info-50 text-info-700", gray: "bg-canvas text-mute",
};

export function Pill({ tone = "gray", children, className }: { tone?: keyof typeof PILL; children: ReactNode; className?: string }) {
  return <span className={clsx("inline-flex items-center gap-1 text-[11.5px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap", PILL[tone], className)}>{children}</span>;
}

export const STATUS_TONE: Record<string, keyof typeof PILL> = {
  draft: "amber", returned: "amber", pending_manager: "blue", approved_waiting: "blue", sent: "green",
  rejected: "gray", send_failed: "red", CRITICAL: "red", REORDER: "amber", OK: "green", OVERSTOCK: "blue", "NO DATA": "gray",
};
export const STOCK_LABEL: Record<string, string> = {
  CRITICAL: "Will run out", REORDER: "Below safety stock", OK: "Healthy", OVERSTOCK: "Overstocked", "NO DATA": "No forecast",
};
export const STOCK_COLOR: Record<string, string> = {
  CRITICAL: "#e5484d", REORDER: "#f5a524", OK: "#18a55a", OVERSTOCK: "#7c9cf0", "NO DATA": "#c9d1cc",
};

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={clsx("rounded-2xl bg-white border border-line", className)}>{children}</div>;
}

export function Stat({ value, label, note, tone, icon }: { value: ReactNode; label: string; note?: ReactNode; tone?: "green" | "red"; icon?: string }) {
  return (
    <Card className="px-4 py-3.5 flex items-start gap-3">
      <div className="flex-1 min-w-0">
        <div className="text-[12.5px] text-mute">{label}</div>
        <div className="text-[26px] font-semibold mt-0.5 leading-tight">{value}</div>
        {note && <div className={clsx("text-[12px] mt-0.5", tone === "green" ? "text-brand-600" : tone === "red" ? "text-risk-700" : "text-mute")}>{note}</div>}
      </div>
      {icon && <IconTile name={icon} size={42} tone={tone === "red" ? "red" : "green"} />}
    </Card>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return <div className="flex items-center gap-2 text-[13px] text-mute py-8 justify-center"><Loader2 className="size-4 animate-spin" />{label}</div>;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-ink/30 flex items-center justify-center p-6" onClick={onClose}>
      <div className={clsx("bg-white rounded-2xl shadow-xl w-full max-h-[85vh] overflow-y-auto", wide ? "max-w-3xl" : "max-w-lg")} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-line">
          <div className="font-semibold">{title}</div>
          <button onClick={onClose} className="text-mute hover:text-ink" aria-label="Close"><X className="size-4" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function AgentAvatar() {
  return (
    <div className="size-8 shrink-0 rounded-xl bg-brand-500 grid place-items-center text-white">
      <svg viewBox="0 0 24 24" className="size-[17px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9.9 2.6 11 6.4a2 2 0 0 0 1.4 1.4l3.8 1.1-3.8 1.1A2 2 0 0 0 11 11.4L9.9 15.2 8.8 11.4a2 2 0 0 0-1.4-1.4L3.6 8.9l3.8-1.1a2 2 0 0 0 1.4-1.4Z" />
        <path d="M18 13.5 18.6 15.4a1.2 1.2 0 0 0 .9.9l1.9.6-1.9.6a1.2 1.2 0 0 0-.9.9L18 20.3l-.6-1.9a1.2 1.2 0 0 0-.9-.9l-1.9-.6 1.9-.6a1.2 1.2 0 0 0 .9-.9Z" />
      </svg>
    </div>
  );
}
