import type { Structure } from "./structure";
import { contentStems, countPhrase, coverage, firstWords, plainText, words } from "./text";

export type Placement = {
  keyword: string;
  /** The phrase exactly as written (case and punctuation ignored). */
  exact: { title: boolean; summary: boolean; intro: boolean; heading: boolean; bodyCount: number };
  /** Every meaningful word of the phrase, together in one place, in any order. */
  words: { title: boolean; intro: boolean; heading: boolean; anywhereTogether: boolean };
  /** Words used by exact occurrences divided by body words. */
  density: number;
};

export function placeKeyword(keyword: string, doc: { title: string; summary: string; body: string; structure: Structure }, introWords: number): Placement {
  const { structure: s } = doc;
  const opening = firstWords(s.intro || plainText(doc.body), introWords);
  const headings = s.headings.map((h) => h.text);
  const body = plainText(doc.body);
  const need = contentStems(keyword);
  const all = (text: string) => need.length > 0 && coverage(need, text) === 1;
  const bodyCount = countPhrase(body, keyword);
  const total = words(body).length;
  return {
    keyword,
    exact: {
      title: countPhrase(doc.title, keyword) > 0,
      summary: countPhrase(doc.summary, keyword) > 0,
      intro: countPhrase(opening, keyword) > 0,
      heading: headings.some((h) => countPhrase(h, keyword) > 0),
      bodyCount,
    },
    words: {
      title: all(doc.title),
      intro: all(opening),
      heading: headings.some(all),
      anywhereTogether: [doc.title, doc.summary, ...headings, ...s.blocks].some(all),
    },
    density: total ? (bodyCount * words(keyword).length) / total : 0,
  };
}
