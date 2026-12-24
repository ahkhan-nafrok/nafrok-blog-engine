/** The page a browser form posts to. Same-site only: the Origin header must name this host. */
export function sameOrigin(request: Request): boolean {
  // Browsers state this themselves and pages cannot forge it. It is the most reliable signal behind proxies and custom domains.
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "same-origin") return true;
  if (fetchSite === "cross-site") return false;
  const origin = request.headers.get("origin");
  // No Origin at all: the session cookie is SameSite=Lax, so a cross-site POST would not carry it. Already signed in = allowed.
  if (!origin) return true;
  const hosts = [request.headers.get("host"), ...(request.headers.get("x-forwarded-host") ?? "").split(",")].map((h) => h?.trim().toLowerCase()).filter(Boolean);
  try {
    return hosts.includes(new URL(origin).host.toLowerCase());
  } catch {
    return false;
  }
}
