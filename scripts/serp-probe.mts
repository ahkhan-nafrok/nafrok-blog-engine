// Calls Bright Data once per query, saves the RAW response as a fixture, prints a shape summary.
// Never prints the key. Each query costs 1 credit.
import { mkdir, writeFile } from "node:fs/promises";
import { readEnv, serpEnvSchema } from "../src/lib/env";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const env = readEnv(serpEnvSchema);
if (!env.SERP_API_KEY) throw new Error("SERP_API_KEY is missing in .env.local");
const zone = process.env.SERP_ZONE ?? "nafrok_serp";
const queries = process.argv.slice(2);
if (queries.length === 0) throw new Error('usage: npm run serp:probe -- "query one" "query two"');

await mkdir("tests/fixtures/serp", { recursive: true });

for (const q of queries) {
  const url =
    `https://www.google.com/search?q=${encodeURIComponent(q)}&brd_json=1&gl=IN&hl=en` +
    `&location=India&uule=${encodeURIComponent("w CAIQICIFSW5kaWE")}`;
  const res = await fetch("https://api.brightdata.com/request", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.SERP_API_KEY}` },
    body: JSON.stringify({ zone, url, format: "json", data_format: "parsed" }),
  });
  const text = await res.text();
  let raw: unknown = text;
  try {
    raw = JSON.parse(text);
  } catch {
    /* keep text */
  }

  const slug = q.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  await writeFile(`tests/fixtures/serp/${slug}.raw.json`, JSON.stringify(raw, null, 2));

  let payload: unknown = raw;
  let wrapped = false;
  if (isObj(raw) && typeof raw.body === "string") {
    try {
      payload = JSON.parse(raw.body);
      wrapped = true;
    } catch {
      /* body was not JSON */
    }
  }

  console.log(`\n== "${q}"  http=${res.status}  wrapped=${wrapped}`);
  if (!isObj(payload)) {
    console.log("   response is not a JSON object");
    continue;
  }
  const organic = Array.isArray(payload.organic) ? payload.organic : [];
  const related = Array.isArray(payload.related) ? payload.related : [];
  const paaKeys = Object.keys(payload).filter((k) => /people|question|paa|faq/i.test(k));
  const gotoCount = organic.filter(
    (r) => isObj(r) && typeof r.link === "string" && r.link.includes("google.com/goto"),
  ).length;
  console.log("   top-level keys:", Object.keys(payload).join(", "));
  console.log(`   organic=${organic.length} (goto redirects: ${gotoCount})  related=${related.length}`);
  console.log("   PAA-like keys:", paaKeys.length ? paaKeys.join(", ") : "NONE");
}