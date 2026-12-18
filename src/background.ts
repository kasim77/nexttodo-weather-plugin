import {
  fetchWeather,
  loadSettings,
  saveCache,
  syncDisplay,
} from "./model";

/**
 * Background frame: loaded when NextTodo starts and kept running while it is open and unlocked.
 * It keeps the cached weather fresh and syncs the calendar tasks, so opening the weather page
 * shows current data immediately. Nothing is rendered here.
 */

/** How often to refresh while the app stays open (30 minutes). */
const REFRESH_MS = 30 * 60 * 1000;
/** Don't hit the API more often than this when the background wakes up (5 minutes). */
const MIN_GAP_MS = 5 * 60 * 1000;

const LAST_RUN_KEY = "wx-bg-last-run";
let timer: ReturnType<typeof setInterval> | undefined;
let running = false;

async function lastRun(): Promise<number> {
  const v = await nt.storage.get(LAST_RUN_KEY);
  return typeof v === "number" ? v : 0;
}

async function tick(force = false): Promise<void> {
  if (running) return;
  running = true;
  try {
    const settings = await loadSettings();
    const now = Date.now();
    if (!force && now - (await lastRun()) < MIN_GAP_MS) return;
    const bundle = await fetchWeather(settings);
    await saveCache(settings, bundle);
    if (settings.sync) {
      try { await syncDisplay(bundle, settings); }
      catch (e) { console.error("[weather bg] calendar sync failed:", e); }
    } else {
      // Sync off: ensure nothing is left behind from a previous mode.
      try {
        const { clearWeatherTasks } = await import("./model");
        await clearWeatherTasks(settings);
      } catch (e) { console.error("[weather bg] cleanup failed:", e); }
    }
    await nt.storage.set(LAST_RUN_KEY, now);
  } catch (e) {
    // Network may be down; keep the last good cache and try again next tick.
    console.error("[weather bg] refresh failed:", e);
  } finally {
    running = false;
  }
}

async function start(): Promise<void> {
  // Refresh once as soon as the app opens (ignore the gap on a fresh run).
  await tick(true);
  if (timer) clearInterval(timer);
  timer = setInterval(() => { void tick(); }, REFRESH_MS);
}

// The background hears context changes too. A settings change should take effect on the next tick,
// which reloads settings anyway, so there is nothing extra to keep in memory here.
void start();
