/**
 * Redirect test (decides how Phase B reads competitor pages). Uses your SAVED fixtures: no SERP credits.
 *
 *   npm run serp:redirect-probe              classify every link in tests/fixtures/serp/*.raw.json (no network)
 *   npm run serp:redirect-probe -- --follow  also fetch up to 3 Google-redirect links, one polite request each
 *
 * Verdicts:
 *   direct / unwrapped   the real page URL is known without visiting Google -> Phase B can fetch the page itself
 *   google-redirect      the link only works through Google -> try --follow to see where it lands
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describeLinks } from "@/tools/serp/brightdata";

const FIXTURES = path.resolve("tests/fixtures/serp");
const limits = JSON.parse(readFileSync(path.resolve("config/engine-1/limits.json"), "utf8")) as {
  webFetch: { userAgent: string; timeoutMs: number; maxRequestsPerSecondPerDomain: number };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function follow(start: string): Promise<string> {
  let url = start;
  for (let hop = 1; hop <= 5; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": limits.webFetch.userAgent },
      signal: AbortSignal.timeout(limits.webFetch.timeoutMs),
    });
    await res.body?.cancel();
    const location = res.headers.get("location");
    console.log(`    hop ${hop}: ${res.status} ${url}${location ? `  ->  ${location}` : ""}`);
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString();
      await sleep(Math.ceil(1000 / limits.webFetch.maxRequestsPerSecondPerDomain));
      continue;
    }
    const host = new URL(url).hostname;
    return res.status === 200 && !/(^|\.)google\./.test(host)
      ? `REAL PAGE reachable (${host})`
      : `NOT a usable page (final status ${res.status}, host ${host})`;
  }
  return "gave up after 5 hops";
}

async function main(): Promise<void> {
  const doFollow = process.argv.includes("--follow");
  const files = readdirSync(FIXTURES).filter((f) => f.endsWith(".raw.json"));
  if (files.length === 0) throw new Error(`No *.raw.json fixtures in ${FIXTURES}`);
  const counts: Record<string, number> = {};
  const toFollow: string[] = [];

  for (const file of files) {
    const raw: unknown = JSON.parse(readFileSync(path.join(FIXTURES, file), "utf8"));
    const links = describeLinks(raw);
    console.log(`\n${file}: ${links.length} organic links`);
    for (const l of links) {
      counts[l.kind] = (counts[l.kind] ?? 0) + 1;
      console.log(`  [${l.kind}] ${l.domain}  raw=${l.rawLink.slice(0, 110)}`);
      if (l.kind === "google-redirect" && toFollow.length < 3) toFollow.push(l.resolved);
    }
  }

  console.log("\nSummary:", counts);
  if (doFollow) {
    if (toFollow.length === 0) console.log("Nothing to follow: no google-redirect links found.");
    for (const url of toFollow) {
      console.log(`\nFollowing ${url}`);
      console.log(`  verdict: ${await follow(url)}`);
      await sleep(1500);
    }
  } else if (toFollow.length > 0) {
    console.log(`${toFollow.length}+ links only work through Google. Run again with: -- --follow`);
  }
  console.log(
    (counts["google-redirect"] ?? 0) === 0
      ? "\nVERDICT: real URLs are available. Phase B can read competitor headings directly."
      : "\nVERDICT: some links need Google. Read the --follow result before building Phase B step 2.",
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});