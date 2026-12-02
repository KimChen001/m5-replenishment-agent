"use client";

import clsx from "clsx";
import { ArrowLeftRight, Database, House, Inbox, LogOut, Settings2, Upload, Workflow } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import useSWR from "swr";
import { fetcher, getToken, post, setToken, switchTo, TOKEN_KEY, type DemoAccount, type Me } from "@/lib/api";
import { Mark } from "./ui";

const NAV = [
  { href: "/", label: "Home", icon: House },
  { href: "/inbox", label: "Inbox", icon: Inbox, badge: true },
  { href: "/data", label: "Data", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings2 },
];
const ROLE: Record<string, string> = { operator: "Operator", line_manager: "Line manager", admin: "Admin" };
/** Home listens for this to open its upload window (the phone top bar has the upload button). */
export const UPLOAD_EVENT = "replenish:upload";
const UPLOAD_FLAG = "replenish_open_upload";

const subscribe = (f: () => void) => {
  const h = (e: StorageEvent) => { if (e.key === TOKEN_KEY) f(); };
  window.addEventListener("storage", h);
  return () => window.removeEventListener("storage", h);
};
const firstName = (s?: string) => (s ?? "").split(" (")[0].split(" ")[0];

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  // The frame renders on the server too (instant navigation); signed-out visitors are sent to /login in the browser.
  const ready = useSyncExternalStore(subscribe, () => !!getToken(), () => false);
  useEffect(() => {
    if (!getToken()) router.replace("/login");
  }, [router]);
  const { data: me } = useSWR<Me>(ready ? "/me" : null, fetcher, { refreshInterval: 30000 });
  const canRun = !!me && me.user.role !== "line_manager";

  function openUpload() {
    if (path === "/") window.dispatchEvent(new Event(UPLOAD_EVENT));
    else {
      try { sessionStorage.setItem(UPLOAD_FLAG, "1"); } catch {}
      router.push("/");
    }
  }

  const isOn = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const badge = !!me?.needs_you && (
    <span aria-label={`${me.needs_you} need you`}
      className="min-w-5 h-4 px-1 rounded-full bg-ink text-on-ink text-12 leading-4 font-medium text-center tabular-nums">{me.needs_you}</span>
  );

  return (
    <div className="h-dvh flex flex-col md:flex-row bg-page">
      {/* phones: a top bar and a tab bar instead of the rail */}
      <header className="md:hidden flex items-center gap-3 h-14 px-4 shrink-0 bg-page border-b border-line">
        <Link href="/" aria-label="Replenish"><Mark size={28} /></Link>
        <b className="text-16 font-semibold">Replenish</b>
        {canRun && (
          <button onClick={openUpload} aria-label="Upload this week's Excel" title="Upload this week's Excel"
            className="ml-auto size-10 rounded-ctl grid place-items-center text-ink-2 hover:bg-subtle">
            <Upload className="size-5" strokeWidth={1.75} />
          </button>
        )}
        <Account me={me} side="down" className={canRun ? "" : "ml-auto"} />
      </header>

      <aside className="hidden md:flex w-[72px] shrink-0 flex-col items-center py-4 bg-rail border-r border-line z-30" aria-label="Main">
        <Link href="/" aria-label="Replenish" title="Replenish · replenishment agent" className="mb-6"><Mark size={32} /></Link>
        <nav className="flex flex-col gap-1">
          {NAV.map(({ href, label, icon: I, badge: hasBadge }) => {
            const on = isOn(href);
            return (
              <Link key={href} href={href} aria-current={on ? "page" : undefined}
                className={clsx("relative size-14 rounded-ctl flex flex-col items-center justify-center gap-1 text-12 font-medium transition-colors",
                  on ? "bg-rail-on text-ink" : "text-ink-3 hover:bg-rail-hover hover:text-ink")}>
                <I className="size-5" strokeWidth={1.75} />{label}
                {hasBadge && badge && <span className={clsx("absolute top-1 left-8 rounded-full ring-2", on ? "ring-rail-on" : "ring-rail")}>{badge}</span>}
              </Link>
            );
          })}
        </nav>
        <Account me={me} side="right" className="mt-auto" />
      </aside>

      <main className="flex-1 min-h-0 min-w-0 relative">{children}</main>

      <nav className="md:hidden grid grid-cols-4 h-16 shrink-0 bg-page border-t border-line" aria-label="Main">
        {NAV.map(({ href, label, icon: I, badge: hasBadge }) => (
          <Link key={href} href={href} aria-current={isOn(href) ? "page" : undefined}
            className={clsx("relative flex flex-col items-center justify-center gap-1 text-12 font-medium", isOn(href) ? "text-ink" : "text-ink-3")}>
            <I className="size-5" strokeWidth={1.75} />{label}
            {hasBadge && badge && <span className="absolute top-2 left-[calc(50%+4px)] rounded-full ring-2 ring-page">{badge}</span>}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** The avatar and its menu: who is signed in, the demo role switch, how the agent ran, its status, sign out. */
function Account({ me, side, className }: { me?: Me; side: "right" | "down"; className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { data: demo } = useSWR<DemoAccount[]>(me ? "/demo/accounts" : null, fetcher);
  const others = (demo ?? []).filter((a) => a.username !== me?.user.username);
  const name = me?.user.display_name.split(" (")[0] ?? "";
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const item = "flex items-center gap-2 w-full h-8 px-2 rounded-ctl text-14 text-ink-2 hover:bg-subtle hover:text-ink text-left";
  return (
    <div ref={box} className={clsx("relative", className)}>
      <button onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}
        aria-label={me ? `${name}, ${ROLE[me.user.role] ?? ""}: account menu` : "Account menu"}
        className={clsx("size-8 rounded-full bg-avatar text-ink grid place-items-center text-12 font-semibold transition-shadow",
          open ? "ring-4 ring-rail-on" : "hover:ring-4 hover:ring-rail-on")}>
        {name.slice(0, 1)}
      </button>
      {open && (
        <div role="menu" className={clsx("absolute z-40 w-[248px] p-2 rounded-panel bg-surface shadow-pop ring-1 ring-line animate-fade-in",
          side === "right" ? "left-11 bottom-0" : "right-0 top-11")}>
          <div className="px-2 pt-2 pb-3 mb-1 border-b border-line">
            <div className="text-14 font-medium">{name}</div>
            <div className="text-12 text-ink-3">{ROLE[me?.user.role ?? ""] ?? ""}</div>
          </div>
          {!!others.length && (
            <>
              <div className="px-2 pt-2 pb-1 text-12 font-medium text-ink-3">Demo accounts</div>
              {others.map((a) => (
                <button key={a.username} role="menuitem" className={item} onClick={() => switchTo(a.username)}>
                  <ArrowLeftRight className="size-4" strokeWidth={1.75} />Switch to {firstName(a.display_name)}
                </button>
              ))}
              <hr className="my-1 border-line" />
            </>
          )}
          <Link href="/runs" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <Workflow className="size-4" strokeWidth={1.75} />How it ran
          </Link>
          {me && (
            <Link href="/settings" onClick={() => setOpen(false)} title={me.autonomy}
              className="block px-2 py-2 text-12 text-ink-3 hover:text-ink">
              <span className="flex items-center gap-2">
                <span className={clsx("size-1.5 rounded-full shrink-0", me.auto_enabled === false ? "bg-warn" : "bg-accent")} />
                {me.auto_enabled === false ? "Automatic sending off" : "Agent on"} · email {me.mail === "live" ? "live" : "test mode"}
              </span>
              {me.llm_status && me.llm_status !== "no key set" && (
                <span className="block mt-1 text-warn-ink">Language model off ({me.llm_status}): supplier replies are read by
                  simple rules and nothing they trigger goes out on its own.</span>
              )}
            </Link>
          )}
          <hr className="my-1 border-line" />
          <button role="menuitem" className={item} onClick={() => { setToken(null); router.replace("/login"); }}>
            <LogOut className="size-4" strokeWidth={1.75} />Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** True once, when another page asked Home to open the upload window. */
export function takeUploadFlag() {
  try {
    const v = sessionStorage.getItem(UPLOAD_FLAG);
    sessionStorage.removeItem(UPLOAD_FLAG);
    return v === "1";
  } catch {
    return false;
  }
}

export function useMe() {
  return useSWR<Me>("/me", fetcher);
}

/** First names of the demo people, for sentences like "Max signs after you" (falls back to the role). */
export function usePeople() {
  const { data } = useSWR<DemoAccount[]>("/demo/accounts", fetcher);
  const by = (role: string) => firstName((data ?? []).find((a) => a.role === role)?.display_name);
  return { operator: by("operator") || "the operator", manager: by("line_manager") || "the line manager" };
}

export { post };
