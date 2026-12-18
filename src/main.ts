import "./style.css";
import type { DayWeather, Settings, WeatherBundle, WeatherKind } from "./model";
import {
  DEFAULT_SETTINGS,
  clearWeatherTasks,
  errorText,
  fetchWeather,
  kindOf,
  loadCache,
  loadSettings,
  lookupCities,
  reverseGeocode,
  saveCache,
  saveSettings,
  syncDisplay,
  verifyKey,
  type CityResult,
} from "./model";

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("no app");
const app: HTMLElement = root;

const isSettings = (): boolean => nt.context.place === "settings";
const zh = (): boolean => nt.context.language === "zh";
const t = (cn: string, en: string): string => (zh() ? cn : en);

/* ------------------------------------------------------------------ *
 * Theme: the plugin paints nothing fixed. Every colour, corner, edge and
 * blur is read from NextTodo's own --nt-* variables, injected into the
 * frame by the host, so the cards follow all four host themes and light /
 * dark automatically — no JS theme detection needed.
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * Weather glyphs (stroke uses currentColor so it inherits theme).
 * ------------------------------------------------------------------ */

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
  // Semantic colours come only from theme variables so strict checks pass.
  switch (kind) {
    case "sunny": return "var(--nt-warn)";
    case "partly": return "color-mix(in srgb, var(--nt-warn) 60%, var(--nt-primary))";
    case "rain": return "var(--nt-primary)";
    case "storm": return "var(--nt-error)";
    case "snow": return "color-mix(in srgb, var(--nt-primary) 45%, var(--nt-text-variant))";
    case "wind": return "var(--nt-text-variant)";
    case "fog": return "var(--nt-text-variant)";
    default: return "var(--nt-text-variant)";
  }
}

const iconSvg = (kind: WeatherKind, cls = "wx-glyph"): string =>
  `<span class="${cls}" style="color:${tint(kind)}">${GLYPHS[kind]}</span>`;

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

