import Link from "next/link";
import type { ReactNode } from "react";
import { requireAdmin } from "@/lib/auth/session";
import { logoutAction } from "./actions";
import { NAV, SOON } from "./nav";

/**
 * Shell for every engine's screens. The layout check is a convenience (it keeps the shell from rendering for a
 * stranger); the REAL protection is requireAdmin() inside each page and action, because layouts are not re-run on
 * every navigation.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <span className="text-sm font-semibold tracking-tight">NAFROK Blog Engine</span>
          <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="text-neutral-700 hover:text-neutral-950" title={n.engine}>
                {n.label}
              </Link>
            ))}
            {SOON.map((n) => (
              <span key={n.label} className="cursor-default text-neutral-400" title={`${n.engine}: not built yet`}>
                {n.label}
              </span>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-neutral-500">
            <span className="hidden sm:inline">{admin.email}</span>
            <form action={logoutAction}>
              <button className="rounded-md border border-neutral-300 px-2.5 py-1 text-neutral-700 hover:bg-neutral-50">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
