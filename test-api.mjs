// Verify custom API URL templates and built-in fallback via a mocked fetch.
// Run: node --experimental-strip-types test-api.mjs
const calls = [];
const sample = {
  current: { time: "2026-12-18T12:00", temperature_2m: 20, apparent_temperature: 19, weather_code: 0,
    relative_humidity_2m: 60, wind_speed_10m: 5, wind_direction_10m: 90 },
  daily: { time: ["2026-12-18", "2026-12-19"], weather_code: [0, 3],
    temperature_2m_max: [28, 25], temperature_2m_min: [17, 16], precipitation_probability_max: [10, 40] },
};
globalThis.fetch = async (url) => {
  calls.push(String(url));
  return { ok: true, json: async () => sample };
};
globalThis.nt = {
  context: { place: "settings", language: "zh", theme: { base: "default", dark: false }, layout: "wide", can: {}, user: "u" },
  on() { return () => {}; },
  storage: { get: async () => undefined, set: async () => {}, remove: async () => {}, keys: async () => [] },
  data: async () => ({ user: {}, folders: [], tasks: [], dependencies: [], completions: [], shares: [], people: [] }),
  apply: async () => {}, id: () => "x",
};

const { fetchWeather, DEFAULT_SETTINGS, reverseGeocode } = await import("./src/model.ts");

// 1) Built-in source: no template, calls Open-Meteo (forecast + air).
calls.length = 0;
await fetchWeather({ ...DEFAULT_SETTINGS, lat: 22.27, lon: 113.56 });
console.log("built-in forecast:", calls[0]?.startsWith("https://api.open-meteo.com/v1/forecast?latitude=22.27"));
console.log("built-in air queried:", calls.some((u) => u.includes("air-quality-api.open-meteo.com")));

// 2) Custom template with placeholders: replaced, no air query.
calls.length = 0;
await fetchWeather({ ...DEFAULT_SETTINGS, lat: 31.23, lon: 121.47,
  apiUrl: "https://my.api.com/w?lat={lat}&lon={lon}&days=7" });
console.log("custom placeholders:", calls[0]);
console.log("custom no air query:", !calls.some((u) => u.includes("air-quality")));

// 3) Custom URL without placeholders: coords appended with &.
calls.length = 0;
await fetchWeather({ ...DEFAULT_SETTINGS, lat: 32.06, lon: 118.78,
  apiUrl: "https://my.api.com/weather?token=abc" });
console.log("appended coords:", calls[0]);

// 4) Parsed days keep icon + temp range fields.
calls.length = 0;
const b = await fetchWeather({ ...DEFAULT_SETTINGS, apiUrl: "https://my.api.com/w?lat={lat}&lon={lon}" });
console.log("parsed days:", b.days.length, "first:", b.days[0]?.tempMax, b.days[0]?.tempMin, b.days[0]?.text);

// 5) Reverse geocode: mock a BigDataCloud-style response and verify city name parsing.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => ({ ok: true, json: async () => (
  String(url).includes("bigdatacloud.net")
    ? { city: "珠海市", locality: "香洲区", principalSubdivision: "广东省" }
    : {}
) });
const place = await reverseGeocode(22.28, 113.57);
console.log("reverse geocode name:", place.name, "| adm:", place.adm);
console.log("reverse picked city:", place.name === "珠海市", "| adm correct:", place.adm === "广东省");
globalThis.fetch = realFetch;
