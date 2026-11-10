import { ReviewReason, ReviewStratum, type ReviewVerdict } from "@/schemas";
import type { ReviewItem } from "./types";

/** Columns the reviewer sees. Model relevance and score are left out on purpose (blind review). */
export const CSV_COLUMNS = ["topic_id", "sample", "keyword", "angle", "intent", "top_domains", "verdict", "reason", "note"] as const;

export const MAX_NOTE_LENGTH = 500;

export type Prefill = { verdict: ReviewVerdict; reason?: string | undefined; note?: string | undefined };

/** Web-derived text must never run as a spreadsheet formula. */
const guard = (s: string): string => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
const cell = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV text with CRLF line ends. The caller adds a UTF-8 BOM when writing the file (Excel needs it). */
export function buildCsv(items: ReviewItem[], prefill: ReadonlyMap<string, Prefill> = new Map()): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const it of items) {
    const p = prefill.get(it.topicId);
    lines.push(
      [
        it.topicId,
        it.stratum,
        guard(it.keyword),
        guard(it.angle),
        it.intent,
        guard(it.topDomains),
        p?.verdict ?? "",
        p?.reason ?? "",
        guard(p?.note ?? ""),
      ]
        .map(cell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/** RFC 4180 reader: quoted fields, doubled quotes, newlines inside quotes, CRLF or LF, optional BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let touched = false;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (touched || row.some((f) => f !== "")) rows.push(row);
    row = [];
    touched = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      touched = true;
    } else if (ch === ",") {
      endField();
      touched = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endRow();
    } else field += ch;
  }
  if (quoted) throw new Error("The file ends inside a quoted field (a quote was opened and never closed).");
  if (field !== "" || row.length > 0) endRow();
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export type ParsedReviewRow = {
  line: number;
  topicId: string;
  verdict: ReviewVerdict;
  reason?: ReviewReason | undefined;
  note?: string | undefined;
  stratum: ReviewStratum;
};
export type RowError = { line: number; message: string };
export type ParsedReviewFile = {
  fileError: string | null;
  rows: ParsedReviewRow[];
  errors: RowError[];
  /** Rows with an empty verdict: not judged yet, not an error. */
  blank: number;
};

const VERDICTS: Record<string, ReviewVerdict> = {
  y: "relevant",
  yes: "relevant",
  relevant: "relevant",
  n: "not_relevant",
  no: "not_relevant",
  not_relevant: "not_relevant",
  u: "unsure",
  unsure: "unsure",
  maybe: "unsure",
  "?": "unsure",
};
const slug = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "_");

/** Strict, row by row: a bad row is reported and skipped, good rows are still returned. */
export function parseReviewCsv(text: string): ParsedReviewFile {
  const empty = (fileError: string | null): ParsedReviewFile => ({ fileError, rows: [], errors: [], blank: 0 });
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch (e) {
    return empty(e instanceof Error ? e.message : "unreadable file");
  }
  const header = (table[0] ?? []).map((h) => slug(h));
  if (header.length === 0) return empty("The file is empty.");
  const col = (name: string) => header.indexOf(name);
  const missing = ["topic_id", "sample", "verdict"].filter((c) => col(c) < 0);
  if (missing.length) return empty(`Missing column(s): ${missing.join(", ")}. Re-export the file instead of editing the header.`);
  const at = (r: string[], name: string) => (r[col(name)] ?? "").trim();

  const out: ParsedReviewFile = { fileError: null, rows: [], errors: [], blank: 0 };
  const seen = new Set<string>();
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const fail = (message: string) => out.errors.push({ line, message });
    const verdictRaw = slug(at(r, "verdict"));
    if (verdictRaw === "") {
      out.blank++;
      return;
    }
    const topicId = at(r, "topic_id");
    if (!/^[\w-]{1,100}$/.test(topicId)) return fail(`topic_id "${topicId.slice(0, 40)}" is not valid`);
    if (seen.has(topicId)) return fail(`topic_id ${topicId} appears twice in the file`);
    const verdict = VERDICTS[verdictRaw];
    if (!verdict) return fail(`verdict "${at(r, "verdict").slice(0, 30)}" is not one of: yes, no, unsure`);
    const stratum = ReviewStratum.safeParse(slug(at(r, "sample")));
    if (!stratum.success) return fail(`sample "${at(r, "sample").slice(0, 30)}" is not valid; do not edit that column`);
    let reason: ReviewReason | undefined;
    const reasonRaw = col("reason") >= 0 ? slug(at(r, "reason")) : "";
    if (reasonRaw !== "") {
      const p = ReviewReason.safeParse(reasonRaw);
      if (!p.success) return fail(`reason "${at(r, "reason").slice(0, 30)}" is not one of: ${ReviewReason.options.join(", ")}`);
      if (verdict !== "not_relevant") return fail("a reason only applies to a not_relevant verdict");
      reason = p.data;
    }
    const note = col("note") >= 0 ? at(r, "note") : "";
    if (note.length > MAX_NOTE_LENGTH) return fail(`note is ${note.length} characters; the limit is ${MAX_NOTE_LENGTH}`);
    seen.add(topicId);
    out.rows.push({ line, topicId, verdict, reason, note: note || undefined, stratum: stratum.data });
  });
  return out;
}
