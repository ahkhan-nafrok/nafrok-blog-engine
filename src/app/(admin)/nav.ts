/**
 * The admin area is shared by every engine and sits behind ONE login (src/lib/auth). To add a screen for Engine 2, 3
 * or 4: create its page under src/app/(admin)/<name>/, call requireAdmin() at the top of the page and of every server
 * action (tests/unit/admin-guard.test.ts enforces it), then move its entry from SOON to NAV.
 */
export type NavItem = { href: string; label: string; engine: string };

export const NAV: readonly NavItem[] = [
  { href: "/dashboard", label: "Dashboard", engine: "All engines" },
  { href: "/topics", label: "Topics", engine: "Engine 1" },
  { href: "/briefs", label: "Briefs", engine: "Engine 1" },
  { href: "/articles", label: "Articles", engine: "Engine 2" },
  { href: "/seo", label: "SEO", engine: "Engine 3" },
  { href: "/publish", label: "Publish", engine: "Engine 4" },
];

export const SOON: readonly { label: string; engine: string }[] = [
  { label: "Monitoring", engine: "Engine 4" },
];
