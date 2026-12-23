import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { processUpload, type UploadCode } from "@/engines/publish/upload";
import { requireAdmin } from "@/lib/auth/session";
import { CloudinaryClient } from "@/lib/cloudinary";
import { cloudinaryEnvSchema, EnvError, readEnv } from "@/lib/env";
import { makePublishDeps } from "@/lib/publish-deps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ARTICLE_ID = /^art_[0-9a-f-]{36}$/;
const CODE: Record<UploadCode, string> = { not_drafted: "img_not_drafted", empty: "img_empty", too_big: "img_too_big", bad_type: "img_bad_type", too_small: "img_too_small", bad_dims: "img_bad_dims", busy: "img_busy", host_error: "img_host_error" };

/** The page a browser form posts to. Same-site only: the Origin header must name this host. */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Admin-only picture upload. A route handler, not a server action, so the cap can be checked BEFORE the body is read
 * (Vercel accepts about 4.5 MB per request). Answers with a redirect back to the article's Publish screen.
 */
export async function POST(request: Request) {
  const session = await requireAdmin();
  if (!sameOrigin(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const back = (articleId: string, code: string) => NextResponse.redirect(new URL(articleId ? `/publish/${articleId}?r=${code}` : `/publish?r=${code}`, request.url), 303);

  const deps = await makePublishDeps();
  const max = deps.config.limits.images.maxBytes;
  // A browser form always states its size. Without it the whole body would be read before the cap could be applied.
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isFinite(declared) || declared <= 0) return NextResponse.json({ error: "length_required" }, { status: 411 });
  if (declared > max + 64 * 1024) return back("", "img_too_big");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return back("", "img_empty");
  }
  const articleId = typeof form.get("articleId") === "string" ? (form.get("articleId") as string) : "";
  if (!ARTICLE_ID.test(articleId)) return back("", "pub_bad_request");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return back(articleId, "img_empty");
  if (file.size > max) return back(articleId, "img_too_big");

  let creds;
  try {
    creds = readEnv(cloudinaryEnvSchema);
  } catch (e) {
    if (e instanceof EnvError) return back(articleId, "img_not_configured");
    throw e;
  }
  const host = new CloudinaryClient({ cloudName: creds.CLOUDINARY_CLOUD_NAME, apiKey: creds.CLOUDINARY_API_KEY, apiSecret: creds.CLOUDINARY_API_SECRET });
  const result = await processUpload({ ...deps, cloudName: creds.CLOUDINARY_CLOUD_NAME }, host, { articleId, by: session.email, bytes: new Uint8Array(await file.arrayBuffer()), newUuid: randomUUID });
  return back(articleId, result.ok ? "img_uploaded" : CODE[result.code]);
}
