import type { SeoConfig } from "@/lib/config/engine-3";
import type { FaqItem } from "../analyse/structure";
import { canonicalFor } from "./template";

export type JsonLd = Record<string, unknown>;

export type JsonLdArgs = {
  config: SeoConfig;
  slug: string;
  /** The article's own title (H1). */
  headline: string;
  description: string;
  categoryName: string;
  keywords: string[];
  wordCount: number;
  faq: FaqItem[];
};

/** Google's guideline for a headline is about 110 characters. */
const HEADLINE_MAX = 110;

/**
 * Structured data built from templates by code (no model). Left OUT until publish, on purpose: datePublished,
 * dateModified and images. The publish step (Engine 4) adds them with real values; Engine 3 never invents a date.
 */
export function buildJsonLd(a: JsonLdArgs): JsonLd[] {
  const { config: c } = a;
  const base = c.site.baseUrl.replace(/\/+$/, "");
  const canonical = canonicalFor(base, c.publish.blogPath, a.slug);
  const author: JsonLd = { "@type": c.publish.author.type, name: c.publish.author.name };
  if (c.publish.author.jobTitle) author.jobTitle = c.publish.author.jobTitle;
  if (c.publish.author.url) author.url = c.publish.author.url;
  const publisher: JsonLd = { "@type": "Organization", name: c.publish.publisher.name, url: base };
  if (c.publish.publisher.logoUrl) publisher.logo = { "@type": "ImageObject", url: c.publish.publisher.logoUrl };
  if (c.publish.publisher.sameAs.length) publisher.sameAs = c.publish.publisher.sameAs;

  const blocks: JsonLd[] = [
    {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: a.headline.length > HEADLINE_MAX ? `${a.headline.slice(0, HEADLINE_MAX - 1).trimEnd()}…` : a.headline,
      description: a.description,
      mainEntityOfPage: { "@type": "WebPage", "@id": canonical },
      author,
      publisher,
      inLanguage: c.publish.language,
      keywords: a.keywords.join(", "),
      articleSection: a.categoryName,
      wordCount: a.wordCount,
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${base}/` },
        { "@type": "ListItem", position: 2, name: "Blog", item: `${base}${c.publish.blogPath}` },
        { "@type": "ListItem", position: 3, name: a.headline, item: canonical },
      ],
    },
  ];
  if (c.publish.faqJsonLd && a.faq.length >= c.rules.analysis.faqMinQuestions) {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: a.faq.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })),
    });
  }
  return blocks;
}

/** Problems that make a block unusable: not valid JSON, missing core fields, non-absolute URLs. Empty list = fine. */
export function jsonLdProblems(blocks: JsonLd[]): string[] {
  const problems: string[] = [];
  const absolute = (v: unknown): boolean => {
    try {
      return new URL(String(v)).protocol === "https:";
    } catch {
      return false;
    }
  };
  blocks.forEach((b, i) => {
    const type = String(b["@type"] ?? "");
    const at = `${type || `block ${i + 1}`}`;
    try {
      if (JSON.stringify(b) === undefined || JSON.stringify(JSON.parse(JSON.stringify(b))) !== JSON.stringify(b)) problems.push(`${at}: does not survive a JSON round trip`);
    } catch {
      problems.push(`${at}: not serialisable`);
    }
    if (b["@context"] !== "https://schema.org") problems.push(`${at}: @context is not https://schema.org`);
    if (type === "BlogPosting") {
      for (const f of ["headline", "description", "mainEntityOfPage", "author", "publisher", "inLanguage"]) if (b[f] === undefined || b[f] === "") problems.push(`${at}: missing ${f}`);
      const id = (b.mainEntityOfPage as JsonLd | undefined)?.["@id"];
      if (!absolute(id)) problems.push(`${at}: mainEntityOfPage @id is not an absolute https URL`);
      const author = b.author as JsonLd | undefined;
      if (author?.url !== undefined && !absolute(author.url)) problems.push(`${at}: author url is not an absolute https URL`);
    } else if (type === "BreadcrumbList") {
      const items = (b.itemListElement as JsonLd[] | undefined) ?? [];
      if (items.length < 2) problems.push(`${at}: needs at least 2 items`);
      items.forEach((it, k) => {
        if (it.position !== k + 1) problems.push(`${at}: item ${k + 1} has the wrong position`);
        if (!absolute(it.item)) problems.push(`${at}: item ${k + 1} is not an absolute https URL`);
      });
    } else if (type === "FAQPage") {
      const q = (b.mainEntity as JsonLd[] | undefined) ?? [];
      if (!q.length) problems.push(`${at}: no questions`);
    } else problems.push(`${at}: unknown type`);
  });
  return problems;
}
