import { plainText, words } from "./text";

export type SubSection = { heading: string; markdown: string };
export type Section = { heading: string; markdown: string; subsections: SubSection[] };
export type Structure = {
  /** Plain text before the first H2. */
  intro: string;
  sections: Section[];
  headings: Array<{ level: 2 | 3; text: string }>;
  /** Paragraph-sized pieces of reader text, headings excluded. */
  blocks: string[];
  links: Array<{ text: string; url: string }>;
  hasTable: boolean;
};

const HEADING = /^[ \t]{0,3}(#{2,3})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;

/** A fence line opens or closes a code block. A backtick fence cannot hold backticks on its own line ("```x``` text"). */
function fenceMarker(line: string): string | null {
  const m = FENCE.exec(line);
  if (!m) return null;
  if (m[1]!.startsWith("`") && m[2]!.includes("`")) return null;
  return m[1]!;
}

function withoutCode(markdown: string): string {
  const out: string[] = [];
  let open: string | null = null;
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const f = fenceMarker(line);
    if (open) {
      if (f && f[0] === open[0] && f.length >= open.length && !FENCE.exec(line)![2]!.trim()) open = null;
      continue;
    }
    if (f) {
      open = f;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

const LINK = /\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g;

function readLinks(markdown: string): Structure["links"] {
  // Images are not links; a linked image keeps the link and loses the picture.
  const text = withoutCode(markdown).replace(/!\[[^\]]*\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, "");
  return [...text.matchAll(LINK)].map((m) => ({ text: m[1]!, url: m[2]! }));
}

/** Reads the article by its Markdown structure. No model. Lines inside code fences are never headings. */
export function readStructure(markdown: string): Structure {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const intro: string[] = [];
  const sections: Section[] = [];
  const headings: Structure["headings"] = [];
  const blocks: string[] = [];
  let block: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    const text = plainText(block.join("\n"));
    if (text) blocks.push(text);
    block = [];
  };
  const append = (line: string) => {
    const section = sections[sections.length - 1];
    if (!section) {
      intro.push(line);
      return;
    }
    section.markdown += `${line}\n`;
    const sub = section.subsections[section.subsections.length - 1];
    if (sub) sub.markdown += `${line}\n`;
  };
  for (const line of lines) {
    const marker = fenceMarker(line);
    if (fence) {
      // Inside code: keep the text with its section, but it is never a heading or reader text.
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !FENCE.exec(line)![2]!.trim()) fence = null;
      append(line);
      continue;
    }
    if (marker) {
      flush();
      fence = marker;
      append(line);
      continue;
    }
    const m = HEADING.exec(line);
    if (m) {
      flush();
      const level = m[1]!.length === 2 ? 2 : 3;
      const text = plainText(m[2]!);
      headings.push({ level, text });
      if (level === 2) sections.push({ heading: text, markdown: "", subsections: [] });
      else {
        const section = sections[sections.length - 1];
        if (section) {
          section.markdown += `${line}\n`;
          section.subsections.push({ heading: text, markdown: "" });
        }
      }
      continue;
    }
    append(line);
    // A list item or a blank line starts a new block.
    if (!line.trim() || /^[ \t]*([-*+]|\d+[.)])[ \t]+/.test(line)) flush();
    if (line.trim()) block.push(line);
  }
  flush();
  return {
    intro: plainText(intro.join("\n")),
    sections,
    headings,
    blocks,
    links: readLinks(markdown),
    hasTable: /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*\|/m.test(markdown),
  };
}

export type FaqItem = { question: string; answer: string };

const MIN_ANSWER_WORDS = 5;

function questionsIn(section: Section): FaqItem[] {
  return section.subsections
    .filter((s) => s.heading.endsWith("?"))
    .map((s) => ({ question: s.heading, answer: plainText(s.markdown) }))
    .filter((f) => words(f.answer).length >= MIN_ANSWER_WORDS);
}

/**
 * The visible FAQ section: the one the outline marked as "faq", or, when a human edit renamed it, the first section
 * with at least `minQuestions` question headings that each have an answer.
 */
export function extractFaq(structure: Structure, outlineFaqHeading: string | undefined, minQuestions: number): FaqItem[] {
  const marked = outlineFaqHeading ? structure.sections.find((s) => s.heading.toLowerCase() === outlineFaqHeading.toLowerCase()) : undefined;
  if (marked) return questionsIn(marked);
  for (const s of structure.sections) {
    const found = questionsIn(s);
    if (found.length >= minQuestions) return found;
  }
  return [];
}
