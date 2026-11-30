import type { TopicPacket } from "@/schemas/topic-packet";
import { cleanWebText, findInjection } from "@/tools/text/untrusted";

/**
 * The writer's view of a Topic Packet: a curated subset, cleaned, with short ids the model can point at.
 * Left out on purpose: `trail`, `sources` titles, rule versions, registry verdict, metrics (nothing the writer needs).
 * Everything that came from the web, or was written by a model from web text, goes in `untrusted` and is declared as
 * data in the system prompt. mustCover item N has id "mN"; key fact N has id "fN" (1-based, same as DraftUnitDoc.factsUsed).
 */
export type WriterBrief = {
  untrusted: {
    primaryKeyword: string;
    secondaryKeywords: string[];
    workingTitle: string;
    description: string;
    targetReader: string;
    angle: string;
    searchIntent: string;
    funnelStage: string;
    riskFlags: string[];
    mustCover: Array<{ id: string; text: string }>;
    mustAvoid: string[];
    relatedQuestions: string[];
    outlineGapIdeas: string[];
    keyFacts?: Array<{ id: string; statement: string }>;
  };
  /** The author's own experience. Typed by the owner, treated as true. */
  author?: { insight: string };
};

export const BRIEF_LIMITS = { secondary: 8, questions: 8, gaps: 10, facts: 6, shortText: 200, longText: 900, item: 400 } as const;

export const mustCoverId = (index: number): string => `m${index + 1}`;
/** "m3" -> 2. null for anything else. */
export function mustCoverIndex(id: string): number | null {
  const m = /^m(\d{1,2})$/i.exec(id.trim());
  return m ? Number(m[1]) - 1 : null;
}
export const keyFactId = (number: number): string => `f${number}`;
export function keyFactNumber(id: string): number | null {
  const m = /^f(\d{1,2})$/i.exec(id.trim());
  return m ? Number(m[1]) : null;
}

export type BriefStage = "outline" | "draft";

export function buildWriterBrief(
  packet: TopicPacket,
  opts: { stage: BriefStage; insight?: string | undefined },
): { brief: WriterBrief; notes: string[] } {
  const notes: string[] = [];
  const keep = (items: string[], max: number, label: string): string[] => {
    const out: string[] = [];
    let dropped = 0;
    for (const raw of items) {
      const t = cleanWebText(raw, BRIEF_LIMITS.item);
      if (!t) continue;
      if (findInjection(t)) { dropped++; continue; }
      if (out.length < max) out.push(t);
    }
    if (dropped) notes.push(`${dropped} ${label} dropped: looked like instructions to a model`);
    return out;
  };
  const brief: WriterBrief = {
    untrusted: {
      primaryKeyword: cleanWebText(packet.primaryKeyword, BRIEF_LIMITS.shortText),
      secondaryKeywords: keep(packet.secondaryKeywords, BRIEF_LIMITS.secondary, "secondary keywords"),
      workingTitle: cleanWebText(packet.workingTitle, BRIEF_LIMITS.shortText),
      description: cleanWebText(packet.description, BRIEF_LIMITS.longText),
      targetReader: cleanWebText(packet.targetReader, BRIEF_LIMITS.longText),
      angle: cleanWebText(packet.angle, BRIEF_LIMITS.longText),
      searchIntent: packet.searchIntent,
      funnelStage: packet.funnelStage,
      riskFlags: [...packet.riskFlags],
      // Scope items are never dropped: the outline must cover every one of them.
      mustCover: packet.mustCover.map((t, i) => ({ id: mustCoverId(i), text: cleanWebText(t, BRIEF_LIMITS.item) })),
      mustAvoid: packet.mustAvoid.map((t) => cleanWebText(t, BRIEF_LIMITS.item)),
      relatedQuestions: keep(packet.relatedQuestions, BRIEF_LIMITS.questions, "related questions"),
      outlineGapIdeas: keep(packet.outlineGaps, BRIEF_LIMITS.gaps, "outline ideas"),
    },
  };
  if (opts.stage === "draft") {
    const facts: Array<{ id: string; statement: string }> = [];
    packet.keyFacts.forEach((f, i) => {
      if (facts.length >= BRIEF_LIMITS.facts) return;
      const t = cleanWebText(f.statement, BRIEF_LIMITS.item);
      if (t && !findInjection(t)) facts.push({ id: keyFactId(i + 1), statement: t });
    });
    brief.untrusted.keyFacts = facts;
  }
  const insight = opts.insight?.trim();
  if (insight) brief.author = { insight: cleanWebText(insight, 600) };
  return { brief, notes };
}
