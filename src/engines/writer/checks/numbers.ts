/**
 * Number finding for check C5 (unbacked numbers). Pure, copied-style helper: no import from Engine 1.
 *
 * A "number" is a run of digits (with Indian or Western grouping, an optional decimal part) that is not glued to letters,
 * so "B2B", "H2" and "Q1" are not numbers. Each hit records whether it carries a unit that always needs a source
 * (percent, money, lakh or crore), because "5%" or "₹5" is a claim even when "5 columns" is plain counting.
 */
export type FoundNumber = {
  /** Digits only, grouping removed, trailing ".0" removed: "1,00,000" -> "100000", "2.50" -> "2.5". */
  value: string;
  /** The text as written, for messages. */
  raw: string;
  /** Percent, money (₹, Rs, INR, $) or an Indian scale word (lakh, crore) next to it. */
  unit: boolean;
  /** Has a decimal part. */
  decimal: boolean;
};

const NUMBER = /(?<![\p{L}\p{N}]|\d\.)(\d{1,3}(?:,\d{2,3})+|\d+)(\.\d+)?(?![\p{L}\p{N}])/gu;
const MONEY_BEFORE = /(₹|rs\.?|inr|\$|usd)\s*$/i;
const UNIT_AFTER = /^\s*(%|per\s?cent\b|percent\b|lakhs?\b|crores?\b|k\b)/i;
/** Common phrases that look like figures but are not claims. */
const IDIOMS = /\b24\s*[x×/]\s*7\b|\b365\s*days?\b/gi;

export function normaliseNumber(intPart: string, frac: string | undefined): string {
  const digits = intPart.replace(/,/g, "").replace(/^0+(?=\d)/, "");
  const f = (frac ?? "").replace(/0+$/, "");
  return f === "." || f === "" ? digits : `${digits}${f}`;
}

/** Every number in a piece of plain text, in order. */
export function findNumbers(text: string): FoundNumber[] {
  const t = text.replace(IDIOMS, " ");
  const out: FoundNumber[] = [];
  for (const m of t.matchAll(NUMBER)) {
    const at = m.index ?? 0;
    const before = t.slice(Math.max(0, at - 6), at);
    const after = t.slice(at + m[0].length, at + m[0].length + 10);
    out.push({
      value: normaliseNumber(m[1] ?? "", m[2]),
      raw: m[0],
      unit: MONEY_BEFORE.test(before) || UNIT_AFTER.test(after),
      decimal: Boolean(m[2] && m[2].replace(/0+$/, "") !== "."),
    });
  }
  return out;
}

/**
 * The number values that appear in the given texts (what a figure may be backed by). `withUnit` holds only values that
 * were written with a percent, money or scale unit there, so "5 stages" in a source never backs "Rs. 5" in the article.
 */
export function numberValues(texts: Array<string | undefined>): { all: Set<string>; withUnit: Set<string> } {
  const all = new Set<string>();
  const withUnit = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    for (const n of findNumbers(t)) {
      all.add(n.value);
      if (n.unit) withUnit.add(n.value);
    }
  }
  return { all, withUnit };
}

/**
 * Markdown to the text a reader sees, for number and phrase checks: link targets, bare URLs, list markers at the start of
 * a line ("1. ", "- ") and heading marks are removed, so a numbered list or a link to a page is never read as a figure.
 */
export function readerText(markdown: string): string {
  return markdown
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^[ \t]*(#{1,6}|[-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/\[VERIFY\]/g, " [VERIFY] ");
}
