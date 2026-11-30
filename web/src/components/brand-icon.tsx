import { BRAND_ICONS } from "./brand-icons";

// Two-tone logistics icons from the team's Figma set, recoloured to the app palette.
const TONES = {
  green: { d: "#12894a", l: "#a7eac4", w: "#ffffff" },
  muted: { d: "#7b8a82", l: "#dfe6e1", w: "#ffffff" },
  white: { d: "#ffffff", l: "#8fd9ad", w: "#14532d" },
  amber: { d: "#b25e00", l: "#ffd8a8", w: "#ffffff" },
  red: { d: "#c62f35", l: "#f7c1c1", w: "#ffffff" },
  blue: { d: "#2453b3", l: "#bcd0fb", w: "#ffffff" },
} as const;

export type Tone = keyof typeof TONES;

// what each kind of message or object is drawn with
export const KIND_TO_ICON: Record<string, string> = {
  truck: "truck", supplier_po: "truck", transfer: "box-transfer", package: "package-up", overstock_plan: "package-up",
  chat: "chat", supplier_answer: "chat", store: "store-pin", store_arrival: "store-pin", store_update: "store-pin",
  alert: "bell", supplier_issue: "bell", mail: "mail", escalation: "mail", supplier_reminder: "mail", bell: "bell", money: "money",
  "box-check": "box-check", "clock-and-home": "clock-and-home", "package-up": "package-up",
};

export function BrandIcon({ name, size = 24, tone = "green", className }: { name: string; size?: number; tone?: Tone; className?: string }) {
  const paths = BRAND_ICONS[KIND_TO_ICON[name] ?? name] ?? BRAND_ICONS.mail;
  const c = TONES[tone];
  return (
    <svg viewBox="40 40 432 432" width={size} height={size} className={className} aria-hidden="true">
      {paths.map(([t, d], i) => <path key={i} d={d} fill={c[t]} />)}
    </svg>
  );
}
