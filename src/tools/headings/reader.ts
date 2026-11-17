import { load } from "cheerio";
import { HttpError } from "../http/polite";
import { isGoogleRedirect, resolveGoogleRedirect, type RedirectOptions } from "../serp/redirect";
import { cleanWebText, findInjection } from "../text/untrusted";
import type { Heading, HeadingReader, HeadingResult } from "./types";

export const MAX_HEADINGS = 30;
export const MAX_HEADING_CHARS = 120;
export const MAX_TITLE_CHARS = 160;

/** The part of PoliteHttp this reader needs (robots.txt, per-domain throttle, size cap and redirect checks live there). */
export type HeadingHttp = {
  getText(url: string): Promise<{ status: number; text: string; finalUrl: string; contentType: string }>;
};

/**
 * Pure. Titles and H1 to H3 only, in page order; body copy is never read (file 03, B14). Headings inside navigation,
 * footers and sidebars are skipped, repeats removed, and any heading that looks like an instruction to a model is dropped.
 */
export function extractHeadings(html: string): { title: string; headings: Heading[]; droppedForInjection: number } {
  const $ = load(html);
  $("script,style,noscript,template,nav,footer,aside,form").remove();
  const title = cleanWebText($("title").first().text() || $('meta[property="og:title"]').attr("content") || "", MAX_TITLE_CHARS);
  const seen = new Set<string>();
  const headings: Heading[] = [];
  let droppedForInjection = 0;
  $("h1,h2,h3").each((_, el) => {
    if (headings.length >= MAX_HEADINGS) return false;
    const tag = el.tagName.toLowerCase();
    const text = cleanWebText($(el).text(), MAX_HEADING_CHARS);
    if (text.length < 3) return;
    if (findInjection(text)) {
      droppedForInjection++;
      return;
    }
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    headings.push({ level: Number(tag.slice(1)) as 1 | 2 | 3, text });
  });
  if (findInjection(title)) return { title: "", headings, droppedForInjection: droppedForInjection + 1 };
  return { title, headings, droppedForInjection };
}

export class HttpHeadingReader implements HeadingReader {
  constructor(
    private readonly http: HeadingHttp,
    private readonly redirect: RedirectOptions,
  ) {}

  async read(url: string): Promise<HeadingResult> {
    let target = url;
    if (isGoogleRedirect(url)) {
      const r = await resolveGoogleRedirect(url, this.redirect);
      if (!r.ok) return { ok: false, reason: `redirect_${r.reason}` };
      target = r.url;
    }
    try {
      const res = await this.http.getText(target);
      if (!/html|xml/i.test(res.contentType)) return { ok: false, reason: "not_html" };
      const page = extractHeadings(res.text);
      if (page.headings.length === 0) return { ok: false, reason: "no_headings" };
      return { ok: true, finalUrl: res.finalUrl, ...page };
    } catch (err) {
      if (err instanceof HttpError) return { ok: false, reason: `http_${err.kind}` };
      return { ok: false, reason: "error" };
    }
  }
}
