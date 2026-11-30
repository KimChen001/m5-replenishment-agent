"use client";

import clsx from "clsx";
import { ChevronDown, ChevronRight, Database, House, Inbox, LogOut, Settings2, Workflow } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import useSWR from "swr";
import { fetcher, getToken, post, setToken, switchTo, type DemoAccount, type Me } from "@/lib/api";
import { BrandIcon } from "./brand-icon";

const NAV = [
  { href: "/", label: "Home", icon: House },
  { href: "/inbox", label: "Inbox", icon: Inbox, badge: true },
  { href: "/data", label: "Data", icon: Database },
  { href: "/settings", label: "Settings", icon: Settings2 },
];
// for explaining and digging in; not needed day to day
const ADVANCED = [
  { href: "/runs", label: "How it ran", icon: Workflow },
];
const ROLE: Record<string, string> = { operator: "Operator", line_manager: "Line manager", admin: "Admin" };

export function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!getToken()) router.replace("/login");
    else setReady(true);
  }, [router]);
  // The frame renders on the server too (instant navigation); signed-out visitors are sent to /login in the browser.
  const { data: me } = useSWR<Me>(ready ? "/me" : null, fetcher, { refreshInterval: 30000 });
  const name = me?.user.display_name.split(" (")[0] ?? "";
  const { data: demo } = useSWR<DemoAccount[]>(ready ? "/demo/accounts" : null, fetcher);
  const others = (demo ?? []).filter((a) => a.username !== me?.user.username);
  const inAdvanced = ADVANCED.some((a) => path.startsWith(a.href));
  const [adv, setAdv] = useState(false);
  const showAdv = adv || inAdvanced;

  return (
    <div className="flex flex-col md:flex-row h-screen">
      {/* phones: one row of the same four places instead of the sidebar */}
      <header className="md:hidden flex items-center gap-1 px-3 h-14 shrink-0 bg-white border-b border-line">
        <div className="size-8 rounded-lg bg-brand-600 grid place-items-center shrink-0"><BrandIcon name="truck" size={22} tone="white" /></div>
        <nav className="flex flex-1 justify-around text-[11px] font-medium">
          {NAV.map(({ href, label, icon: I, badge }) => {
            const on = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link key={href} href={href}
                className={clsx("relative flex flex-col items-center gap-0.5 px-2 py-1 rounded-lg", on ? "text-brand-700" : "text-mute")}>
                <I className={clsx("size-[18px]", on && "text-brand-600")} strokeWidth={1.8} />{label}
                {badge && !!me?.needs_you && (
                  <span className="absolute -top-1 right-0 text-[10px] font-semibold bg-brand-500 text-white rounded-full px-1.5">{me.needs_you}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <button aria-label="Sign out" title="Sign out" className="text-mute hover:text-ink p-1.5"
          onClick={() => { setToken(null); router.replace("/login"); }}>
          <LogOut className="size-4" />
        </button>
      </header>
      <aside className="hidden md:flex w-[232px] shrink-0 bg-white border-r border-line flex-col px-4 py-5">
        <div className="flex items-center gap-2.5 px-2 mb-8">
          <div className="size-9 rounded-xl bg-brand-600 grid place-items-center"><BrandIcon name="truck" size={26} tone="white" /></div>
          <div className="leading-tight">
            <div className="font-semibold text-[15px]">Replenish</div>
            <div className="text-[11px] text-mute">Replenishment agent</div>
          </div>
        </div>
        <nav className="flex flex-col gap-1 text-[14px] font-medium">
          {NAV.map(({ href, label, icon: I, badge }) => {
            const on = href === "/" ? path === "/" : path.startsWith(href);
            return (
              <Link key={href} href={href}
                className={clsx("flex items-center gap-3 px-3 py-2 rounded-lg transition",
                  on ? "bg-brand-50 text-brand-700" : "text-mute hover:bg-canvas hover:text-ink")}>
                <I className={clsx("size-[18px]", on && "text-brand-600")} strokeWidth={1.8} />
                {label}
                {badge && !!me?.needs_you && (
                  <span className="ml-auto text-[11px] font-semibold bg-brand-500 text-white rounded-full px-2 py-0.5">{me.needs_you}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <button onClick={() => setAdv(!showAdv)}
          className="mt-8 px-3 text-[11px] font-semibold text-mute uppercase tracking-wider flex items-center gap-1.5 hover:text-ink">
          {showAdv ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}Advanced
        </button>
        {showAdv && (
          <nav className="flex flex-col gap-0.5 mt-1.5 text-[13px]">
            {ADVANCED.map(({ href, label, icon: I }) => {
              const on = path.startsWith(href);
              return (
                <Link key={href} href={href}
                  className={clsx("flex items-center gap-3 px-3 py-1.5 rounded-lg", on ? "bg-brand-50 text-brand-700" : "text-mute hover:bg-canvas hover:text-ink")}>
                  <I className="size-4" strokeWidth={1.8} />{label}
                </Link>
              );
            })}
          </nav>
        )}
        <div className="mt-auto">
          {me && (
            <Link href="/settings" className="block px-3 mb-3 text-[12px] text-mute hover:text-ink" title={me.autonomy}>
              <span className="flex items-center gap-2">
                <span className={clsx("size-1.5 rounded-full", me.auto_enabled === false ? "bg-warn-700" : "bg-brand-500")} />
                {me.auto_enabled === false ? "Automatic sending off" : "Autopilot on"} · email {me.mail === "live" ? "live" : "test mode"}
              </span>
              {me.llm_status && me.llm_status !== "no key set" && (
                <span className="block mt-1 text-warn-700">Language model off ({me.llm_status}): supplier replies are read by
                  simple rules and nothing they trigger goes out on its own.</span>
              )}
            </Link>
          )}
          <div className="flex items-center gap-2.5 px-1">
            <div className="size-8 rounded-full bg-[#ffe6cc] text-[#8a4b00] grid place-items-center text-[13px] font-semibold">{name.slice(0, 1)}</div>
            <div className="leading-tight flex-1 min-w-0">
              <div className="text-[13px] font-medium truncate">{name}</div>
              <div className="text-[11px] text-mute">{ROLE[me?.user.role ?? ""] ?? ""}</div>
            </div>
            <button aria-label="Sign out" title="Sign out" className="text-mute hover:text-ink p-1"
              onClick={() => { setToken(null); router.replace("/login"); }}>
              <LogOut className="size-4" />
            </button>
          </div>
          {!!others.length && (
            <div className="px-1 mt-2 text-[11.5px] text-mute">
              Switch to{" "}
              {others.map((a, i) => (
                <span key={a.username}>{i > 0 && " · "}
                  <button className="text-brand-700 hover:underline" onClick={() => switchTo(a.username)}>
                    {a.display_name.split(" (")[0]}</button>
                </span>
              ))}
            </div>
          )}
        </div>
      </aside>
      <main className="flex-1 min-h-0 min-w-0 relative">{children}</main>
    </div>
  );
}

export function useMe() {
  return useSWR<Me>("/me", fetcher);
}

export { post };
