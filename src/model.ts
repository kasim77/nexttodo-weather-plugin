import type { Json, PluginOp, Task } from "@nexttodo/plugin";

/** Storage values must satisfy the SDK's Json type; interfaces lack an index signature. */
const asJson = (v: object): NonNullable<Json> => v as NonNullable<Json>;

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */

export interface Settings {
  /** Location name shown in the UI. */
  cityName: string;
  /** Latitude / longitude of the chosen city (Open-Meteo uses coordinates). */
  lat: number;
  lon: number;
  /** Generate a calendar task for each day's weather. */
  sync: boolean;
  /** Custom forecast URL template (Open-Meteo compatible JSON). Empty = built-in Open-Meteo.
   * Supports {lat} and {lon} placeholders; otherwise lat/lon are appended as query params. */
  apiUrl: string;
}

/** Weather tasks live in the plugin's own folder (access "view", show ["calendar"]). The folder
 * name is fixed and does not occupy a user folder name: per the plugin-folder docs, a folder with
 * no `tree` only conflicts with this plugin's own hidden folders. Tasks are identified strictly by
 * this folder's id — never by a user tag or a folder with the same name — so the plugin can never
 * delete or rewrite the user's own "天气" tasks. */
const PRIVATE_FOLDER_NAME = "天气";

export const DEFAULT_SETTINGS: Settings = {
  cityName: "珠海",
  lat: 22.27694,
  lon: 113.56778,
  sync: true,
  apiUrl: "",
};

const SETTINGS_KEY = "settings";

const str = (v: unknown, fallback: string): string =>
  typeof v === "string" ? v : fallback;
const bool = (v: unknown, fallback: boolean): boolean =>
  typeof v === "boolean" ? v : fallback;
const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;

export function asSettings(raw: NonNullable<Awaited<ReturnType<typeof nt.storage.get>>> | undefined): Settings {
  const o = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  return {
    cityName: str(o.cityName, DEFAULT_SETTINGS.cityName).trim() || DEFAULT_SETTINGS.cityName,
    lat: num(o.lat, DEFAULT_SETTINGS.lat),
    lon: num(o.lon, DEFAULT_SETTINGS.lon),
    sync: bool(o.sync, DEFAULT_SETTINGS.sync),
    apiUrl: str(o.apiUrl, DEFAULT_SETTINGS.apiUrl).trim(),
  };
}

export async function loadSettings(): Promise<Settings> {
  return asSettings(await nt.storage.get(SETTINGS_KEY));
}

export async function saveSettings(s: Settings): Promise<void> {
  await nt.storage.set(SETTINGS_KEY, asJson({ ...s }));
}

/* ------------------------------------------------------------------ *
 * Weather data
 * ------------------------------------------------------------------ */

export type WeatherKind = "sunny" | "partly" | "cloudy" | "rain" | "storm" | "snow" | "wind" | "fog";

export interface NowWeather {
  obsTime: string;
  temp: number;
  feelsLike: number;
  code: number;
  text: string;
  windDir: string;
  windSpeed: number;
  humidity: string;
  precip: string;
}

export interface DayWeather {
  date: string; // YYYY-MM-DD
  tempMax: number;
  tempMin: number;
  code: number;
  text: string;
  precip: string;
}

export interface AirQuality {
  category: string;
  aqi: string;
}

export interface WeatherBundle {
  now: NowWeather;
  days: DayWeather[];
  air: AirQuality | null;
  fetchedAt: number;
  cityName: string;
}

const CACHE_KEY = "weather-cache";
const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

const FORECAST = "https://api.open-meteo.com/v1/forecast";
const GEOCODE = "https://geocoding-api.open-meteo.com/v1/search";
const AIR = "https://air-quality-api.open-meteo.com/v1/air-quality";
const REVERSE_GEO = "https://api.bigdatacloud.net/data/reverse-geocode-client";

/** Resolve rough device coordinates to a Chinese city name, to fill the city field when using current location.
 * Free, no key. Coordinates from nt.device.location() are rounded to 2 decimals (~1 km), enough for a city. */
export async function reverseGeocode(lat: number, lon: number): Promise<{ name: string; adm: string }> {
  const url = `${REVERSE_GEO}?latitude=${lat}&longitude=${lon}&localityLanguage=zh`;
  const res = await getJson(url);
  const name = str(res.city, "") || str(res.locality, "") || str(res.principalSubdivision, "");
  const adm = str(res.principalSubdivision, "");
  return { name, adm };
}

