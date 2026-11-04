import { readFile } from "node:fs/promises";

const dir = "tests/fixtures/serp/";
const load = async (name: string) =>
  JSON.parse(await readFile(`${dir}${name}.raw.json`, "utf8"));

const bad = await load("erp-implementation-steps-for-small-business");
console.log("status_code:", bad.status_code);
console.log("header keys:", Object.keys(bad.headers ?? {}).join(", "));
console.log("body (first 400 chars):", String(bad.body).slice(0, 400));

const ok = await load("how-to-choose-a-crm-for-small-business");
const paa = JSON.parse(ok.body).people_also_ask;
console.log("\nPAA is array:", Array.isArray(paa), " length:", Array.isArray(paa) ? paa.length : "n/a");
const first = Array.isArray(paa) ? paa[0] : paa;
console.log("first PAA entry keys:", first && typeof first === "object" ? Object.keys(first).join(", ") : typeof first);
console.log("first PAA question:", first?.question ?? first?.text ?? first?.title ?? "(unknown field)");