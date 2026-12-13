"use client";

import { useActionState } from "react";
import { buttonClass } from "../../components";
import { saveOverridesAction, type OverrideState } from "../actions";

export type FormModel = {
  articleId: string;
  /** What is currently stored as YOUR choice (blank = the generated value is used). */
  mine: { titleTag: string; metaDescription: string; slug: string; primaryKeyword: string; secondaryKeywords: string; category: string; tags: string[]; socialTitle: string; socialDescription: string; relatedMode: "generated" | "custom"; relatedLinks: string[] };
  /** What the generated packet currently says, shown as hints. */
  generated: { titleTag: string; metaDescription: string; slug: string; primaryKeyword: string; secondaryKeywords: string; category: string; socialTitle: string; socialDescription: string };
  limits: { titleMin: number; titleMax: number; metaMin: number; metaMax: number; maxTags: number };
  categories: Array<{ id: string; name: string; tags: string[] }>;
  links: Array<{ id: string; title: string; status: string }>;
};

const field = "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none";

function Hint({ children }: { children: React.ReactNode }) {
  return <span className="block break-words text-xs text-neutral-500">{children}</span>;
}

export function OverrideForm({ m }: { m: FormModel }) {
  const [state, action, pending] = useActionState<OverrideState, FormData>(saveOverridesAction, null);
  // After a refused save the form starts again from what was typed, not from what was stored.
  const sv = state?.values;
  const s = (k: string, d: string) => (typeof sv?.[k] === "string" ? (sv[k] as string) : d);
  const a = (k: string, d: string[]) => (Array.isArray(sv?.[k]) ? (sv[k] as string[]) : d);
  const cur = {
    titleTag: s("titleTag", m.mine.titleTag), metaDescription: s("metaDescription", m.mine.metaDescription), slug: s("slug", m.mine.slug), primaryKeyword: s("primaryKeyword", m.mine.primaryKeyword),
    secondaryKeywords: s("secondaryKeywords", m.mine.secondaryKeywords), category: s("category", m.mine.category), tags: a("tags", m.mine.tags), socialTitle: s("socialTitle", m.mine.socialTitle),
    socialDescription: s("socialDescription", m.mine.socialDescription), relatedMode: s("relatedMode", m.mine.relatedMode), relatedLinks: a("relatedLinks", m.mine.relatedLinks),
  };
  const knownTags = new Set(m.categories.flatMap((c) => c.tags));
  const allTags = [...knownTags, ...cur.tags.filter((t) => !knownTags.has(t))];
  const knownLinks = new Set(m.links.map((l) => l.id));
  const orphanLinks = cur.relatedLinks.filter((l) => !knownLinks.has(l));
  return (
    <form key={state ? `${state.problems.join("|")}` : "initial"} action={action} className="space-y-5">
      <input type="hidden" name="articleId" value={m.articleId} />
      {state?.problems.length ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <div className="font-medium">Not saved</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {state.problems.map((p, i) => (
              <li key={i} className="break-words">{p}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-sm text-neutral-600">
        Leave a field empty to use the generated value. What you fill in wins over the model, survives new article revisions, and is checked again every time. No model is called when you save.
      </p>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Title tag</span>
        <input name="titleTag" defaultValue={cur.titleTag} maxLength={200} className={field} placeholder={m.generated.titleTag} />
        <Hint>Shown in search results. Guideline {m.limits.titleMin} to {m.limits.titleMax} characters; outside that it only warns.</Hint>
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Meta description</span>
        <textarea name="metaDescription" defaultValue={cur.metaDescription} rows={3} maxLength={400} className={field} placeholder={m.generated.metaDescription} />
        <Hint>Guideline {m.limits.metaMin} to {m.limits.metaMax} characters.</Hint>
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Slug</span>
        <input name="slug" defaultValue={cur.slug} maxLength={80} className={`${field} font-mono`} placeholder={m.generated.slug} />
        <Hint>Lowercase letters, digits and hyphens. Must be unused by any other article. It freezes when the post is published.</Hint>
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-neutral-800">Main keyword (SEO only)</span>
          <input name="primaryKeyword" defaultValue={cur.primaryKeyword} maxLength={200} className={field} placeholder={m.generated.primaryKeyword} />
          <Hint>Changes what Engine 3 checks and reports. The Topic Packet and the article stay as they are.</Hint>
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-neutral-800">Secondary keywords (SEO only)</span>
          <textarea name="secondaryKeywords" defaultValue={cur.secondaryKeywords} rows={3} className={field} placeholder={m.generated.secondaryKeywords} />
          <Hint>One per line or separated by commas.</Hint>
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Category</span>
        <select name="category" defaultValue={cur.category} className={field}>
          <option value="">Use generated ({m.generated.category})</option>
          {m.categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
          {cur.category && !m.categories.some((c) => c.id === cur.category) ? <option value={cur.category}>{cur.category} (no longer in the taxonomy)</option> : null}
        </select>
      </label>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium text-neutral-800">Tags (at most {m.limits.maxTags}; none ticked = use generated)</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {allTags.map((t) => (
            <label key={t} className="flex items-center gap-1.5 text-sm text-neutral-800">
              <input type="checkbox" name="tags" value={t} defaultChecked={cur.tags.includes(t)} /> {t}{knownTags.has(t) ? "" : " (not in the taxonomy)"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-neutral-800">Social title</span>
          <input name="socialTitle" defaultValue={cur.socialTitle} maxLength={200} className={field} placeholder={m.generated.socialTitle} />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-neutral-800">Social description</span>
          <textarea name="socialDescription" defaultValue={cur.socialDescription} rows={2} maxLength={400} className={field} placeholder={m.generated.socialDescription} />
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-neutral-800">Related pages to link from around the article</legend>
        <select name="relatedMode" defaultValue={cur.relatedMode} className={field}>
          <option value="generated">Use the suggestions</option>
          <option value="custom">Use exactly the ones I tick (none ticked = no related links)</option>
        </select>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {m.links.map((l) => (
            <label key={l.id} className="flex items-center gap-1.5 text-sm text-neutral-800">
              <input type="checkbox" name="relatedLinks" value={l.id} defaultChecked={cur.relatedLinks.includes(l.id)} /> {l.title} <span className="text-xs text-neutral-500">({l.status})</span>
            </label>
          ))}
          {orphanLinks.map((id) => (
            <label key={id} className="flex items-center gap-1.5 text-sm text-neutral-800">
              <input type="checkbox" name="relatedLinks" value={id} defaultChecked /> {id} <span className="text-xs text-neutral-500">(not in the link list)</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center gap-3">
        <button disabled={pending} className={buttonClass.primary}>{pending ? "Saving…" : "Save my SEO choices"}</button>
        <span className="text-xs text-neutral-500">Creates a new SEO version; earlier versions are kept.</span>
      </div>
    </form>
  );
}
