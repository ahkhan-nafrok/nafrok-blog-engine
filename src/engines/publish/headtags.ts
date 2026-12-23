import type { HeadTag } from "@/schemas/publish/snapshot";

export type HeadArgs = {
  titleTag: string;
  description: string;
  robots: string;
  canonicalUrl: string;
  siteName: string;
  locale: string;
  author: { name: string; url?: string | undefined };
  og: { title: string; description: string };
  twitter: { card: string; title: string; description: string; site: string | null; creator: string | null };
  facebookAppId: string | null;
  section: string;
  tags: string[];
  image: { socialUrl: string; width: number; height: number; alt: string };
  dates: { publishedAt: string; modifiedAt: string } | null;
};

const meta = (key: "name" | "property", name: string, content: string): HeadTag => ({ tag: "meta", attrs: { [key]: name, content } });
const link = (attrs: Record<string, string>): HeadTag => ({ tag: "link", attrs });

/** URL of the blog index, taken from the post address (".../blog/<slug>" gives ".../blog"). */
export function blogUrlOf(canonicalUrl: string): string {
  return canonicalUrl.slice(0, canonicalUrl.lastIndexOf("/"));
}

/**
 * The complete head of a post as a flat list the site prints as it is (strings are raw; the site must escape them when
 * it prints). `meta keywords` is left out on purpose: search engines ignore it and it shows competitors your targets.
 */
export function buildHead(a: HeadArgs): { title: string; tags: HeadTag[] } {
  const t: HeadTag[] = [
    meta("name", "description", a.description),
    meta("name", "robots", a.robots),
    link({ rel: "canonical", href: a.canonicalUrl }),
    meta("name", "author", a.author.name),
  ];
  if (a.author.url) t.push(link({ rel: "author", href: a.author.url }));
  t.push(link({ rel: "alternate", type: "application/rss+xml", title: `${a.siteName} Blog`, href: `${blogUrlOf(a.canonicalUrl)}/rss.xml` }));

  t.push(
    meta("property", "og:type", "article"),
    meta("property", "og:site_name", a.siteName),
    meta("property", "og:locale", a.locale),
    meta("property", "og:url", a.canonicalUrl),
    meta("property", "og:title", a.og.title),
    meta("property", "og:description", a.og.description),
    meta("property", "og:image", a.image.socialUrl),
    meta("property", "og:image:secure_url", a.image.socialUrl),
    meta("property", "og:image:type", "image/jpeg"),
    meta("property", "og:image:width", String(a.image.width)),
    meta("property", "og:image:height", String(a.image.height)),
    meta("property", "og:image:alt", a.image.alt),
  );
  if (a.dates) t.push(meta("property", "article:published_time", a.dates.publishedAt), meta("property", "article:modified_time", a.dates.modifiedAt));
  if (a.author.url) t.push(meta("property", "article:author", a.author.url));
  t.push(meta("property", "article:section", a.section));
  for (const tag of a.tags) t.push(meta("property", "article:tag", tag));

  t.push(
    meta("name", "twitter:card", a.twitter.card),
    meta("name", "twitter:title", a.twitter.title),
    meta("name", "twitter:description", a.twitter.description),
    meta("name", "twitter:image", a.image.socialUrl),
    meta("name", "twitter:image:alt", a.image.alt),
  );
  if (a.twitter.site) t.push(meta("name", "twitter:site", a.twitter.site));
  if (a.twitter.creator) t.push(meta("name", "twitter:creator", a.twitter.creator));
  if (a.facebookAppId) t.push(meta("property", "fb:app_id", a.facebookAppId));
  return { title: a.titleTag, tags: t };
}

const valueOf = (tags: HeadTag[], key: "name" | "property", name: string): string | undefined =>
  tags.find((x) => x.tag === "meta" && x.attrs[key] === name)?.attrs.content;
const linkOf = (tags: HeadTag[], rel: string): string | undefined => tags.find((x) => x.tag === "link" && x.attrs.rel === rel)?.attrs.href;

const isHttps = (v: string | undefined) => {
  try {
    return !!v && new URL(v).protocol === "https:";
  } catch {
    return false;
  }
};

/** Problems that would make a share card or a search result wrong. Empty list = fine. `baseUrl` is the site address from config. */
export function headProblems(head: { title: string; tags: HeadTag[] }, baseUrl: string, opts: { requireDates: boolean; blogPath?: string; expectedCanonical?: string }): string[] {
  const p: string[] = [];
  if (!head.title.trim()) p.push("title is empty");
  for (const n of ["description", "robots", "author", "twitter:card", "twitter:title", "twitter:description", "twitter:image", "twitter:image:alt"]) {
    if (!valueOf(head.tags, "name", n)?.trim()) p.push(`missing ${n}`);
  }
  for (const n of ["og:type", "og:site_name", "og:locale", "og:url", "og:title", "og:description", "og:image", "og:image:secure_url", "og:image:width", "og:image:height", "og:image:alt", "article:section"]) {
    if (!valueOf(head.tags, "property", n)?.trim()) p.push(`missing ${n}`);
  }
  if (opts.requireDates) for (const n of ["article:published_time", "article:modified_time"]) if (!valueOf(head.tags, "property", n)) p.push(`missing ${n}`);
  const canonical = linkOf(head.tags, "canonical");
  if (!isHttps(canonical)) p.push("canonical is not an absolute https address");
  else if (new URL(canonical!).host !== new URL(baseUrl).host) p.push(`canonical host ${new URL(canonical!).host} is not the site host ${new URL(baseUrl).host}`);
  if (canonical && opts.blogPath && !canonical.startsWith(`${baseUrl.replace(/\/+$/, "")}${opts.blogPath}/`)) p.push(`canonical is not under ${opts.blogPath}/ (Engine 3's blog path and Engine 4's differ)`);
  if (canonical && opts.expectedCanonical && canonical !== opts.expectedCanonical) p.push(`canonical ${canonical} is not the post address ${opts.expectedCanonical}`);
  if (canonical && valueOf(head.tags, "property", "og:url") !== canonical) p.push("og:url differs from the canonical address");
  for (const n of ["og:image", "og:image:secure_url"]) if (!isHttps(valueOf(head.tags, "property", n))) p.push(`${n} is not an absolute https address`);
  if (!isHttps(valueOf(head.tags, "name", "twitter:image"))) p.push("twitter:image is not an absolute https address");
  return p;
}