/** Map a WMO weather code to one of our icon families + Chinese text. */
export function kindOf(code: number): WeatherKind {
  if (code === 0 || code === 1) return "sunny";
  if (code === 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "rain";
  if (code >= 61 && code <= 67) return "rain";
  if (code >= 71 && code <= 77) return "snow";
  if (code >= 80 && code <= 82) return "rain";
  if (code >= 85 && code <= 86) return "snow";
  if (code >= 95 && code <= 99) return "storm";
  return "cloudy";
}

export function weatherText(code: number): string {
  if (code === 0) return "晴";
  if (code === 1) return "大部晴朗";
  if (code === 2) return "多云";
  if (code === 3) return "阴";
  if (code === 45 || code === 48) return "雾";
  if (code === 51 || code === 53 || code === 55) return "毛毛雨";
  if (code === 56 || code === 57) return "冻毛毛雨";
  if (code === 61 || code === 63 || code === 65) return "雨";
  if (code === 66 || code === 67) return "冻雨";
  if (code === 71 || code === 73 || code === 75) return "雪";
  if (code === 77) return "雪粒";
  if (code === 80 || code === 81 || code === 82) return "阵雨";
  if (code === 85 || code === 86) return "阵雪";
  if (code === 95) return "雷暴";
  if (code === 96 || code === 99) return "雷暴伴冰雹";
  return "多云";
}

function windDirText(deg: number): string {
  const dirs = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
  const i = Math.round(((deg % 360) / 45)) % 8;
  return dirs[i];
}

function aqiText(aqi: number): string {
  if (aqi <= 50) return "优";
  if (aqi <= 100) return "良";
  if (aqi <= 150) return "轻度污染";
  if (aqi <= 200) return "中度污染";
  if (aqi <= 300) return "重度污染";
  return "严重污染";
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Build the forecast URL: custom template when set, otherwise built-in Open-Meteo.
 * Templates may contain {lat}/{lon}; if neither appears, coordinates are appended as query params. */
function forecastUrl(s: Settings): string {
  const tpl = s.apiUrl.trim();
  if (!tpl) {
    return `${FORECAST}?latitude=${s.lat}&longitude=${s.lon}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
      `&timezone=Asia%2FShanghai&forecast_days=7`;
  }
  const withCoords = tpl.replace(/\{lat\}/g, String(s.lat)).replace(/\{lon\}/g, String(s.lon));
  if (withCoords !== tpl) return withCoords;
  const sep = withCoords.includes("?") ? "&" : "?";
  return `${withCoords}${sep}latitude=${s.lat}&longitude=${s.lon}`;
}

/** Fetch a fresh bundle. Uses the custom API when configured, else Open-Meteo. No key required by default. */
export async function fetchWeather(s: Settings): Promise<WeatherBundle> {
  const coord = `latitude=${s.lat}&longitude=${s.lon}`;
  const fc = forecastUrl(s);
  // Air quality is only queried for the built-in source (custom sources may not offer it).
  const useCustom = !!s.apiUrl.trim();

  const [fcRes, airRes] = await Promise.all([
    getJson(fc).catch(() => null),
    useCustom
      ? Promise.resolve(null)
      : getJson(`${AIR}?${coord}&current=us_aqi&timezone=Asia%2FShanghai`).catch(() => null),
  ]);
  if (!fcRes) throw new Error("API_NETWORK");

  const cur = (fcRes.current && typeof fcRes.current === "object" ? fcRes.current : {}) as Record<string, unknown>;
  const code = Math.round(toNum(cur.weather_code));
  const speed = toNum(cur.wind_speed_10m);
  const dirDeg = toNum(cur.wind_direction_10m);
  const now: NowWeather = {
    obsTime: typeof cur.time === "string" ? cur.time : "",
    temp: toNum(cur.temperature_2m),
    feelsLike: toNum(cur.apparent_temperature),
    code,
    text: weatherText(code),
    windDir: windDirText(dirDeg),
    windSpeed: speed,
    humidity: `${Math.round(toNum(cur.relative_humidity_2m))}%`,
    precip: "—",
  };

  const daily = (fcRes.daily && typeof fcRes.daily === "object" ? fcRes.daily : {}) as Record<string, unknown>;
  const times = asArr(daily.time);
  const codes = asArr(daily.weather_code);
  const tmax = asArr(daily.temperature_2m_max);
  const tmin = asArr(daily.temperature_2m_min);
  const pops = asArr(daily.precipitation_probability_max);
  const days: DayWeather[] = [];
  for (let i = 0; i < times.length && i < 7; i += 1) {
    const date = times[i];
    if (typeof date !== "string") continue;
    const dcode = Math.round(toNum(codes[i]));
    days.push({
      date,
      tempMax: toNum(tmax[i]),
      tempMin: toNum(tmin[i]),
      code: dcode,
      text: weatherText(dcode),
      precip: pops[i] == null ? "" : String(Math.round(toNum(pops[i]))),
    });
  }

  let air: AirQuality | null = null;
  if (airRes && airRes.current && typeof airRes.current === "object") {
    const a = airRes.current as Record<string, unknown>;
    const v = toNum(a.us_aqi, -1);
    if (v >= 0) air = { category: aqiText(v), aqi: String(Math.round(v)) };
  }

  return { now, days, air, fetchedAt: Date.now(), cityName: s.cityName };
}

export interface CachedBundle {
  cityKey: string;
  bundle: WeatherBundle;
}

const cityKey = (s: Settings): string => `${s.lat.toFixed(3)},${s.lon.toFixed(3)}|${s.apiUrl}`;

export async function loadCache(s: Settings): Promise<WeatherBundle | null> {
  const raw = await nt.storage.get(CACHE_KEY);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  if (c.cityKey !== cityKey(s) || !c.bundle || typeof c.bundle !== "object") return null;
  const bundle = c.bundle as WeatherBundle;
  if (!bundle.fetchedAt || Date.now() - bundle.fetchedAt > CACHE_TTL) return null;
  return bundle;
}

export async function saveCache(s: Settings, bundle: WeatherBundle): Promise<void> {
  const payload: CachedBundle = { cityKey: cityKey(s), bundle };
  await nt.storage.set(CACHE_KEY, asJson(payload));
}

/** City lookup via Open-Meteo geocoding. Requires no key. */
export interface CityResult {
  id: string;
  name: string;
  adm1: string;
  adm2: string;
  lat: number;
  lon: number;
  population: number;
}

export async function lookupCities(keyword: string): Promise<CityResult[]> {
  const kw = keyword.trim();
  if (!kw) return [];
  const url = `${GEOCODE}?name=${encodeURIComponent(kw)}&count=12&language=zh&format=json`;
  const res = await getJson(url);
  const results = asArr(res.results);
  const out: CityResult[] = [];
  for (const raw of results) {
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Record<string, unknown>;
    out.push({
      id: String(c.id ?? ""),
      name: String(c.name ?? ""),
      adm1: String(c.admin1 ?? ""),
      adm2: String(c.admin2 ?? ""),
      lat: toNum(c.latitude),
      lon: toNum(c.longitude),
      population: toNum(c.population),
    });
  }
  // Big cities first: avoids picking a small same-named village (e.g. "珠海" in Shandong).
  out.sort((a, b) => b.population - a.population);
  return out;
}

/** Verify connectivity by fetching current weather from the configured source. */
export async function verifyKey(s: Settings): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await getJson(forecastUrl(s));
    // A valid Open-Meteo compatible response has either a current block or daily data.
    if ((res.current && typeof res.current === "object") || (res.daily && typeof res.daily === "object")) {
      return { ok: true, message: "连接成功" };
    }
    return { ok: false, message: "接口未返回天气数据，请确认地址返回 Open-Meteo 格式 JSON" };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "请求失败" };
  }
}

/* ------------------------------------------------------------------ *
 * Calendar sync
 * ------------------------------------------------------------------ */

const FOLDER_KEY = "wx-folder-id";
const TASKS_KEY = "wx-task-ids";
const LOCK_KEY = "wx-sync-lock";
const LOCK_TTL = 60 * 1000;
let folderInFlight: Promise<string | undefined> | undefined;

/** Cross-frame lease lock: storage is shared by the background and page frames. A stale lease
 * (e.g. a frame was killed mid-sync) expires after LOCK_TTL so syncing cannot stall forever. */
async function acquireLock(): Promise<string | null> {
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const held = await nt.storage.get(LOCK_KEY);
  if (typeof held === "string") {
    const ts = Number(held.split("-")[0]);
    if (Number.isFinite(ts) && Date.now() - ts < LOCK_TTL) return null;
  }
  await nt.storage.set(LOCK_KEY, token);
  // Confirm we still own it; if another frame wrote in between, we yield.
  return (await nt.storage.get(LOCK_KEY)) === token ? token : null;
}

async function releaseLock(token: string): Promise<void> {
  if ((await nt.storage.get(LOCK_KEY)) === token) await nt.storage.remove(LOCK_KEY);
}

/** True only for a folder this plugin made its own — identified by the host-stamped
 * `plugin` marker (`Folder.plugin.id`), never by folder name. A user folder named "天气"
 * has no such marker and is therefore never touched. */
function isOwnFolder(f: { id: string; plugin?: { id: string } }): boolean {
  return !!f.plugin && f.plugin.id === nt.context.plugin;
}

/** Ensure the plugin's own private folder exists. `access: "view"` makes it read-only to the user
 * and `show: ["calendar"]` puts its tasks on the calendar only (not the folder tree / 接下来).
 * Per the plugin-folder docs, reading/writing our own folder needs no `read`/`write` permission,
 * and `nt.data()` always includes it. The cached id is trusted only while that folder still
 * exists AND is still ours — a stale or user-replaced id must never redirect writes elsewhere. */
export async function ensureFolder(folders?: { id: string; plugin?: { id: string } }[]): Promise<string | undefined> {
  const live = folders ?? (await nt.data()).folders;
  const cached = await nt.storage.get(FOLDER_KEY);
  if (typeof cached === "string" && live.some((f) => f.id === cached && isOwnFolder(f))) return cached;
  if (folderInFlight) return folderInFlight;
  folderInFlight = (async () => {
    try {
      // Re-read inside the lock: another frame may have recreated it in the meantime.
      const fresh = (await nt.data()).folders;
      const found = fresh.find(isOwnFolder);
      if (found) {
        await nt.storage.set(FOLDER_KEY, found.id);
        return found.id;
      }
      const id = nt.id();
      await nt.apply([{
        op: "folder.create", id, name: PRIVATE_FOLDER_NAME,
        access: "view", show: ["calendar"],
      } satisfies PluginOp]);
      await nt.storage.set(FOLDER_KEY, id);
      return id;
    } catch (error) {
      console.error("[weather] ensureFolder failed:", error);
      return undefined;
    } finally {
      folderInFlight = undefined;
    }
  })();
  return folderInFlight;
}

function titleFor(d: DayWeather): string {
  const k = kindOf(d.code);
  const emoji: Record<WeatherKind, string> = {
    sunny: "☀️", partly: "⛅", cloudy: "☁️", rain: "🌧️",
    storm: "⛈️", snow: "❄️", wind: "💨", fog: "🌫️",
  };
  return `${emoji[k]} ${Math.round(d.tempMax)}°/${Math.round(d.tempMin)}° ${d.text}`;
}

function descriptionFor(d: DayWeather, city: string): string {
  const lines = [
    `${city} · ${d.date}`,
    `${d.text}　${Math.round(d.tempMin)}° ~ ${Math.round(d.tempMax)}°`,
  ];
  if (d.precip) lines.push(`降水概率：${d.precip}%`);
  return lines.join("\n");
}

/**
 * Smallest valid fractional sort key (see NextTodo crates/core/src/sort_key.rs).
 * Sort keys compare as plain strings, smaller = earlier, so this puts a task at the top.
 */
const TOP_SORT_KEY = "A000000000000000000000000001";

/** A task belongs to the plugin only if it is inside our own private folder. No tag, no folder
 * name: the user's own tasks — even ones tagged "天气" or in a folder named "天气" — are never
 * matched. Recognise from live folder membership, not the id ledger alone, so an orphan left by a
 * lost ledger is still found (within our folder). */
function isWeatherTask(t: Task, folderId: string | undefined): boolean {
  return !!folderId && t.folder_id === folderId;
}

/**
 * Reconcile weather tasks with the forecast so exactly one task exists per target day and none
 * for past days. Idempotent: even if two frames race, a later run removes the duplicate.
 * All 7 forecast days become tasks (00:00 due time keeps each day on top).
 */
export async function syncCalendar(bundle: WeatherBundle, s: Settings): Promise<void> {
  if (!s.sync || !bundle.days.length) return;
  const token = await acquireLock();
  if (!token) return;
  try {
    await reconcile(bundle);
  } finally {
    await releaseLock(token);
  }
}

async function reconcile(bundle: WeatherBundle): Promise<void> {
  const { tasks, folders } = await nt.data();
  const folderId = await ensureFolder(folders);

  // Target dates come from the forecast's own first day (today), independent of the ledger.
  const allDates = bundle.days.map((d) => d.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const target = allDates.slice(0, 7);
  const targetSet = new Set(target);

  // Group every live weather task by due date, so orphans/absent-ledger tasks are still seen.
  const byDate = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!isWeatherTask(t, folderId)) continue;
    const date = t.due?.date;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const list = byDate.get(date);
    if (list) list.push(t); else byDate.set(date, [t]);
  }

  const ops: PluginOp[] = [];
  const next: Record<string, string> = {};

  // 1) Delete past-day tasks and extra duplicates; keep the first task for each target date.
  for (const [date, list] of byDate) {
    const keep = targetSet.has(date) ? list[0] : undefined;
    for (const t of list) {
      if (t.id !== keep?.id) ops.push({ op: "task.delete", id: t.id } satisfies PluginOp);
    }
    if (keep) next[date] = keep.id;
  }

  // 2) Refresh the kept task, or create one for a missing target date.
  for (const date of target) {
    const d = bundle.days.find((x) => x.date === date);
    if (!d) continue;
    const title = titleFor(d);
    const description = descriptionFor(d, bundle.cityName);
    // A 00:00 due time sorts the task first within its day (calendar sorts by due time).
    const due = { date: d.date, time: "00:00" };
    const keepId = next[date];
    if (keepId) {
      ops.push({
        op: "task.update", id: keepId, title, description, due,
        sort_key: TOP_SORT_KEY,
      } satisfies PluginOp);
    } else {
      const id = nt.id();
      // No tags: identification is purely by folder membership, so a user's "天气" tag
      // is never created or treated as a weather task.
      ops.push({
        op: "task.create", id, title, description, due,
        sort_key: TOP_SORT_KEY,
        ...(folderId ? { folder_id: folderId } : {}),
      } satisfies PluginOp);
      next[date] = id;
    }
  }

  if (ops.length) await nt.apply(ops);
  await nt.storage.set(TASKS_KEY, asJson(next));
}

/** Remove every task in our own private folder (called when "generate schedule" is switched off).
 * The cached folder id is accepted only if the live folder is still ours — never a user folder —
 * so a stale cache can never make us delete the user's tasks. */
export async function clearWeatherTasks(): Promise<void> {
  const cached = await nt.storage.get(FOLDER_KEY);
  const { tasks, folders } = await nt.data();
  const folderId = typeof cached === "string" && folders.some((f) => f.id === cached && isOwnFolder(f))
    ? cached
    : undefined;
  const ops: PluginOp[] = [];
  if (folderId) {
    for (const t of tasks) {
      if (isWeatherTask(t, folderId)) {
        ops.push({ op: "task.delete", id: t.id } satisfies PluginOp);
      }
    }
  }
  if (ops.length) await nt.apply(ops);
  await nt.storage.set(TASKS_KEY, asJson({}));
}

/* ------------------------------------------------------------------ *
 * Legacy calendar day marks — one-time migration cleanup only.
 * An earlier build could write day marks (api 1.2), but their text renders
 * on the date/农历 row and collides with other month-grid labels. We no
 * longer write them; we only clear any leftover marks on upgrade so a
 * device that had marks enabled does not keep the stale, overlapping cells.
 * ------------------------------------------------------------------ */

const MARKS_KEY = "wx-mark-days";
/** Days an earlier build wrote marks for. */
async function markedDays(): Promise<string[]> {
  const raw = await nt.storage.get(MARKS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d));
}

/** Remove leftover marks written by an older version. Safe on api 1.0 hosts where nt.marks is absent. */
export async function clearMarks(): Promise<void> {
  const prev = await markedDays();
  // Always drop the ledger, even when this host has no marks API, so we never retry forever.
  if (!prev.length) {
    await nt.storage.remove(MARKS_KEY);
    return;
  }
  const marksApi = (nt as unknown as {
    marks?: { set(m: Record<string, null>): Promise<void> };
  }).marks;
  if (marksApi && typeof marksApi.set === "function") {
    const payload: Record<string, null> = {};
    for (const d of prev) payload[d] = null;
    try { await marksApi.set(payload); } catch { /* best-effort cleanup */ }
  }
  await nt.storage.remove(MARKS_KEY);
}

/**
 * Single entry point used by both the page and the background frame.
 * Task mode only: clear any legacy day marks once, then reconcile weather tasks.
 */
export async function syncDisplay(bundle: WeatherBundle, s: Settings): Promise<void> {
  if (!bundle.days.length) return;
  await clearMarks();
  await syncCalendar(bundle, s);
}

export function errorText(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  if (code === "API_NETWORK") return "网络不可用，或域名未在插件白名单中";
  if (code.startsWith("HTTP ")) return `请求失败（${code}）`;
  return code || "未知错误";
}
