import { z } from "zod";

/** Shapes of config/engine-4/*.json. Imported by direct path, never through the shared schemas barrel. */
const base = { version: z.number().int().positive(), description: z.string().optional() };
const posInt = z.number().int().positive();
const https = z.url({ protocol: /^https$/, hostname: z.regexes.domain });
const profileUrl = z.union([https, z.string().regex(/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/, "mailto: address")]);
const handle = z.string().regex(/^@[A-Za-z0-9_]{1,15}$/, "like @name").nullable();

export const PubLimits = z.strictObject({
  ...base,
  /** Master switch. false stops every publish; the pause flag in pubSettings does the same from the screen. */
  enabled: z.boolean(),
  images: z.strictObject({
    maxBytes: posInt,
    minWidth: posInt,
    minHeight: posInt,
    maxSide: posInt,
    types: z.array(z.enum(["image/jpeg", "image/png", "image/webp"])).min(1),
    folder: z.string().regex(/^[a-z0-9-]+$/),
    altMaxChars: posInt,
  }),
  schedule: z.strictObject({ minLeadMinutes: z.number().int().min(1), maxLeadDays: posInt }),
  publish: z.strictObject({ leaseMinutes: posInt, maxCrashes: z.number().int().min(0), sweepBatch: posInt }),
  linkCheck: z.strictObject({ timeoutMs: posInt, maxRedirects: z.number().int().min(0).max(10), maxLinks: posInt }),
  api: z.strictObject({ listDefault: posInt, listMax: posInt, rssItems: posInt }),
  history: z.strictObject({ keep: posInt }),
});
export type PubLimits = z.infer<typeof PubLimits>;

const size = z.strictObject({ width: posInt, height: posInt });

export const PubPresentation = z.strictObject({
  ...base,
  blogPath: z.string().regex(/^\/[a-z0-9-]+(\/[a-z0-9-]+)*$/, "path like /blog, no trailing slash"),
  locale: z.string().regex(/^[a-z]{2}_[A-Z]{2}$/, "like en_IN"),
  utcOffset: z.string().regex(/^[+-]\d{2}:\d{2}$/, "like +05:30"),
  readingWordsPerMinute: posInt,
  images: z.strictObject({
    social: size,
    jsonLd: z.array(z.strictObject({ ratio: z.string().regex(/^\d+:\d+$/), width: posInt, height: posInt })).min(1),
    hero: z.strictObject({ width: posInt }),
    card: size,
  }),
  twitter: z.strictObject({ site: handle, creator: handle }),
  facebookAppId: z.string().regex(/^\d{5,20}$/).nullable(),
  author: z.strictObject({ sameAs: z.array(https) }),
  authorLinks: z.array(z.strictObject({ label: z.string().regex(/^[A-Z]{3,12}$/), url: profileUrl })).min(1),
  rss: z.strictObject({ title: z.string().min(1), description: z.string().min(1) }),
});
export type PubPresentation = z.infer<typeof PubPresentation>;