function toast(msg: string): void {
  let el = document.querySelector<HTMLElement>(".wx-toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "wx-toast";
    app.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("show");
  window.clearTimeout((el as unknown as { _t?: number })._t);
  (el as unknown as { _t?: number })._t = window.setTimeout(() => el?.classList.remove("show"), 2200);
}

function dayLabel(date: string, index: number): { top: string; sub: string } {
  if (index === 0) return { top: t("今天", "Today"), sub: date.slice(5).replace("-", "/") };
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const en = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return { top: "", sub: date.slice(5) };
  return { top: zh() ? names[d.getDay()] : en[d.getDay()], sub: date.slice(5).replace("-", "/") };
}

const hourFromObs = (obs: string): string => {
  // QWeather obsTime like 2026-12-16T09:12+08:00
  const m = obs.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : "";
};

/* ------------------------------------------------------------------ *
 * Home page
 * ------------------------------------------------------------------ */

let settings: Settings = DEFAULT_SETTINGS;
let bundle: WeatherBundle | null = null;
let loading = false;

function shell(inner: string): string {
  // 宿主已绘制标题栏；刷新入口改为天气卡片内的「立即更新」按钮，不再画孤立顶栏。
  return `<div class="wx-root">${inner}</div>`;
}

/** The refresh control, placed next to "Updated" inside the weather card. */
function updateButton(): string {
  return `
    <span class="wx-update-btn ${loading ? "busy" : ""}" data-act="refresh" role="button" tabindex="0"
          title="${t("立即更新天气", "Update weather now")}" aria-label="${t("立即更新天气", "Update weather now")}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>
      <span>${loading ? t("更新中…", "Updating…") : t("立即更新", "Update now")}</span>
    </span>`;
}

function homeHtml(): string {
  if (!bundle) {
    const empty = loading
      ? `<div class="wx-loading">${t("正在获取天气…", "Loading weather…")}</div>`
      : `<div class="wx-empty">
           <div class="wx-empty-icon">${iconSvg("partly", "wx-empty-glyph")}</div>
           <div class="wx-empty-title">${t("还没有天气数据", "No weather yet")}</div>
           <div class="wx-empty-sub">${t("点下方按钮获取当前天气（无需 API Key）", "Tap the button below to load weather (no API key needed)")}</div>
           ${updateButton()}
         </div>`;
    return shell(empty);
  }

  const b = bundle;
  const k = kindOf(b.now.code);
  const hour = hourFromObs(b.now.obsTime);
  const nowCard = `
    <div class="wx-now-card">
      <div class="wx-city">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z"/><circle cx="12" cy="10" r="3"/></svg>
        <span>${esc(b.cityName)}</span>
        <span class="wx-city-tail">
          ${hour ? `<span class="wx-updated">${t("更新于", "Updated")} ${esc(hour)}</span>` : ""}
          ${updateButton()}
        </span>
      </div>
      <div class="wx-now-main">
        <div class="wx-temp">${Math.round(b.now.temp)}<span>°</span></div>
        <div class="wx-now-meta">
          <span class="wx-now-text">${esc(b.now.text)}</span>
          <span class="wx-now-sub">${t("体感", "Feels")} ${Math.round(b.now.feelsLike)}°${b.now.windDir ? ` · ${esc(b.now.windDir)} ${Math.round(b.now.windSpeed)} km/h` : ""}</span>
        </div>
        <div class="wx-now-glyph">${iconSvg(k)}</div>
      </div>
      <div class="wx-now-foot">
        <span>${t("湿度", "Humidity")} <b>${esc(b.now.humidity || "—")}</b></span>
        ${b.air ? `<span>${t("空气", "Air")} <b>${esc(b.air.category)}</b></span>` : ""}
        ${b.days[0]?.precip ? `<span>${t("降水", "Precip")} <b>${esc(b.days[0].precip)}%</b></span>` : ""}
      </div>
    </div>`;

  const days = b.days.slice(0, 7).map((d, i) => dayRow(d, i)).join("");
  const week = `<div class="wx-section-h">${t("未来 7 天", "Next 7 days")}</div><div class="wx-week">${days || `<div class="wx-loading">${t("暂无逐日预报", "No daily forecast")}</div>`}</div>`;

  let hint = "";
  if (settings.sync) {
    hint = `<div class="wx-hint"><b>${t("日历同步已开启。", "Calendar sync is on.")}</b>${t("每天的天气会写成一条带日期的事项（图标＋气温范围）；在 NextTodo 给「", "Each day becomes a dated task (icon + temperature range). Enable “Mark on calendar” for the “")}${esc(settings.tagName)}${t("」标签开启“在月历标记”，格子即出现彩色圆点。", "” tag in NextTodo to show coloured dots on the month grid.")}</div>`;
  }

  return shell(nowCard + week + hint);
}

function dayRow(d: DayWeather, i: number): string {
  const k = kindOf(d.code);
  const label = dayLabel(d.date, i);
  const precip = Number(d.precip);
  const bar = Number.isFinite(precip)
    ? `<div class="wx-bar"><i style="width:${Math.max(0, Math.min(100, precip))}%;background:${tint(k)}"></i></div>`
    : "";
  return `
    <div class="wx-row ${i === 0 ? "today" : ""}">
      <div class="wx-day"><b>${esc(label.top)}</b><small>${esc(label.sub)}</small></div>
      <div class="wx-row-icon">${iconSvg(k)}</div>
      <div class="wx-desc">${esc(d.text)}${bar ? `<small>${t("降水", "Rain")} ${esc(d.precip)}%</small>` : ""}</div>
      <div class="wx-temps"><span class="hi">${Math.round(d.tempMax)}°</span><span class="lo">${Math.round(d.tempMin)}°</span></div>
    </div>`;
}

async function refresh(): Promise<void> {
  if (loading) return;
  loading = true;
  renderHome();
  try {
    const fresh = await fetchWeather(settings);
    bundle = fresh;
    await saveCache(settings, fresh);
    if (settings.sync) {
      try { await syncDisplay(fresh, settings); }
      catch (e) { console.error("[weather] sync failed:", e); }
    }
  } catch (error) {
    toast(errorText(error));
    if (!bundle) bundle = await loadCache(settings);
  } finally {
    loading = false;
    renderHome();
  }
}

function renderHome(): void {
  app.innerHTML = homeHtml();
}

/* ------------------------------------------------------------------ *
 * Settings page
 * ------------------------------------------------------------------ */

let cityResults: CityResult[] = [];
let draft: Settings = DEFAULT_SETTINGS;

function settingsHtml(): string {
  const s = draft;
  const cityList = cityResults.length
    ? `<div class="wx-city-list">${cityResults.map((c, i) => `
        <span class="wx-city-item" data-city="${i}" role="button" tabindex="0">
          <span class="wx-city-name">${esc(c.name)}</span>
          <span class="wx-city-adm">${esc([c.adm1, c.adm2].filter(Boolean).join(" · "))}</span>
          <span class="wx-city-id">${c.lat.toFixed(2)}, ${c.lon.toFixed(2)}</span>
        </span>`).join("")}</div>`
    : "";

  return shell(`
    <div class="wx-set-group">
      <div class="wx-set-row">
        <div class="wx-set-main"><b>${t("城市", "City")}</b><small>${esc(s.cityName)} · ${s.lat.toFixed(2)}, ${s.lon.toFixed(2)}</small></div>
        <nt-button class="wx-locate-btn" data-act="use-location" variant="tonal" title="${t("使用当前位置", "Use current location")}">◎ ${t("当前位置", "My location")}</nt-button>
      </div>
      <div class="wx-field">
        <div class="wx-search-line">
          <input id="wx-city-input" value="" placeholder="${t("搜索城市，如 珠海 / 北京", "Search a city, e.g. Beijing")}" />
          <nt-button data-act="city-search">${t("搜索", "Search")}</nt-button>
        </div>
        ${cityList}
      </div>
    </div>

    <div class="wx-section-h">${t("天气数据源", "Weather source")}</div>
    <div class="wx-set-group">
      <div class="wx-set-row">
        <div class="wx-set-main"><b>${t("自定义 API 地址", "Custom API URL")}</b><small>${t("留空则用内置 Open-Meteo（免费）；支持 {lat}/{lon} 占位符，需返回 Open-Meteo 格式 JSON", "Blank = built-in Open-Meteo. Supports {lat}/{lon}; return Open-Meteo format JSON")}</small></div>
      </div>
      <div class="wx-field">
        <input id="wx-api-url" type="text" value="${esc(s.apiUrl)}" placeholder="${t("例如 https://api.example.com/weather?lat={lat}&lon={lon}", "e.g. https://api.example.com/weather?lat={lat}&lon={lon}")}" />
      </div>
      <div class="wx-set-row">
        <div class="wx-set-main"><b>${t("验证连接", "Verify connection")}</b><small>${t("拉取一次实况，确认接口可用", "Fetch once to check the endpoint")}</small></div>
        <nt-button data-act="verify" variant="tonal">${t("验证", "Verify")}</nt-button>
      </div>
    </div>

    <div class="wx-section-h">${t("日历显示", "On calendar")}</div>
    <div class="wx-set-group">
      <div class="wx-set-row">
        <div class="wx-set-main"><b>${t("生成日历", "Generate calendar")}</b><small>${t("开启则生成 7 天天气日程，关闭则删除全部天气日程", "On: create 7 days of weather tasks; off: remove all")}</small></div>
        <nt-switch data-act="toggle-sync" aria-label="${t("生成日历", "Generate calendar")}" ${s.sync ? "checked" : ""}></nt-switch>
      </div>
      <div class="wx-field-pair">
        <div class="wx-field">
          <label>${t("事项文件夹", "Task folder")}</label>
          <input id="wx-folder" type="text" value="${esc(s.folderName)}" />
        </div>
        <div class="wx-field">
          <label>${t("日历标记标签", "Calendar-mark tag")}</label>
          <input id="wx-tag" type="text" value="${esc(s.tagName)}" />
        </div>
      </div>
    </div>

    <div class="wx-note">${t("修改后自动保存。默认数据源 Open-Meteo 无需密钥；自定义地址按其返回的数据解析。", "Changes save automatically. Default source Open-Meteo needs no key; custom URLs are parsed from their response.")}</div>
  `);
}

function renderSettings(): void {
  app.innerHTML = settingsHtml();
}

function readFields(): void {
  const folderEl = document.querySelector<HTMLInputElement>("#wx-folder");
  const tagEl = document.querySelector<HTMLInputElement>("#wx-tag");
  const apiEl = document.querySelector<HTMLInputElement>("#wx-api-url");
  if (folderEl) draft.folderName = folderEl.value.trim() || DEFAULT_SETTINGS.folderName;
  if (tagEl) draft.tagName = tagEl.value.trim() || DEFAULT_SETTINGS.tagName;
  if (apiEl) draft.apiUrl = apiEl.value.trim();
}

/** Save settings instantly and reconcile display. No toast: edits should feel immediate and quiet. */
async function persist(): Promise<void> {
  readFields();
  draft = { ...draft };
  await saveSettings(draft);
  settings = draft;
  try {
    if (settings.sync) {
      // Read cache keyed by current city/source; fetch only when stale or missing.
      const data = await loadCache(settings) ?? await fetchWeather(settings).catch(() => null);
      if (data) { bundle = data; await syncDisplay(data, settings); }
    } else {
      await clearWeatherTasks(settings);
    }
  } catch (e) { console.error("[weather] sync on change failed:", e); }
}

async function doCitySearch(): Promise<void> {
  const input = document.querySelector<HTMLInputElement>("#wx-city-input");
  const kw = input?.value.trim() ?? "";
  if (!kw) { toast(t("请输入城市名", "Enter a city name")); return; }
  try {
    cityResults = await lookupCities(kw);
    renderSettings();
    if (!cityResults.length) toast(t("未找到匹配城市", "No matching city"));
  } catch (error) {
    toast(errorText(error));
  }
}

async function doVerify(): Promise<void> {
  readFields();
  toast(t("正在验证…", "Verifying…"));
  const r = await verifyKey(draft);
  toast(r.message);
}

/** Fill the city from the device's rough location, then resolve a Chinese city name. */
async function doUseLocation(): Promise<void> {
  // Capability guard: location API is since 1.3 and needs the host's permission.
  if (!nt.context.can?.location || typeof nt.device?.location !== "function") {
    toast(t("当前设备或 App 版本不支持定位（需 v1.1.1010+）", "Location unavailable on this device / app version (needs v1.1.1010+)"));
    return;
  }
  toast(t("正在定位…", "Locating…"));
  try {
    const loc = await nt.device.location();
    const place = await reverseGeocode(loc.latitude, loc.longitude).catch(() => ({ name: "", adm: "" }));
    draft.lat = loc.latitude;
    draft.lon = loc.longitude;
    draft.cityName = place.name || `${loc.latitude.toFixed(2)}, ${loc.longitude.toFixed(2)}`;
    cityResults = [];
    renderSettings();
    void persist();
    toast(`${t("已定位到", "Located")} ${draft.cityName}`);
  } catch (e) {
    // NtError code "forbidden" = user denied; others = device failed.
    const msg = (e as { code?: string })?.code === "forbidden"
      ? t("定位权限被拒绝，请在系统设置中允许", "Location denied; allow it in system settings")
      : t("定位失败，请手动搜索城市", "Location failed; search a city manually");
    toast(msg);
  }
}

function settingsClick(target: HTMLElement): void {
  const act = target.dataset.act;
  if (act === "city-search") void doCitySearch();
  else if (act === "use-location") void doUseLocation();
  else if (act === "verify") void doVerify();
  else if (act === "toggle-sync") {
    draft.sync = !draft.sync;
    renderSettings();
    void persist();
  } else if (target.dataset.city !== undefined) {
    const c = cityResults[Number(target.dataset.city)];
    if (c) {
      draft.lat = c.lat;
      draft.lon = c.lon;
      draft.cityName = c.name;
      cityResults = [];
      renderSettings();
      void persist();
      toast(`${t("已选择", "Selected")} ${c.name}`);
    }
  }
}

// Text fields save on change (blur / Enter) instead of via a Save button.
app.addEventListener("change", (ev) => {
  if (!isSettings()) return;
  const el = ev.target as HTMLElement;
  if (el.id !== "wx-folder" && el.id !== "wx-tag" && el.id !== "wx-api-url") return;
  void persist();
});

/* ------------------------------------------------------------------ *
 * Events & bootstrap
 * ------------------------------------------------------------------ */

app.addEventListener("click", (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-act],[data-city]");
  if (!el) return;
  if (isSettings()) settingsClick(el);
  else if (el.dataset.act === "refresh") void refresh();
});

app.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-act],[data-city]");
  if (!el) return;
  // nt-* components handle their own keyboard via the internal button; skip them to
  // avoid a second click (which would toggle a switch twice).
  if (el.tagName.startsWith("NT-")) return;
  ev.preventDefault();
  el.click();
});

nt.on("context", () => {
  // Theme follows host CSS variables automatically; only language needs a re-render.
  if (isSettings()) renderSettings(); else renderHome();
});

async function main(): Promise<void> {
  settings = await loadSettings();
  if (isSettings()) {
    draft = { ...settings };
    renderSettings();
  } else {
    bundle = await loadCache(settings);
    renderHome();
    if (!bundle) void refresh();
  }
}

void main();
