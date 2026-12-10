import { describe, expect, it } from "vitest";
import { coverQuestions } from "@/engines/seo/analyse/questions";
import { extractFaq, readStructure } from "@/engines/seo/analyse/structure";
import { contentStems, countPhrase, plainText } from "@/engines/seo/analyse/text";

const FAQ = `Intro line about a sales pipeline.

## Stages

Some text with a [link](https://example.com/a).

\`\`\`
## not a heading
\`\`\`

## Common questions

### What is a pipeline?

A pipeline is the list of open deals your team is working on.

### How often should we review it?

Review it every week with the people who own the deals.

### Who owns it?

One named person keeps each deal record up to date.

## Next step

Talk to us.`;

describe("Engine 3 extractor", () => {
  const s = readStructure(FAQ);

  it("reads intro, headings and links, and ignores headings inside code", () => {
    expect(s.intro).toBe("Intro line about a sales pipeline.");
    expect(s.sections.map((x) => x.heading)).toEqual(["Stages", "Common questions", "Next step"]);
    expect(s.headings.filter((h) => h.level === 3)).toHaveLength(3);
    expect(s.links).toEqual([{ text: "link", url: "https://example.com/a" }]);
  });

  it("finds the FAQ by the outline heading or by its shape", () => {
    expect(extractFaq(s, "Common questions", 3)).toHaveLength(3);
    expect(extractFaq(s, "A renamed heading", 3)).toHaveLength(3);
    expect(extractFaq(s, undefined, 4)).toEqual([]);
    expect(extractFaq(s, undefined, 3)[0]).toEqual({ question: "What is a pipeline?", answer: "A pipeline is the list of open deals your team is working on." });
  });

  it("does not count a question heading without an answer", () => {
    expect(extractFaq(readStructure("## FAQ\n\n### Empty?\n\n### Short?\n\nNo."), "FAQ", 1)).toEqual([]);
  });

  it("grades question coverage honestly", () => {
    const q = coverQuestions(["What is a pipeline?", "Which stages matter?", "What does it cost in rupees?"], s, 0.6);
    // "Stages" holds one of the two meaningful words of the second question: not enough to call it covered.
    expect(q.map((x) => x.coverage)).toEqual(["heading", "missing", "missing"]);
    const t = readStructure("Intro.\n\n## Which stages matter most\n\nText about it.");
    expect(coverQuestions(["Which stages matter?"], t, 0.6)[0]!.coverage).toBe("heading");
  });

  it("matches phrases as whole words and singular forms by stem", () => {
    expect(countPhrase("Sales-pipeline template. A sales pipeline templates list.", "sales pipeline template")).toBe(1);
    expect(contentStems("What are the pipelines?")).toEqual(["pipeline"]);
    expect(plainText("**Bold** [text](https://x.test) | a |")).toBe("Bold text a");
  });

  it("handles an article with no headings", () => {
    const flat = readStructure("Just one paragraph.");
    expect(flat.sections).toEqual([]);
    expect(extractFaq(flat, undefined, 1)).toEqual([]);
  });

  it("keeps code blocks out of headings, reader text and links", () => {
    const md = "Intro.\n\n## A\n\n```py\nimport os\n\n## fake\n[x](https://code.test)\n```\n\nafter\n\n~~~\n## fake2\n~~~\n\n## B";
    const st = readStructure(md);
    expect(st.headings.map((h) => h.text)).toEqual(["A", "B"]);
    expect(st.blocks).toEqual(["Intro.", "after"]);
    expect(st.links).toEqual([]);
  });

  it("does not treat an inline triple backtick as a fence", () => {
    expect(readStructure("## A\n\n```x``` here\n\n## B").headings.map((h) => h.text)).toEqual(["A", "B"]);
  });

  it("reads linked images, parentheses in URLs and closing hashes correctly", () => {
    const st = readStructure("## What is C#\n\n[![alt](i.png)](https://nafrok.com/x) and [w](https://en.test/Foo_(bar)) ![pic](p.png)\n\n## Closed ##");
    expect(st.links).toEqual([
      { text: "", url: "https://nafrok.com/x" },
      { text: "w", url: "https://en.test/Foo_(bar)" },
    ]);
    expect(st.headings.map((h) => h.text)).toEqual(["What is C#", "Closed"]);
  });

  it("reads CRLF and keeps combining marks inside words", () => {
    expect(readStructure("Intro.\r\n\r\n## A\r\n\r\ntext").headings).toEqual([{ level: 2, text: "A" }]);
    expect(countPhrase("हिंदी में लिखें", "हिंदी")).toBe(1);
  });
});
