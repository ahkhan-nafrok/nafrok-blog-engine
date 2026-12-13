import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV } from "../../src/app/(admin)/nav";
import { seoNoticeFor } from "../../src/app/(admin)/seo/notices";

describe("SEO screens", () => {
  it("shows only messages from the closed list", () => {
    expect(seoNoticeFor("seo_saved")?.tone).toBe("ok");
    expect(seoNoticeFor("<script>alert(1)</script>")).toBeNull();
    expect(seoNoticeFor("constructor")).toBeNull();
    expect(seoNoticeFor("__proto__")).toBeNull();
    expect(seoNoticeFor(undefined)).toBeNull();
  });
  it("is in the navigation under Engine 3", () => {
    expect(NAV).toContainEqual({ href: "/seo", label: "SEO", engine: "Engine 3" });
  });
  it("every server action file for SEO guards each action and validates ids", () => {
    const text = readFileSync("src/app/(admin)/seo/actions.ts", "utf8");
    const actions = (text.match(/^export async function/gm) ?? []).length;
    expect(actions).toBe(3);
    expect((text.match(/await requireAdmin\(\)/g) ?? []).length).toBe(actions);
    expect(text).toMatch(/ARTICLE_ID/);
  });
  it("the detail page renders text as plain text (no raw HTML injection)", () => {
    const text = readFileSync("src/app/(admin)/seo/[articleId]/page.tsx", "utf8");
    expect(text).not.toMatch(/dangerouslySetInnerHTML/);
  });
});
