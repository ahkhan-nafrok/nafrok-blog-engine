const FILLER = ["teams", "keep", "deals", "moving", "when", "each", "row", "names", "owner", "step", "plain", "notes", "stay", "honest", "review", "habit", "column", "sheet", "reader", "quickly", "act", "write", "clear", "simple", "weekly", "check", "follow", "lead", "call", "reply", "stage", "move", "track", "source", "next", "date", "buyer", "quote", "talk", "close"];

let rng = 12345;
/** Exactly `n` words, no digits, in sentences of ten and paragraphs of four sentences. A running generator keeps every paragraph different. */
function words(n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    rng = (rng * 1103515245 + 12345) % 2147483648;
    let w = FILLER[rng % FILLER.length] ?? "word";
    if (i % 10 === 9 || i === n - 1) w += ".";
    if (i % 40 === 39 && i !== n - 1) w += "\n\n";
    out.push(w);
  }
  return out.join(" ").replace(/\n\n /g, "\n\n");
}

const OUTLINE = {
  title: "Sales Pipeline Template for Indian SMEs",
  summary: "A simple spreadsheet pipeline template and when to move it into a CRM. Built for owners who track new sales leads and deals on WhatsApp.",
  sections: [
    { heading: "", purpose: "Answer what a sales pipeline template is.", covers: ["m1"], kind: "intro", targetWords: 150 },
    { heading: "The fields to track", purpose: "List the columns.", covers: ["m1", "m2"], kind: "body", targetWords: 200 },
    { heading: "Example stages", purpose: "Suggest stages.", covers: ["m3"], kind: "body", targetWords: 250 },
    { heading: "Handling WhatsApp leads", purpose: "Record source and next action.", covers: ["m4"], kind: "body", targetWords: 200 },
    { heading: "Keeping it current", purpose: "Upkeep habits.", covers: ["m5"], kind: "body", targetWords: 150 },
    { heading: "When to move to a CRM", purpose: "Signs and handoff.", covers: ["m6"], kind: "cta", targetWords: 150 },
  ],
};

export class FakeClient {
  calls = 0;
  stages: string[] = [];
  /** 1-based call number to fail, and with what. */
  failAt: { n: number; err: Error } | null = null;
  /** Extra text added to the closing section of the draft (to plant a fault that only the post-checks catch). */
  closingExtra = "";

  async call(req: { stage: string; input: { trusted: { sections?: Array<{ id: string; kind: string; targetWords: number }> } } }) {
    this.calls++;
    this.stages.push(req.stage);
    if (this.failAt && this.failAt.n === this.calls) throw this.failAt.err;
    const usage = { model: "gpt-6.1-terra", inputTokens: 2000, outputTokens: 800, costUsd: 0.005 };
    if (req.stage === "e2_outline") return { output: OUTLINE, usage };
    const sections = (req.input.trusted.sections ?? []).map((s) => {
      let md = words(s.targetWords - (s.kind === "cta" ? 8 : 0));
      if (s.id === "s1") md = `A sales pipeline template is a simple sheet that shows where every deal stands. ${md.replace(/^\S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ \S+ /, "")}`;
      if (s.kind === "cta") md += `\n\nIf you want help, talk to NAFROK about {{CTA}}. ${this.closingExtra}`;
      return { id: s.id, markdown: md };
    });
    return { output: { sections, summary: "Covered these sections plainly.", claimsToVerify: [], factsUsed: [] }, usage };
  }
}
