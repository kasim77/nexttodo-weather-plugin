import "./next-panel.css";
import type { WeatherBundle, WeatherKind } from "./model";
import { kindOf, loadCache, loadSettings } from "./model";

/**
 * "Next" top panel: a compact card above the Next list showing today's weather.
 * Reads the shared cache written by the background frame (refreshed every 30 min), so the
 * panel never fetches on its own. Visibility is controlled by the host's own "show above Next"
 * switch, so there is no duplicate plugin-side switch.
 */

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("no app");
const app: HTMLElement = root;

const zh = (): boolean => nt.context.language === "zh";
const t = (cn: string, en: string): string => (zh() ? cn : en);

/* ---- theme: follow all four of NextTodo's bases + dark ---- */
function applyTheme(): void {
  const theme = nt.context.theme;
  const base = theme?.base ?? "default";
  const doc = document.documentElement;
  for (const name of ["default", "plain", "paper", "glass"] as const) {
    doc.classList.toggle(`wxnp-base-${name}`, base === name);
  }
  doc.classList.toggle("wxnp-dark", theme?.dark === true);

  if (base !== "glass") return;
  const cs = getComputedStyle(doc);
  const readVar = (keys: string[], kind: "opacity" | "blur"): number => {
    for (let i = 0; i < cs.length; i += 1) {
      const name = cs[i];
      if (!name.startsWith("--nt-")) continue;
      const lower = name.toLowerCase();
      if (!keys.some((k) => lower.includes(k))) continue;
      const raw = cs.getPropertyValue(name).trim();
      const num = Number.parseFloat(raw);
      if (!Number.isFinite(num) || num <= 0) continue;
      if (kind === "opacity") return raw.endsWith("%") || num > 1 ? num / 100 : num;
      return num;
    }
    return Number.NaN;
  };
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;left:-9999px;width:0;height:0;pointer-events:none;background:var(--nt-surface)";
  doc.appendChild(probe);
  const parts = getComputedStyle(probe).backgroundColor.match(/[\d.]+/g);
  probe.remove();
  const surfaceAlpha = parts && parts.length >= 4 ? Number(parts[3]) : 1;
  const explicit = readVar(["glass-opacity", "glass-alpha", "card-opacity", "glass-card"], "opacity");
  const blur = readVar(["glass-blur", "blur-radius", "backdrop-blur"], "blur");
  const percent = Number.isFinite(explicit)
    ? Math.min(0.92, Math.max(0.35, explicit))
    : surfaceAlpha < 1 ? 1 : 0.56;
  doc.style.setProperty("--wxnp-glass-percent", `${Math.round(percent * 100)}%`);
  doc.style.setProperty("--wxnp-glass-blur", `${Number.isFinite(blur) ? Math.min(32, blur) : 18}px`);
}

