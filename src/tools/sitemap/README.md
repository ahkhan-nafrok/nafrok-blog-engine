# tools/sitemap (milestone M4)

Implements `SitemapReader` from `types.ts` with `fast-xml-parser`. Respect robots.txt, 1 req/s per domain, 10 s timeout, size limit
(all from `limits.json` webFetch). Page titles and H1–H3 headings via `parse5` only when needed (Phase B). Never keep body text.
