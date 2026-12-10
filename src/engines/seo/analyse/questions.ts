import type { Structure } from "./structure";
import { contentStems, coverage } from "./text";

/**
 * heading: a section or sub-section heading is about the question.
 * mentioned: its words appear together in one paragraph. This is NOT proof that the question is answered.
 * missing: neither.
 */
export type QuestionCoverage = { question: string; coverage: "heading" | "mentioned" | "missing" };

export function coverQuestions(questions: string[], structure: Structure, headingMatch: number): QuestionCoverage[] {
  const texts = [structure.intro, ...structure.blocks];
  return questions.map((question) => {
    const need = contentStems(question);
    const inHeading = structure.headings.some((h) => {
      const share = coverage(need, h.text);
      return share >= headingMatch && share * need.length >= Math.min(2, need.length);
    });
    if (inHeading) return { question, coverage: "heading" };
    return { question, coverage: need.length && texts.some((t) => coverage(need, t) === 1) ? "mentioned" : "missing" };
  });
}
