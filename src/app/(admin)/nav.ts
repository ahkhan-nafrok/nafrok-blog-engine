/**
 * The admin area is shared by every engine and sits behind ONE login (src/lib/auth). To add a screen for Engine 2, 3
 * or 4: create its page under src/app/(admin)/<name>/, call requireAdmin() at the top of the page and of every server
 * action (tests/unit/admin-guard.test.ts enforces it), then move its entry from SOON to NAV.
 */
export type NavItem = { href: string; label: string; engine: string };

export const NAV: readonly NavItem[] = [
  { href: "/dashboard", label: "Dashboard", engine: "All engines" },
  { href: "/briefs", label: "Briefs", engine: "Engine 1" },
  { href: "/topics", label: "Topics", engine: "Engine 1" },
];

export const SOON: readonly { label: string; engine: string }[] = [
  { label: "Articles", engine: "Engines 2 and 3" },
  { label: "Audits", engine: "Engine 4" },
  { label: "Monitoring", engine: "Engine 4" },
];
