"use server";

import { redirect } from "next/navigation";
import { requireAdmin, endAdminSession } from "@/lib/auth/session";

export async function logoutAction(): Promise<void> {
  await requireAdmin();
  await endAdminSession();
  redirect("/login");
}
