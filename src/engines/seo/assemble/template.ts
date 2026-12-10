/**
 * Placeholder filling with one strict rule (design v3, E3-2): a missing placeholder is an ERROR, never an empty string.
 * Placeholders look like {{name}}. A value must be a non-empty string.
 */
export class TemplateError extends Error {
  constructor(public readonly missing: string[]) {
    super(`Template placeholder(s) without a value: ${missing.join(", ")}`);
    this.name = "TemplateError";
  }
}

export function fillTemplate(template: string, values: Record<string, string | undefined>): string {
  const missing = new Set<string>();
  const out = template.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g, (_m, name: string) => {
    const v = values[name];
    if (v === undefined || v.trim() === "") {
      missing.add(name);
      return "";
    }
    return v;
  });
  if (missing.size) throw new TemplateError([...missing]);
  return out;
}

/** The public address of a post. One place, so a change of blog location is one config value. */
export function canonicalFor(baseUrl: string, blogPath: string, slug: string): string {
  return fillTemplate("{{base}}{{blog}}/{{slug}}", { base: baseUrl.replace(/\/+$/, ""), blog: blogPath, slug });
}
