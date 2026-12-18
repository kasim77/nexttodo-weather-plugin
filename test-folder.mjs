// Reproduce: user manually deletes the weather folder -> plugin must recreate folder + tasks.
// The mock host rejects task.create whose folder_id does not exist, mirroring real NextTodo.
// Run: node --experimental-strip-types test-folder.mjs
const state = { storage: {}, folders: [], tasks: [] };
let seq = 0;

globalThis.nt = {
  context: { place: "background", language: "zh", theme: { base: "default", dark: false }, layout: "wide", can: {}, user: "u" },
  on() { return () => {}; },
  storage: {
    get: async (k) => state.storage[k],
    set: async (k, v) => { await Promise.resolve(); state.storage[k] = v; },
    remove: async (k) => { delete state.storage[k]; },
    keys: async () => Object.keys(state.storage),
  },
  data: async () => ({
    user: {}, folders: state.folders, tasks: state.tasks,
    dependencies: [], completions: [], shares: [], people: [],
  }),
  apply: async (ops) => {
    await Promise.resolve();
    for (const op of ops) {
      if (op.op === "folder.create") {
        state.folders.push({ id: op.id, name: op.name });
      } else if (op.op === "task.create") {
        // Real host rejects a task that points at a non-existent folder.
        if (op.folder_id && !state.folders.some((f) => f.id === op.folder_id)) {
          throw new Error(`invalid folder_id: ${op.folder_id}`);
        }
        state.tasks.push({ ...op, status: "ready" });
      } else if (op.op === "task.delete") {
        state.tasks = state.tasks.filter((t) => t.id !== op.id);
      } else if (op.op === "task.update") {
        const t = state.tasks.find((x) => x.id === op.id);
        if (t) Object.assign(t, op);
      }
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
const b = mkBundle("2026-12-18");

// 1) First run: folder exists, tasks get created and folder id cached.
state.folders = [{ id: "f1", name: "天气" }];
await syncCalendar(b, s);
console.log("1) initial: folders=", state.folders.length, "tasks=", state.tasks.length, "cached id=", state.storage["wx-folder-id"]);

// 2) User manually deletes the folder (tasks inside go with it); cache still holds stale f1.
state.folders = [];
state.tasks = [];
console.log("2) after user deletes folder: folders=", state.folders.length, "tasks=", state.tasks.length, "cache still=", state.storage["wx-folder-id"]);

// 3) Next sync must recreate folder + tasks despite the stale cache.
try {
  await syncCalendar(mkBundle("2026-12-19"), s);
} catch (e) {
  console.log("3) sync threw:", e.message);
}
console.log("3) recovered: folders=", state.folders.length, "tasks=", state.tasks.length);
console.log("   cache updated to:", state.storage["wx-folder-id"], "| new folder:", state.folders[0]?.id);
console.log("RESULT:", state.folders.length === 1 && state.tasks.length === 7 ? "PASS (recreated)" : "FAIL (did not recover)");

// 4) Concurrent sync after deletion must create exactly one folder (no duplicates).
state.folders = [];
state.tasks = [];
await Promise.all([
  syncCalendar(mkBundle("2026-12-20"), s),
  syncCalendar(mkBundle("2026-12-20"), s),
]);
console.log("4) concurrent recreate: folders=", state.folders.length, "tasks=", state.tasks.length,
  "| RESULT:", state.folders.length === 1 && state.tasks.length === 7 ? "PASS" : "FAIL");
