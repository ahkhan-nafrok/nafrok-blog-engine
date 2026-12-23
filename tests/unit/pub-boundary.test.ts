import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function files(target: string): string[] {
  const full = path.join(ROOT, target);
  if (statSync(full).isFile()) return [target.replace(/\\/g, "/")];
  return readdirSync(full).flatMap((n) => files(path.join(target, n))).filter((f) => /\.(ts|tsx|mts)$/.test(f));
}
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const importsOf = (f: string) => [...read(f).matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
const offenders = (targets: string[], bad: RegExp) => targets.flatMap(files).flatMap((f) => importsOf(f).filter((i) => bad.test(i)).map((i) => `${f} -> ${i}`));

const ENGINE_4 = [
  "src/engines/publish", "src/schemas/publish", "src/lib/config/engine-4.ts", "src/lib/cloudinary.ts", "src/lib/link-checker.ts", "src/lib/public-api.ts", "src/lib/publish-deps.ts", "src/lib/publish-notify.ts",
  "src/lib/db/pub-collections.ts", "src/lib/db/pub-store.ts", "src/lib/db/pub-source.ts", "src/lib/db/pub-slug-freeze.ts",
  "src/inngest/publish-events.ts", "src/inngest/functions/publish-run.ts", "src/inngest/functions/publish-sweep.ts", "src/inngest/functions/publish-notify.ts",
  "src/app/(admin)/publish", "src/app/api/public", "src/app/api/publish",
];

describe("Engine 4 boundaries", () => {
  it("Engine 4 imports nothing from Engines 1, 2 or 3", () => {
    const bad = /(^|\/)(research|writer|audit|seo)(\/|$)|schemas\/(topic|topic-packet)$|^@\/schemas$|lib\/config\/engine-[123]|(brief|research|writer|seo)-deps|(writer|seo)-model|(writer|seo)-events|lib\/ai\/factory|db\/(articles|topics|brief|research|approval|review)\.repo|db\/packet-source|db\/seo-|db\/(collections|indexes)$/;
    expect(offenders(ENGINE_4, bad)).toEqual([]);
  });

  it("nothing outside Engine 4 imports Engine 4", () => {
    const own = (f: string) => ENGINE_4.some((p) => f === p || f.startsWith(`${p}/`));
    const everythingElse = files("src").filter((f) => !own(f));
    expect(everythingElse.length).toBeGreaterThan(100);
    // The shared admin shell (nav) only links to /publish by address; the inngest index registers the functions.
    const allowed = new Set(["src/inngest/functions/index.ts"]);
    expect(everythingElse.filter((f) => !allowed.has(f)).flatMap((f) => importsOf(f).filter((i) => /engines\/publish|schemas\/publish|config\/engine-4|db\/pub-|publish-deps|publish-events|publish-notify|public-api|lib\/cloudinary|link-checker/.test(i)).map((i) => `${f} -> ${i}`))).toEqual([]);
  });

  it("the engine itself uses no framework, model SDK or database driver", () => {
    expect(offenders(["src/engines/publish"], /^(openai|ai|@ai-sdk\/.*|mongodb|next(\/.*)?|inngest(\/.*)?)$/)).toEqual([]);
  });

  it("Engine 4 uses no model at all", () => {
    expect(ENGINE_4.flatMap(files).filter((f) => /lib\/ai|\/ai\//.test(importsOf(f).join(" ")))).toEqual([]);
  });

  it("only the slug freezer mentions Engine 3's slug ledger", () => {
    const mentions = ENGINE_4.flatMap(files).filter((f) => /seoSlugs/.test(read(f)));
    expect(mentions).toEqual(["src/lib/db/pub-slug-freeze.ts"]);
  });

  it("the slug freezer makes exactly one narrow write: state → frozen on the article's own active row", () => {
    const src = read("src/lib/db/pub-slug-freeze.ts");
    expect(src.match(/\.(updateOne|updateMany|insertOne|insertMany|deleteOne|deleteMany|replaceOne|bulkWrite|findOneAndUpdate|findOneAndDelete|drop)\(/g)).toEqual([".updateOne("]);
    expect(src).toContain("active: true");
    expect(src).toContain("articleId");
    expect(src).toContain('{ $set: { state: "frozen" } }');
  });

  it("outside its own collections, Engine 4 only reads Engines 2 and 3 (source file has no write method)", () => {
    expect(read("src/lib/db/pub-source.ts")).not.toMatch(/\.(insert|update|delete|replace|bulkWrite|findOneAnd|drop|createIndex)/);
    expect(read("src/engines/publish/ports.ts")).toMatch(/interface PublishSource[\s\S]*?\n}/);
    const sourcePort = /export interface PublishSource \{[\s\S]*?\n\}/.exec(read("src/engines/publish/ports.ts"))![0];
    expect(sourcePort).not.toMatch(/\b(insert|update|set|save|write|delete|remove|upsert)\w*\(/);
  });

  it("Engines 1 to 3 never write Engine 4's collections", () => {
    const upstream = ["src/engines/research", "src/engines/writer", "src/engines/seo", "src/lib/db/seo-source.ts", "src/lib/db/seo-store.ts", "src/lib/db/seo-slugs.ts", "src/lib/db/articles.repo.ts"].flatMap(files);
    expect(upstream.filter((f) => /pubStates|pubImages|pubSnapshots|pubPosts|pubSettings/.test(read(f)))).toEqual([]);
  });

  it("no Engine 4 file prints a secret", () => {
    const logs = ENGINE_4.flatMap(files).flatMap((f) => [...read(f).matchAll(/console\.\w+\(([^)]*)\)/g)].map((m) => `${f}: ${m[1]}`));
    expect(logs.filter((l) => /SECRET|API_KEY|TOKEN|creds|apiSecret/i.test(l))).toEqual([]);
  });
});
