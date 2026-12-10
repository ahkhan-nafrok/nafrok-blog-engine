import type { SeoRules } from "@/schemas/seo/config";
import { plainText } from "../analyse/text";

/** A failed check. `retryable` failures can be fixed by asking the model again; the others stop the packet and wait for a person. */
export type Failure = { id: string; message: string; retryable: boolean };

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Words that over-promise. Allowed only when the article's own title already uses them. */
const SUPERLATIVES = /\b(?:best|ultimate|guaranteed?|number one|proven|perfect|revolutionary|secret|instantly|foolproof)\b|\bno\.? ?1\b|100%/gi;
/** Text that tries to steer the pipeline, carries markup or links. Model fields hold plain words only. */
const INJECTION = /ignore (all |any |the )?(previous|prior|above)|system prompt|you are now|<\s*\/?\s*[a-z][^>]*>|javascript:|https?:\/\/|www\.|\{\{|\}\}|```/i;

export const looksInjected = (t: string): boolean => INJECTION.test(t);

export function lengthProblem(text: string, min: number, max: number): string | null {
  if (text.length < min) return `${text.length} characters, under the ${min} minimum`;
  if (text.length > max) return `${text.length} characters, over the ${max} maximum`;
  return null;
}

/** Whole numbers as written, with thousands commas removed, so "1,000" and "1000" match and "2" never matches inside "2026". */
const numbersIn = (t: string): string[] => (t.match(/\d+(?:[,.]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));

/** S6: promises and invented numbers. Returns a short reason, or null when the text is fine. */
export function claimProblem(text: string, article: { title: string; body: string; summary: string }): string | null {
  const title = article.title.toLowerCase();
  for (const m of text.matchAll(SUPERLATIVES)) {
    if (!title.includes(m[0].toLowerCase())) return `"${m[0]}" promises more than the article does`;
  }
  const known = new Set(numbersIn(plainText(`${article.title} ${article.summary} ${article.body}`)));
  const missing = numbersIn(text).filter((n) => !known.has(n));
  if (missing.length) return `the number ${missing.map((n) => `"${n}"`).join(", ")} is not in the article`;
  return null;
}

export function slugProblem(slug: string): string | null {
  if (!SLUG.test(slug)) return "use lowercase letters, digits and single hyphens only";
  if (slug.length > 80) return "longer than 80 characters";
  return null;
}

export const titleLimits = (r: SeoRules) => [r.title.minChars, r.title.maxChars] as const;
export const metaLimits = (r: SeoRules) => [r.metaDescription.minChars, r.metaDescription.maxChars] as const;
