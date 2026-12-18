// Reproduce the "tasks keep growing across days" issue with a mock nt.
// Run: node --experimental-strip-types test-crossday.mjs
const state = { storage: {}, tasks: [] };
let seq = 0;

globalThis.nt = {
  context: { place: "background", language: "zh", theme: { base: "default", dark: false }, layout: "wide", can: { notify: true }, user: "u" },
  on() { return () => {}; },
  storage: {
    get: async (k) => state.storage[k],
    set: async (k, v) => { await Promise.resolve(); state.storage[k] = v; },
    remove: async (k) => { delete state.storage[k]; },
    keys: async () => Object.keys(state.storage),
  },
  data: async () => ({
    user: {}, folders: [{ id: "f1", name: "天气" }], tasks: state.tasks,
    dependencies: [], completions: [], shares: [], people: [],
  }),
  apply: async (ops) => {
    await Promise.resolve();
    for (const op of ops) {
      if (op.op === "task.create") state.tasks.push({ ...op, status: "ready" });
      else if (op.op === "task.delete") state.tasks = state.tasks.filter((t) => t.id !== op.id);
      else if (op.op === "task.update") {
        const t = state.tasks.find((x) => x.id === op.id);
        if (t) Object.assign(t, op);
      } else if (op.op === "folder.create") state.folders = true;
    }
  },
  id: () => `id-${++seq}`,
};

const { syncCalendar, DEFAULT_SETTINGS } = await import("./src/model.ts");

function mkBundle(today) {
  const d = new Date(today + "T00:00:00Z");
  const dates = [];
  for (let i = 0; i < 7; i++) {
    const x = new Date(d);
    x.setUTCDate(x.getUTCDate() + i);
    dates.push(x.toISOString().slice(0, 10));
  }
  return {
    now: {}, days: dates.map((date) => ({ date, tempMax: 20, tempMin: 10, code: 0, text: "晴", precip: "0" })),
    air: null, fetchedAt: Date.now(), cityName: "珠海",
  };
}

const s = { ...DEFAULT_SETTINGS };

await syncCalendar(mkBundle("2026-12-16"), s);
console.log("day1 tasks:", state.tasks.length, state.tasks.map((t) => t.due.date).join(","));

// Simulate background frame + page frame both syncing after the day rolls over.
await Promise.all([
  syncCalendar(mkBundle("2026-12-17"), s),
  syncCalendar(mkBundle("2026-12-17"), s),
]);
console.log("day2 concurrent tasks:", state.tasks.length);
console.log("by date:", state.tasks.reduce((m, t) => { (m[t.due.date] ||= []).push(t.id); return m; }, {}));

// Reconciliation must collapse the duplicate immediately (no ledger needed).
await syncCalendar(mkBundle("2026-12-17"), s);
console.log("day2 after reconcile tasks:", state.tasks.length);
console.log("by date:", state.tasks.reduce((m, t) => { (m[t.due.date] ||= []).push(t.id); return m; }, {}));

// Simulate several more day rollovers with concurrent sync each time.
for (let day = 18; day <= 21; day++) {
  const b = mkBundle(`2026-12-${day}`);
  await Promise.all([syncCalendar(b, s), syncCalendar(b, s)]);
  await syncCalendar(b, s);
  console.log(`day ${day} tasks:`, state.tasks.length);
}

// Turn sync off: all weather tasks removed, including any orphans.
const { clearWeatherTasks } = await import("./src/model.ts");
await clearWeatherTasks(s);
console.log("after clear tasks:", state.tasks.length);
