import { redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth/session";
import { loginAction } from "./actions";

const MESSAGES: Record<string, string> = {
  invalid: "Wrong email or password.",
  locked: "Too many wrong attempts. Try again in 15 minutes.",
  unavailable: "Sign-in is temporarily unavailable. Try again shortly.",
  not_configured: "Admin sign-in is not configured. Set ADMIN_EMAIL, ADMIN_PASSWORD and AUTH_SECRET.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  if (await getAdminSession()) redirect("/dashboard");
  const { e } = await searchParams;
  const message = e && Object.hasOwn(MESSAGES, e) ? MESSAGES[e] : null;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="text-xl font-semibold tracking-tight">NAFROK Blog Engine</h1>
      <p className="mt-1 text-sm text-neutral-500">Admin sign-in</p>
      {message ? (
        <p role="alert" className="mt-5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {message}
        </p>
      ) : null}
      <form action={loginAction} className="mt-5 space-y-4">
        <label className="block text-sm">
          <span className="text-neutral-700">Email</span>
          <input
            name="email"
            type="email"
            required
            autoComplete="username"
            maxLength={254}
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
          />
        </label>
        <label className="block text-sm">
          <span className="text-neutral-700">Password</span>
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            maxLength={256}
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-neutral-900"
          />
        </label>
        <button className="w-full rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-700">Sign in</button>
      </form>
    </main>
  );
}
