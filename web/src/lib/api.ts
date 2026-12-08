"use client";

// Small client for the FastAPI service. Requests go to /api/* on this origin (see next.config.ts rewrites).
export const TOKEN_KEY = "replenish_token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(isForm ? {} : { "Content-Type": "application/json" }),
      ...(init.headers ?? {}),
      Authorization: `Bearer ${getToken() ?? ""}`,
    },
  });
  if (res.status === 401 && path !== "/login") {
    setToken(null);
    if (typeof window !== "undefined" && window.location.pathname !== "/login") window.location.href = "/login";
    throw new Error("Sign in again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { detail?: string }).detail ?? `Request failed (${res.status})`);
  return data as T;
}

export const fetcher = <T,>(path: string) => api<T>(path);

// demo accounts one click away (only when the admin switched it on in Settings)
export type DemoAccount = { username: string; display_name: string; role: string };
export async function switchTo(username: string) {
  const r = await post<{ token: string }>("/demo/switch", { username });
  setToken(r.token);
  window.location.href = "/";                    // a full reload: every list refetches as the new person
}
export const post = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });
const DONE: Record<string, string> = { sent: "sent", pending_manager: "to the line manager", approved_waiting: "wait for their order" };

/** Approve several items with the status each was seen in. Items someone else just handled are skipped, not errors.
 *  Returns one line ("3 sent, 4 to the line manager, 1 already handled") and the errors that stopped an item. */
export async function approveMany(items: { id: number; status: string }[]): Promise<{ text: string; failed: string[] }> {
  const n: Record<string, number> = {};
  let handled = 0;
  const failed: string[] = [];
  for (const it of items) {
    try {
      const r = await post<{ status: string; label?: string }>(`/messages/${it.id}/approve`, { expect: it.status });
      const k = DONE[r.status] ?? (r.label ?? r.status).toLowerCase();
      n[k] = (n[k] ?? 0) + 1;
    } catch (e) {
      const m = (e as Error).message;
      if (m.startsWith("This just changed")) handled += 1;
      else failed.push(m);
    }
  }
  const parts = Object.entries(n).map(([k, v]) => `${v} ${k}`);
  if (handled) parts.push(`${handled} already handled`);
  if (failed.length) parts.push(`${failed.length} not sent: ${failed[0]}`);
  return { text: parts.join(", ") || "Nothing to approve", failed };
}

export const put = <T,>(path: string, body?: unknown) =>
  api<T>(path, { method: "PUT", body: JSON.stringify(body ?? {}) });

export const money = (x: number | null | undefined, digits = 0) =>
  x == null ? "–" : `$${Number(x).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}`;

export const ago = (ts?: string | null) => {
  if (!ts) return "";
  const s = (Date.now() - new Date(ts.replace(" ", "T")).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};

/** "just now" or "5m ago": for sentences, where ago() alone would read "just now ago". */
export const agoText = (ts?: string | null) => {
  const a = ago(ts);
  return !a || a === "just now" ? a : `${a} ago`;
};

// ---------- shapes returned by the API ----------
export type User = { username: string; display_name: string; role: "operator" | "line_manager" | "admin"; email?: string };
export type Me = { user: User; needs_you: number; autonomy: string; mail: string; llm: string | null;
  auto_enabled?: boolean; llm_status?: string | null };
export type Card = {
  id: number; run_id: number; kind: string; status: string; status_label?: string; needs_manager: boolean;
  value: string; icon: string; title: string; why: string; auto_reason?: string | null; updated_at?: string;
  by_agent?: boolean; to?: string; has_address?: boolean;
};
export type Step = Record<string, string | number | null>;
export type ToolStep = { tool: string; args: Record<string, unknown>; summary: string; ms: number };
export type ToolTable = { title: string; columns: string[]; rows: (string | number | null)[][] };
export type Proposal = { action: string; title: string; detail: string; value?: string; confirm: string; warning?: boolean; args: Record<string, unknown> };
export type ChatReply = { answer: string; steps: ToolStep[]; tables: ToolTable[]; proposals: Proposal[] };
export type Did = { icon: string; what: string; to: string; amount: string; rule: string; status: string };
export type PipeNode = { key: string; name: string; about: string; steps: number; ms: number; headline: string; status: string; auto?: number; hold?: number; live?: boolean };
export type Pipeline = { run_id: number; nodes: PipeNode[]; reply: PipeNode; chat: PipeNode;
  checkpoints: { operator: number; manager: number; sent: number; auto_sent: number; auto_waiting?: number } };

export async function download(path: string, filename: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken() ?? ""}` } });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}
export type Explain = { kind: string; steps: Step[]; facts: Record<string, unknown>; rule?: string | null; more?: number };

// ---------- Home ----------
/** The whole email an alert's action goes out in (GET /api/alerts, action.status). */
export type EmailRef = { id: number; status: string; label: string; kind?: string; title?: string; value?: string; lines?: number;
  needs_manager?: boolean };
export type AlertAction = { kind: "transfer" | "order" | "overstock" | "none"; text: string; po?: string | null; status: EmailRef | null };
export type StockStatus = "CRITICAL" | "REORDER" | "OVERSTOCK";
export type StockAlert = { item: string; store: string; status: StockStatus; alarm: string; actions: AlertAction[];
  dos: number | null; runs_out: string | null; exact: boolean; risk: number };
export type Alerts = { run: number | null; snapshot?: string; keep_days?: number; safety_days?: number; overstock_days?: number;
  counts: { run_out?: number; below_safety?: number; healthy?: number; overstock?: number; no_data?: number }; alerts: StockAlert[] };
export type AgentHome = {
  run: { id: number; snapshot: string; source: string; at: string } | null;
  summary?: { positions: number; critical: number; risk: number; risk_after?: number; covered?: number; pos: number; po_total: number;
    transfers: number; auto: number };
  plan?: { orders: number; order_value: string; transfers: number; transfer_saving?: string | null; notices: number; overstock: number;
    already_sent?: number };
  notes?: string[];
  outcome?: { auto: number; approved: number; needs: number; waiting: number; failed: number; by_people?: number; with_manager?: number };
  forecast?: { used: string; why: string; models: number; disagree: number } | null;
  dates?: { moved: number; file: string | null };
  auto_enabled?: boolean;
  pipeline?: Pipeline;
  inputs?: { inventory: number; items: number; suppliers: number; transport: number; contacts: number };
};
/** One message as GET /api/messages/{id} returns it (the fields Home needs). */
export type Message = Card & { actions: string[]; status_label?: string; subject?: string; to_name?: string };
/** POST /api/messages/{id}/approve with the status the person saw; a different one is a 409 ("This just changed..."). */
export const approveOne = (id: number, status: string) =>
  post<{ status: string; label?: string }>(`/messages/${id}/approve`, { expect: status });
