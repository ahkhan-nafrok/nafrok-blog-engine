import type { RawCandidate } from "@/tools/registry/types";

/** Splits one CSV line, honouring double quotes and doubled quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export type ImportResult = { candidates: RawCandidate[]; skipped: number };

const clean = (s: string, max = 150) =>
  s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Search Console "Performance" export (Queries.csv): columns like "Top queries,Clicks,Impressions,CTR,Position".
 * Impressions are real numbers from your own file, so they are stored as sourced evidence.
 */
export function parseSearchConsoleCsv(
  text: string,
  opts: { now?: Date; minImpressions?: number; limit?: number; fileName?: string } = {},
): ImportResult {
  const now = opts.now ?? new Date();
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const header = splitCsvLine(lines[0] ?? "").map((h) => h.toLowerCase());
  const q = header.findIndex((h) => h === "top queries" || h === "query" || h === "queries");
  const imp = header.findIndex((h) => h === "impressions");
  if (q < 0 || imp < 0) throw new Error('Search Console CSV needs "Top queries" (or "Query") and "Impressions" columns');
  const source = `Search Console export${opts.fileName ? ` (${opts.fileName})` : ""}`;
  const rows: Array<{ keyword: string; impressions: number }> = [];
  let skipped = 0;
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const keyword = clean(cells[q] ?? "");
    const impressions = Number((cells[imp] ?? "").replace(/,/g, ""));
    if (!keyword || !Number.isFinite(impressions) || impressions < (opts.minImpressions ?? 1)) {
      skipped++;
      continue;
    }
    rows.push({ keyword, impressions });
  }
  rows.sort((a, b) => b.impressions - a.impressions);
  const kept = rows.slice(0, opts.limit ?? 100);
  skipped += rows.length - kept.length;
  return {
    skipped,
    candidates: kept.map((r) => ({
      keyword: r.keyword,
      type: "search-console" as const,
      source: { kind: "search_console" as const, name: source, seenAt: now },
      evidence: [{ kind: "search_console_impressions" as const, value: r.impressions, source, retrievedAt: now }],
    })),
  };
}

/** Plain list, one keyword per line. Blank lines and lines starting with # are ignored. */
export function parseKeywordList(text: string, opts: { now?: Date; fileName?: string } = {}): ImportResult {
  const now = opts.now ?? new Date();
  const candidates: RawCandidate[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = clean(raw);
    if (!line || line.startsWith("#")) continue;
    if (line.length < 3) {
      skipped++;
      continue;
    }
    candidates.push({
      keyword: line,
      type: "evergreen",
      source: { kind: "manual_note", name: `Manual keyword list${opts.fileName ? ` (${opts.fileName})` : ""}`, seenAt: now },
    });
  }
  return { candidates, skipped };
}
