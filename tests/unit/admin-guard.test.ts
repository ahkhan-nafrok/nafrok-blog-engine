import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every engine's screens live under src/app/(admin). This test fails when a page, route handler or server action
 * there forgets requireAdmin(), so adding Engine 2, 3 or 4 screens cannot silently ship them unprotected.
 */

type File = { rel: string; text: string };

/** Pure: returns the problems found in a set of files (relative paths use forward slashes). */
export function findUnguarded(files: File[]): string[] {
  const problems: string[] = [];
  const guards = (t: string) => (t.match(/\brequireAdmin\(/g) ?? []).length;
  for (const f of files) {
    const inAdmin = f.rel.startsWith("(admin)/");
    const base = path.posix.basename(f.rel);
    if (inAdmin && /^page\.tsx?$/.test(base) && guards(f.text) < 1) problems.push(`${f.rel}: page without requireAdmin()`);
    if (inAdmin && /^layout\.tsx?$/.test(base) && guards(f.text) < 1) problems.push(`${f.rel}: layout without requireAdmin()`);
    if (/^route\.tsx?$/.test(base)) {
      const publicRoute = f.rel === "api/health/route.ts" || f.rel === "api/inngest/route.ts";
      // Engine 4's read-only API for nafrok.com: guarded by a bearer token instead of the admin session.
      if (f.rel.startsWith("api/public/")) {
        if ((f.text.match(/\brequirePublicToken\(/g) ?? []).length < 1) problems.push(`${f.rel}: public route without requirePublicToken()`);
        if (guards(f.text) > 0) problems.push(`${f.rel}: public route must not use the admin session`);
      } else if (!publicRoute && guards(f.text) < 1) problems.push(`${f.rel}: route handler without requireAdmin()`);
    }
    if (/^actions\.tsx?$/.test(base) && !f.rel.startsWith("login/")) {
      const exported = (f.text.match(/^export\s+async\s+function\s/gm) ?? []).length;
      if (guards(f.text) < exported) problems.push(`${f.rel}: ${exported} exported action(s) but only ${guards(f.text)} requireAdmin() call(s)`);
    }
  }
  return problems;
}

function readApp(): File[] {
  const root = path.resolve("src/app");
  return (readdirSync(root, { recursive: true }) as string[])
    .map((p) => p.replace(/\\/g, "/"))
    .filter((p) => /\.(ts|tsx)$/.test(p))
    .map((rel) => ({ rel, text: readFileSync(path.join(root, rel), "utf8") }));
}

describe("admin guard", () => {
  it("every admin page, layout, route handler and server action calls requireAdmin()", () => {
    expect(findUnguarded(readApp())).toEqual([]);
  });

  it("the check itself catches the mistakes it exists for", () => {
    expect(findUnguarded([{ rel: "(admin)/articles/page.tsx", text: "export default function P() {}" }])).toHaveLength(1);
    expect(findUnguarded([{ rel: "(admin)/audits/layout.tsx", text: "export default function L() {}" }])).toHaveLength(1);
    expect(findUnguarded([{ rel: "api/topics/route.ts", text: "export async function GET() {}" }])).toHaveLength(1);
    expect(
      findUnguarded([
        { rel: "(admin)/topics/actions.ts", text: "export async function a() { await requireAdmin(); }\nexport async function b() {}" },
      ]),
    ).toHaveLength(1);
  });

  it("public API routes need the token guard, and nothing else", () => {
    expect(findUnguarded([{ rel: "api/public/posts/route.ts", text: "export async function GET() {}" }])).toHaveLength(1);
    expect(findUnguarded([{ rel: "api/public/posts/route.ts", text: "const d = requirePublicToken(r);" }])).toEqual([]);
    expect(findUnguarded([{ rel: "api/public/posts/route.ts", text: "requirePublicToken(r); await requireAdmin();" }])).toHaveLength(1);
    expect(findUnguarded([{ rel: "api/publish/images/route.ts", text: "export async function POST() {}" }])).toHaveLength(1);
  });

  it("the check accepts guarded files and the two public routes and the login action", () => {
    expect(
      findUnguarded([
        { rel: "(admin)/topics/page.tsx", text: "await requireAdmin();" },
        { rel: "api/health/route.ts", text: "export function GET() {}" },
        { rel: "api/inngest/route.ts", text: "export const x = 1" },
        { rel: "login/actions.ts", text: "export async function loginAction() {}" },
        { rel: "(admin)/topics/actions.ts", text: "export async function a() { await requireAdmin(); }" },
      ]),
    ).toEqual([]);
  });
});
