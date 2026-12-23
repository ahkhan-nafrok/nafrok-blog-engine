export type JsonLd = Record<string, unknown>;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * Engine 3 leaves images, dates and the author's profile links out of its blocks on purpose. This adds them with real
 * values. Engine 3's own blocks are copied, never changed.
 */
export function finalJsonLd(a: { blocks: JsonLd[]; imageUrls: string[]; sameAs: string[]; dates: { publishedAt: string; modifiedAt: string } | null }): JsonLd[] {
  return a.blocks.map((b) => {
    if (b["@type"] !== "BlogPosting") return clone(b);
    const out = clone(b);
    out.image = [...a.imageUrls];
    if (a.dates) {
      out.datePublished = a.dates.publishedAt;
      out.dateModified = a.dates.modifiedAt;
    }
    const author = out.author as JsonLd | undefined;
    if (author && typeof author === "object" && a.sameAs.length) {
      const existing = Array.isArray(author.sameAs) ? (author.sameAs as string[]) : [];
      author.sameAs = [...new Set([...existing, ...a.sameAs])];
    }
    return out;
  });
}

const absolute = (v: unknown): boolean => {
  try {
    return new URL(String(v)).protocol === "https:";
  } catch {
    return false;
  }
};

/** Engine 4's own check of the FINAL blocks (Engine 3's checker runs on its own, undated ones). Empty list = fine. */
export function finalJsonLdProblems(blocks: JsonLd[], opts: { requireDates: boolean }): string[] {
  const p: string[] = [];
  const types = blocks.map((b) => String(b["@type"] ?? ""));
  if (!types.includes("BlogPosting")) p.push("no BlogPosting block");
  if (!types.includes("BreadcrumbList")) p.push("no BreadcrumbList block");
  blocks.forEach((b, i) => {
    const at = types[i] || `block ${i + 1}`;
    try {
      if (JSON.stringify(JSON.parse(JSON.stringify(b))) !== JSON.stringify(b)) p.push(`${at}: does not survive a JSON round trip`);
    } catch {
      p.push(`${at}: not serialisable`);
    }
    if (b["@context"] !== "https://schema.org") p.push(`${at}: @context is not https://schema.org`);
    if (at === "BlogPosting") {
      for (const f of ["headline", "description", "mainEntityOfPage", "author", "publisher", "inLanguage", "image"]) {
        const v = b[f];
        if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) p.push(`${at}: missing ${f}`);
      }
      if (!absolute((b.mainEntityOfPage as JsonLd | undefined)?.["@id"])) p.push(`${at}: mainEntityOfPage @id is not an absolute https address`);
      const imgs = Array.isArray(b.image) ? b.image : [];
      if (imgs.some((u) => !absolute(u))) p.push(`${at}: an image address is not absolute https`);
      if (opts.requireDates) {
        for (const f of ["datePublished", "dateModified"]) {
          const v = b[f];
          if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) p.push(`${at}: ${f} is not a valid ISO 8601 date with offset`);
        }
      }
      const author = b.author as JsonLd | undefined;
      if (author?.url !== undefined && !absolute(author.url)) p.push(`${at}: author url is not an absolute https address`);
      if (Array.isArray(author?.sameAs) && (author!.sameAs as unknown[]).some((u) => !absolute(u))) p.push(`${at}: an author sameAs address is not absolute https`);
    } else if (at === "BreadcrumbList") {
      const items = (b.itemListElement as JsonLd[] | undefined) ?? [];
      if (items.length < 2) p.push(`${at}: needs at least 2 items`);
      items.forEach((it, k) => {
        if (it.position !== k + 1) p.push(`${at}: item ${k + 1} has the wrong position`);
        if (!absolute(it.item)) p.push(`${at}: item ${k + 1} is not an absolute https address`);
      });
    } else if (at === "FAQPage") {
      if (!((b.mainEntity as unknown[] | undefined)?.length)) p.push(`${at}: no questions`);
    } else p.push(`${at}: unknown type`);
  });
  return p;
}

/** Safe text for a <script type="application/ld+json"> element. `<` is written as \u003c so the data can never close the tag. */
export const jsonLdScriptText = (block: JsonLd) => JSON.stringify(block).replace(/</g, "\\u003c");
