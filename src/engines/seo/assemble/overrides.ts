import type { SeoInput } from "../contract";
import type { OverrideField } from "@/schemas/seo/store";

export type Overrides = Partial<Record<OverrideField, string | string[]>>;

const str = (v: string | string[] | undefined): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** A list override may arrive as an array or as "a, b". Blank items are dropped; an empty result means "no override". */
const list = (v: string | string[] | undefined): string[] | undefined => {
  const items = (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).map((x) => x.trim()).filter(Boolean);
  return items.length ? [...new Set(items)] : undefined;
};

/**
 * Your keyword overrides change what Engine 3 analyses and reports on. They never change the Topic Packet or the
 * article: the input is copied and only the copy differs.
 */
export function effectiveInput(input: SeoInput, o: Overrides): SeoInput {
  const primary = str(o.primaryKeyword);
  const secondary = list(o.secondaryKeywords);
  if (!primary && !secondary) return input;
  return { ...input, packet: { ...input.packet, ...(primary ? { primaryKeyword: primary } : {}), ...(secondary ? { secondaryKeywords: secondary } : {}) } };
}

export const overrideText = str;
export const overrideList = list;
