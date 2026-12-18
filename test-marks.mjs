// Verify legacy calendar marks are cleaned up once, and weather runs in task mode only.
// Run: node --experimental-strip-types test-marks.mjs
const state = { storage: {}, tasks: [], marks: {}, markSets: 0 };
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
      }
    }
  },
  id: () => `id-${++seq}`,
  marks: {
    set: async (payload) => {
      state.markSets++;
      await Promise.resolve();
      for (const [day, mark] of Object.entries(payload)) {
        if (mark === null) delete state.marks[day];
        else state.marks[day] = mark;
      }
    },
    list: async () => Object.entries(state.marks).map(([day, mark]) => ({ day, mark })),
  },
};

const { syncDisplay, clearMarks, DEFAULT_SETTINGS } = await import("./src/model.ts");

function mkBundle(today, code = 0) {
  const d = new Date(today + "T00:00:00Z");
  const dates = [];
  for (let i = 0; i < 7; i++) {
    const x = new Date(d);
    x.setUTCDate(x.getUTCDate() + i);
    dates.push(x.toISOString().slice(0, 10));
  }
  return {
    now: {}, days: dates.map((date) => ({ date, tempMax: 28, tempMin: 10, code, text: "晴", precip: "0" })),
    air: null, fetchedAt: Date.now(), cityName: "珠海",
  };
}

const s = { ...DEFAULT_SETTINGS, sync: true };

// Simulate leftover marks written by an older version on a real device.
state.marks["2026-12-18"] = { text: "晴4°", color: "warn" };
state.marks["2026-12-19"] = { text: "多云9°", color: "warn" };
state.storage["wx-mark-days"] = ["2026-12-18", "2026-12-19"];

// One sync should clear all stale marks AND write pure task-mode schedule.
await syncDisplay(mkBundle("2026-12-18"), s);
console.log("marks left after first sync:", Object.keys(state.marks).length, "(expect 0)");
console.log("tasks after first sync:", state.tasks.length, "(expect 7)");
console.log("mark set calls:", state.markSets, "(expect 1)");

// Subsequent syncs must not re-touch marks (ledger removed) and keep 7 tasks.
await syncDisplay(mkBundle("2026-12-19"), s);
await syncDisplay(mkBundle("2026-12-20"), s);
console.log("marks left after more syncs:", Object.keys(state.marks).length, "(expect 0)");
console.log("mark set calls unchanged:", state.markSets, "(expect 1)");
console.log("tasks still:", state.tasks.length, "(expect 7)");
console.log("task title sample:", state.tasks[0]?.title);

// clearMarks is a no-op when there is nothing to clear.
await clearMarks();
console.log("mark set calls after idle clear:", state.markSets, "(expect 1)");

// api 1.0 host without nt.marks: cleanup must still succeed by dropping the ledger.
state.storage["wx-mark-days"] = ["2026-12-24"];
const savedMarks = globalThis.nt.marks;
delete globalThis.nt.marks;
await clearMarks();
console.log("ledger dropped on api 1.0 host:", state.storage["wx-mark-days"] === undefined, "(expect true)");
globalThis.nt.marks = savedMarks;