/* ---- weather glyphs (stroke = currentColor, follows theme) ---- */
const GLYPHS: Record<WeatherKind, string> = {
  sunny: `<svg viewBox="0 0 64 64" fill="none"><circle cx="32" cy="32" r="12" stroke="currentColor" stroke-width="3.5"/><g stroke="currentColor" stroke-width="3.5" stroke-linecap="round"><path d="M32 6v8M32 50v8M6 32h8M50 32h8M13 13l6 6M45 45l6 6M51 13l-6 6M19 45l-6 6"/></g></svg>`,
  partly: `<svg viewBox="0 0 64 64" fill="none"><circle cx="24" cy="23" r="9" stroke="currentColor" stroke-width="3"/><g stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M24 6v5M24 35v5M7 23h5M36 23h5M12 11l3.5 3.5M32.5 31.5 36 35M36 11l-3.5 3.5M15.5 31.5 12 35"/></g><path d="M22 46a9 9 0 0 1 9-9 11 11 0 0 1 20 5 7 7 0 0 1-2 14H26a8 8 0 0 1-4-10Z" fill="var(--nt-surface)" stroke="currentColor" stroke-width="3"/></svg>`,
  cloudy: `<svg viewBox="0 0 64 64" fill="none"><path d="M18 44a11 11 0 0 1 11-11 13 13 0 0 1 24 6 8 8 0 0 1-3 16H23a9 9 0 0 1-5-11Z" fill="var(--nt-surface)" stroke="currentColor" stroke-width="3"/></svg>`,
  rain: `<svg viewBox="0 0 64 64" fill="none"><path d="M18 38a10 10 0 0 1 10-10 12 12 0 0 1 22 5 7 7 0 0 1-2 14H23a8 8 0 0 1-5-9Z" fill="var(--nt-surface)" stroke="currentColor" stroke-width="3"/><g stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M24 46l-3 8M34 46l-3 8M44 46l-3 8"/></g></svg>`,
  storm: `<svg viewBox="0 0 64 64" fill="none"><path d="M18 36a10 10 0 0 1 10-10 12 12 0 0 1 22 5 7 7 0 0 1-2 14H23a8 8 0 0 1-5-9Z" fill="var(--nt-surface)" stroke="currentColor" stroke-width="3"/><path d="M34 40l-7 11h6l-3 9 11-14h-6l3-6z" fill="currentColor"/></svg>`,
  snow: `<svg viewBox="0 0 64 64" fill="none"><path d="M18 36a10 10 0 0 1 10-10 12 12 0 0 1 22 5 7 7 0 0 1-2 14H23a8 8 0 0 1-5-9Z" fill="var(--nt-surface)" stroke="currentColor" stroke-width="3"/><g stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M24 48h.01M34 52h.01M44 48h.01"/></g></svg>`,
  wind: `<svg viewBox="0 0 64 64" fill="none"><g stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M8 24h30a7 7 0 1 0-7-7"/><path d="M8 34h38a7 7 0 1 1-7 7"/><path d="M8 44h22"/></g></svg>`,
  fog: `<svg viewBox="0 0 64 64" fill="none"><g stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M10 24h36M6 32h44M12 40h36M20 48h24"/></g></svg>`,
};

function tint(kind: WeatherKind): string {
  switch (kind) {
    case "sunny": return "var(--nt-warn)";
    case "partly": return "color-mix(in srgb, var(--nt-warn) 60%, var(--nt-primary))";
    case "rain": return "var(--nt-primary)";
    case "storm": return "var(--nt-error)";
    case "snow": return "color-mix(in srgb, var(--nt-primary) 45%, var(--nt-text-variant))";
    default: return "var(--nt-text-variant)";
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

function todayStr(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function timeStr(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function cachedToday(bundle: WeatherBundle): string {
  const d = bundle.days[0];
  if (!d || d.date !== todayStr()) return "";
  const kind = kindOf(d.code);
  const title = `${bundle.cityName}·${d.text} ${Math.round(d.tempMin)}°/${Math.round(d.tempMax)}°`;
  return `<div class="wxnp-card">
    <span class="wxnp-glyph" style="color:${tint(kind)}">${GLYPHS[kind]}</span>
    <span class="wxnp-title">${esc(title)}</span>
    <span class="wxnp-time">${timeStr(bundle.fetchedAt)} ${t("更新", "Updated")}</span>
  </div>`;
}

let lastHtml = "";
async function render(): Promise<void> {
  // Visibility is fully controlled by the host's own "show above Next" switch, so the panel
  // always renders today's weather when present; there is no duplicate plugin-side switch.
  const settings = await loadSettings();
  const bundle = await loadCache(settings);
  const html = bundle ? cachedToday(bundle) : "";
  if (html === lastHtml) return;
  app.innerHTML = html;
  lastHtml = html;
}

applyTheme();
void render();
nt.on("context", () => { applyTheme(); void render(); });
setInterval(() => { void render(); }, 60 * 1000);
