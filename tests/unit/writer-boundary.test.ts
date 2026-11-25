import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A second guard behind the ESLint rule: Engine 1 and Engine 2 never import each other (file 04, section 3.1).
 * Reads source text, so it also catches a relative import that a lint pattern might miss.
 */
const ROOT = process.cwd();

function files(dir: string): string[] {
  let out: string[] = [];
  try {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      out = statSync(p).isDirectory() ? out.concat(files(p)) : out.concat(/\.(ts|tsx|mts)$/.test(name) ? [p] : []);
    }
  } catch {
    /* folder may not exist yet */
  }
  return out;
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
}

const offenders = (dir: string, bad: RegExp) =>
  files(join(ROOT, dir)).flatMap((f) => importsOf(f).filter((i) => bad.test(i)).map((i) => `${f.replace(ROOT, "")} -> ${i}`));

describe("engine boundaries", () => {
  it("the writer imports nothing from the research, seo or audit engines, and no Engine 1 config or wiring", () => {
    const bad = /(^|\/)engines\/(research|seo|audit)(\/|$)|(^|\/)\.\.\/research(\/|$)|lib\/config\/engine-1|lib\/(brief|research)-deps|lib\/ai\/factory/;
    expect(offenders("src/engines/writer", bad)).toEqual([]);
    expect(offenders("src/schemas/writer", bad)).toEqual([]);
  });
  it("the writer uses no vendor SDK, no raw database driver and no framework", () => {
    expect(offenders("src/engines/writer", /^(openai|ai|@ai-sdk\/.*|mongodb|next(\/.*)?|inngest(\/.*)?)$/)).toEqual([]);
  });
  it("the research engine imports nothing from the writer", () => {
    expect(offenders("src/engines/research", /engines\/writer|schemas\/writer|writer-deps|lib\/db\/(articles|packet-source)/)).toEqual([]);
  });
  it("the shared Engine 1 files do not import the writer", () => {
    for (const f of ["src/schemas/index.ts", "src/schemas/topic-packet.ts", "src/schemas/topic.ts", "src/lib/db/topics.repo.ts", "src/lib/db/brief.repo.ts"]) {
      expect(importsOf(join(ROOT, f)).filter((i) => /writer|articles/.test(i)), f).toEqual([]);
    }
  });
});
