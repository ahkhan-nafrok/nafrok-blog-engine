import type { SourceRef, TopicType } from "@/schemas";
import type { FeedResult } from "@/tools/feeds/types";
import type { RawCandidate } from "@/tools/registry/types";
import type { SitemapResult } from "@/tools/sitemap/types";
import type { SerpResponse } from "@/tools/serp/types";

const DAY_MS = 86_400_000;

const tidy = (s: string, max = 150) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export type SeedInput = { phrase: string; type: TopicType; priority: number };

/**
 * Step A2 for one seed. The seed itself is ALWAYS a candidate (it is our own text and needs no SERP call);
 * related searches and People-also-ask add more when the SERP answered.
 */
export function candidatesFromSerp(seed: SeedInput, res: SerpResponse | null, now: Date): RawCandidate[] {
  const base = { seedPhrase: seed.phrase, priority: seed.priority, seenAt: now };
  const out: RawCandidate[] = [
    { keyword: seed.phrase, type: seed.type, source: { kind: "seed", name: "seeds.json", ...base } },
  ];
  if (!res) return out;
  const add = (list: string[], kind: SourceRef["kind"], name: string) => {
    for (const raw of list) {
      const keyword = tidy(raw);
      if (keyword.length >= 3) out.push({ keyword, type: "evergreen", source: { kind, name, ...base } });
    }
  };
  add(res.relatedSearches, "serp_related", "Google related searches");
  add(res.peopleAlsoAsk, "serp_paa", "Google People also ask");
  return out;
}

/** A readable phrase from a URL slug, or null when it does not look like an article. */
export function phraseFromUrl(loc: string): string | null {
  let path: string;
  try {
    path = new URL(loc).pathname;
  } catch {
    return null;
  }
  const segs = path.split("/").filter(Boolean);
  const last = segs.at(-1);
  if (!last) return null;
  let slug = last;
  try {
    slug = decodeURIComponent(last);
  } catch {
    /* keep raw */
  }
  const phrase = slug
    .replace(/\.(html?|php|aspx?)$/i, "")
    .replace(/[-_+]+/g, " ")
    .split(" ")
    .filter((w) => w && !/^\d+$/.test(w))
    .join(" ")
    .toLowerCase()
    .trim();
  const n = phrase.split(" ").length;
  return n >= 2 && n <= 15 && !/^(tag|category|author|page)\b/.test(phrase) ? phrase : null;
}

/**
 * New competitor posts (lastmod inside the freshness window). Undated URLs are skipped. Newest 50 only.
 * Typed `evergreen`: a recent lastmod does not make a topic trending. The source stays `competitor_sitemap`
 * and still counts as an independent source for evidence strength.
 */
export function candidatesFromSitemap(
  res: SitemapResult,
  competitorName: string,
  now: Date,
  freshnessDays: number,
): RawCandidate[] {
  const since = now.getTime() - freshnessDays * DAY_MS;
  return res.urls
    .filter((u) => u.lastmod && u.lastmod.getTime() >= since && u.lastmod <= now)
    .sort((a, b) => (b.lastmod?.getTime() ?? 0) - (a.lastmod?.getTime() ?? 0))
    .flatMap((u) => {
      const keyword = phraseFromUrl(u.loc);
      return keyword
        ? [{ keyword, type: "evergreen" as const, source: { kind: "competitor_sitemap" as const, name: competitorName, url: u.loc, seenAt: now } }]
        : [];
    })
    .slice(0, 50);
}

/** Feed items inside the freshness window (undated items only for regulatory feeds). Titles are cleaned upstream. */
export function candidatesFromFeed(
  res: FeedResult,
  source: { name: string; type: "trending" | "regulatory" },
  now: Date,
  freshnessDays: number,
): RawCandidate[] {
  const since = now.getTime() - freshnessDays * DAY_MS;
  return res.items
    .filter((i) => i.title.length >= 8 && (i.publishedAt ? i.publishedAt.getTime() >= since && i.publishedAt <= now : source.type === "regulatory"))
    .slice(0, 50)
    .map((i) => ({
      keyword: tidy(i.title, 120),
      type: source.type,
      source: { kind: "feed" as const, name: source.name, url: i.link, seenAt: i.publishedAt ?? now },
    }));
}
