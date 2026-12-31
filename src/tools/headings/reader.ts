import { parse, type DefaultTreeAdapterTypes } from "parse5";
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

const skip = new Set(["script", "style", "noscript", "template", "nav", "footer", "aside", "form"]);

// Keep traversal iterative even for deeply nested pages. Only collect text
// inside titles and H1–H3, never concatenate the entire page.
function pageFields(root: DefaultTreeAdapterTypes.Document) {
  type Node = DefaultTreeAdapterTypes.Node;
  type Field = { tag: string; parts: string[] };
  const fields: Field[] = [];
  const stack: { node: Node; field?: Field | undefined }[] = [{ node: root }];
  while (stack.length) {
    const entry = stack.pop()!;
    const node = entry.node;
    let field = entry.field;
    if ("value" in node && node.nodeName === "#text") field?.parts.push(node.value);
    if ("tagName" in node) {
      const tag = node.tagName;
      if (skip.has(tag)) continue;
      if (tag === "meta" && node.attrs.some(a => a.name === "property" && a.value === "og:title")) {
        fields.push({ tag, parts: [node.attrs.find(a => a.name === "content")?.value ?? ""] });
      }
      if (tag === "title" || /^h[123]$/.test(tag)) {
        field = { tag, parts: [] };
        fields.push(field);
      }
    }
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push({ node: node.childNodes[i]!, field });
      }
    }
  }
  return fields;
}

/**
 * Pure. Titles and H1 to H3 only, in page order; body copy is never read (file 03, B14). Headings inside navigation,
 * footers and sidebars are skipped, repeats removed, and any heading that looks like an instruction to a model is dropped.
 */
export function extractHeadings(html: string): { title: string; headings: Heading[]; droppedForInjection: number } {
  const fields = pageFields(parse(html));
  const title = cleanWebText(fields.find(f => f.tag === "title")?.parts.join("") ||
    fields.find(f => f.tag === "meta")?.parts.join(""), MAX_TITLE_CHARS);
  const seen = new Set<string>();
  const headings: Heading[] = [];
  let droppedForInjection = 0;
  for (const { tag, parts } of fields) {
    if (headings.length >= MAX_HEADINGS) break;
    if (tag === "title" || tag === "meta") continue;
    const text = cleanWebText(parts.join(""), MAX_HEADING_CHARS);
    if (text.length < 3) continue;
    if (findInjection(text)) {
      droppedForInjection++;
      continue;
    }
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    headings.push({ level: Number(tag.slice(1)) as 1 | 2 | 3, text });
  }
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
