"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { buttonClass } from "../../../components";
import { saveEditAction, type EditState } from "./actions";

type Initial = { title: string; summary: string; body: string };

const countWords = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0);

export function EditForm({ articleId, baseRevision, initial }: { articleId: string; baseRevision: number; initial: Initial }) {
  const [state, action, pending] = useActionState<EditState, FormData>(saveEditAction, null);
  // Controlled fields: a refused save never clears what was typed.
  const [title, setTitle] = useState(initial.title);
  const [summary, setSummary] = useState(initial.summary);
  const [body, setBody] = useState(initial.body);
  const field = "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none";

  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="articleId" value={articleId} />
      <input type="hidden" name="baseRevision" value={baseRevision} />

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

      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Title</span>
        <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={field} required />
        <span className="text-xs text-neutral-500">{title.trim().length} characters (5 to 120). Engine 3 will use this as the base for the page title.</span>
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Summary</span>
        <textarea name="summary" value={summary} onChange={(e) => setSummary(e.target.value)} rows={3} maxLength={800} className={field} required />
        <span className="text-xs text-neutral-500">{summary.trim().length} characters (20 to 500). Two or three plain sentences.</span>
      </label>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-neutral-800">Article text (Markdown)</span>
        <textarea name="body" value={body} onChange={(e) => setBody(e.target.value)} rows={30} className={`${field} font-mono leading-relaxed`} spellCheck required />
        <span className="text-xs text-neutral-500">
          {countWords(body).toLocaleString("en-IN")} words. Sections start with ##, parts of a section with ###. No # line (the title is added separately), and keep the call-to-action link as it is.
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={`${buttonClass.primary} disabled:opacity-60`}>
          {pending ? "Saving…" : "Save as a new revision"}
        </button>
        <Link href={`/articles/${articleId}`} className={buttonClass.secondary}>Cancel</Link>
        <span className="text-xs text-neutral-500">Revision {baseRevision} stays as it is. The checks run again on what you save.</span>
      </div>
    </form>
  );
}
