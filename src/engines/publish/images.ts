import type { PubPresentation } from "@/schemas/publish/config";
import type { PubLimits } from "@/schemas/publish/config";

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

/** The real type of a file from its first bytes. The file name and the browser's claim are never trusted. */
export function sniffImageType(b: Uint8Array): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

export type UploadedFacts = { width: number; height: number; bytes: number; format: string };

/** Problems with an image as REPORTED BY Cloudinary after upload. Empty list = fine. */
export function uploadedImageProblems(f: UploadedFacts, l: PubLimits["images"]): string[] {
  const p: string[] = [];
  if (f.width < l.minWidth || f.height < l.minHeight) p.push(`The image is ${f.width}×${f.height}px; it must be at least ${l.minWidth}×${l.minHeight}px.`);
  if (f.width > l.maxSide || f.height > l.maxSide) p.push(`The image is ${f.width}×${f.height}px; the longest side may be at most ${l.maxSide}px.`);
  if (f.bytes > l.maxBytes) p.push(`The image is larger than ${Math.round(l.maxBytes / 1048576)} MB.`);
  return p;
}

export type ImageRef = { cloudName: string; publicId: string; version: number };
export type ImageUrls = { hero: string; card: string; social: string; jsonLd: string[] };

const at = (r: ImageRef, transform: string, ext = "") =>
  `https://res.cloudinary.com/${encodeURIComponent(r.cloudName)}/image/upload/${transform}/v${r.version}/${r.publicId.split("/").map(encodeURIComponent).join("/")}${ext}`;

/**
 * Every public address of an image, built from the stored id and version only. Social and structured-data crops are
 * JPEG (some crawlers ignore WebP and AVIF). Structured-data crops use "limit fill": a smaller source is never stretched.
 */
export function imageUrls(r: ImageRef, p: PubPresentation["images"]): ImageUrls {
  return {
    social: at(r, `c_fill,g_auto,w_${p.social.width},h_${p.social.height},f_jpg,q_auto`, ".jpg"),
    jsonLd: p.jsonLd.map((x) => at(r, `c_lfill,g_auto,w_${x.width},h_${x.height},f_jpg,q_auto`, ".jpg")),
    hero: at(r, `c_limit,w_${p.hero.width},f_auto,q_auto`),
    card: at(r, `c_fill,g_auto,w_${p.card.width},h_${p.card.height},f_auto,q_auto`),
  };
}
