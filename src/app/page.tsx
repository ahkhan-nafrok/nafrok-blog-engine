import { redirect } from "next/navigation";

/** The admin dashboard is the home page; a visitor without a session is sent on to /login from there. */
export default function Home() {
  redirect("/dashboard");
}
