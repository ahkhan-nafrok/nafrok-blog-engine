import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function files(target: string): string[] {
  const full = path.join(ROOT, target);
  if (statSync(full).isFile()) return [target];
  return readdirSync(full).flatMap((n) => files(path.join(target, n))).filter((f) => /\.(ts|tsx|mts)$/.test(f));
}

const importsOf = (f: string) => [...readFileSync(path.join(ROOT, f), "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
const offenders = (targets: string[], bad: RegExp) => targets.flatMap(files).flatMap((f) => importsOf(f).filter((i) => bad.test(i)).map((i) => `${f} -> ${i}`));

const ENGINE_3 = ["src/engines/seo", "src/schemas/seo", "src/lib/config/engine-3.ts", "src/lib/db/seo-source.ts", "src/lib/db/seo-collections.ts", "src/lib/db/seo-slugs.ts", "src/lib/db/seo-store.ts", "src/lib/seo-deps.ts", "src/lib/seo-model.ts", "src/inngest/seo-events.ts", "src/inngest/functions/seo-prepare.ts", "src/inngest/functions/seo-sweep.ts", "src/app/(admin)/seo"];

describe("Engine 3 boundaries", () => {
  it("Engine 3 imports nothing from Engines 1 or 2", () => {
    const bad = /(^|\/)(research|writer|audit)(\/|$)|schemas\/(topic|topic-packet)$|^@\/schemas$|lib\/config\/engine-[12]|(brief|research|writer)-deps|writer-model|writer-events|lib\/ai\/factory|db\/(articles|topics|brief|research|approval|review)\.repo|db\/packet-source|db\/(collections|indexes)$/;
    expect(offenders(ENGINE_3, bad)).toEqual([]);
  });

  it("nothing outside Engine 3 imports Engine 3", () => {
    const own = (f: string) => ENGINE_3.some((p) => f === p || f.startsWith(`${p}/`));
    const everythingElse = files("src").filter((f) => !own(f.replace(/\\/g, "/")));
    expect(everythingElse.length).toBeGreaterThan(100);
    expect(everythingElse.flatMap((f) => importsOf(f).filter((i) => /engines\/seo|schemas\/seo|config\/engine-3|db\/seo-/.test(i)).map((i) => `${f} -> ${i}`))).toEqual([]);
  });

  it("the engine itself uses no framework, vendor SDK or database driver", () => {
    expect(offenders(["src/engines/seo"], /^(openai|ai|@ai-sdk\/.*|mongodb|next(\/.*)?|inngest(\/.*)?)$/)).toEqual([]);
  });
});
