import { ArticleView, PacketView, SeoStateView } from "./contract";
import type { PublishDeps } from "./deps";
import { sniffImageType, uploadedImageProblems } from "./images";

/** The image host as Engine 4 sees it (Cloudinary in production, a fake in tests). */
export interface ImageHost {
  upload(a: { bytes: Uint8Array; mime: string; publicId: string; tags?: string[] }): Promise<{ publicId: string; version: number; width: number; height: number; bytes: number; format: string }>;
  destroy(publicId: string): Promise<boolean>;
}

export type UploadCode = "not_drafted" | "empty" | "too_big" | "bad_type" | "too_small" | "bad_dims" | "busy" | "host_error";
export type UploadResult = { ok: true; imageId: string } | { ok: false; code: UploadCode };

/** The alt text Engine 3 suggested, used only to pre-fill the box. A person must still confirm it matches the picture. */
async function suggestedAlt(deps: PublishDeps, articleId: string, max: number): Promise<string> {
  try {
    const state = SeoStateView.safeParse(await deps.source.getSeoState(articleId));
    if (!state.success || !state.data.currentPacketId) return "";
    const packet = PacketView.safeParse(await deps.source.getPacket(state.data.currentPacketId));
    return packet.success ? packet.data.imageSpec.suggestedAlt.trim().slice(0, max) : "";
  } catch {
    return "";
  }
}

/**
 * Validates and stores one uploaded picture (blueprint section 7). The browser's claims are never trusted: the type
 * comes from the first bytes and the size from Cloudinary's own answer. A picture that fails after upload is deleted again.
 */
export async function processUpload(deps: PublishDeps, host: ImageHost, a: { articleId: string; by: string; bytes: Uint8Array; newUuid: () => string }): Promise<UploadResult> {
  const l = deps.config.limits.images;
  const siteId = deps.config.site.siteId;
  if (a.bytes.length === 0) return { ok: false, code: "empty" };
  if (a.bytes.length > l.maxBytes) return { ok: false, code: "too_big" };
  const mime = sniffImageType(a.bytes);
  if (!mime || !(l.types as string[]).includes(mime)) return { ok: false, code: "bad_type" };
  const article = ArticleView.safeParse(await deps.source.getArticle(a.articleId));
  if (!article.success || article.data.siteId !== siteId || article.data.status !== "drafted") return { ok: false, code: "not_drafted" };

  const imageId = `img_${a.newUuid()}`;
  const publicId = `${l.folder}/${imageId}`;
  let up: Awaited<ReturnType<ImageHost["upload"]>>;
  try {
    up = await host.upload({ bytes: a.bytes, mime, publicId, tags: ["nafrok-blog"] });
  } catch {
    return { ok: false, code: "host_error" };
  }
  const drop = () => host.destroy(up.publicId).catch(() => false);

  const problems = uploadedImageProblems(up, l);
  if (problems.length) {
    await drop();
    return { ok: false, code: up.width < l.minWidth || up.height < l.minHeight ? "too_small" : "bad_dims" };
  }
  const now = deps.now();
  await deps.states.ensure(siteId, a.articleId, now);
  await deps.images.insert({ _id: imageId, siteId, articleId: a.articleId, publicId: up.publicId, version: up.version, width: up.width, height: up.height, bytes: up.bytes, format: up.format, createdAt: now });
  const attached = await deps.states.setImage({ siteId, articleId: a.articleId, imageId, alt: await suggestedAlt(deps, a.articleId, l.altMaxChars), now, by: a.by });
  if (!attached) {
    // A publish run holds the article. The picture row stays (harmless), but the file is removed from the host.
    await drop();
    return { ok: false, code: "busy" };
  }
  return { ok: true, imageId };
}
