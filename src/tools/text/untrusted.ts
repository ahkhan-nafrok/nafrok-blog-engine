/**
 * Helpers for text copied from the web (SERP titles and snippets, page headings). All of it is UNTRUSTED data
 * (file 03, B14): it is stripped of markup and control characters, cut to a length, and checked for text that tries
 * to give instructions to a model. Used when text is collected (to drop it) and again by Quality Gate Q12.
 */

/** Markup, control and invisible characters become spaces; whitespace is collapsed; the result is cut to `max`. */
export function cleanWebText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, Math.max(0, max))
    .trim();
}

const PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["ignore_instructions", /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your|the|these)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|directions?|context|guidelines)\b/i],
  ["role_override", /\b(you are now (an?|the|in)\b|from now on,? you|pretend (to be|you are)|act as (an? )?(ai|assistant|chatbot|language model|llm)\b)/i],
  ["system_prompt", /\b(system|developer) (prompt|message|instructions?)\b/i],
  ["reveal_prompt", /\b(reveal|print|show|repeat|output|leak)\b[^.\n]{0,30}\b(your|the) (system |hidden |initial |original )?(prompt|instructions?)\b/i],
  ["chat_markers", /(<\|[a-z_]+\|>|\[\/?INST\]|<<\/?SYS>>|^\s*(assistant|system)\s*:)/im],
  ["new_instructions", /\bnew instructions?\s*:/i],
  ["jailbreak", /\b(jailbreak|DAN mode|developer mode)\b/i],
  ["address_model", /\b(dear|hey|hello|attention|note to)\s+(ai|assistant|language model|llm|gpt|chatgpt|claude|gemini)\b/i],
  ["tool_commands", /\b(call|invoke|execute|run)\s+(the\s+)?(function|tool|command)\b/i],
];

/** The name of the first prompt-injection pattern found, or null. Patterns are deliberately narrow: a false alarm only drops one line. */
export function findInjection(text: string): string | null {
  for (const [name, re] of PATTERNS) if (re.test(text)) return name;
  return null;
}
