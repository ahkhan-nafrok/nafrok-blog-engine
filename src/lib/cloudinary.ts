import { createHash } from "node:crypto";

export type CloudinaryCreds = { cloudName: string; apiKey: string; apiSecret: string };
export type Fetch = typeof fetch;

/** Thrown for an answer from Cloudinary that is not a success. Never contains a key or secret. */
export class CloudinaryError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
  ) {
    super(message);
    this.name = "CloudinaryError";
  }
}

/**
 * Cloudinary's signature (documented): sort the parameters by name, join as "k=v" with "&", append the API secret,
 * SHA-1, hex. File, cloud_name, resource_type, api_key and the signature itself are never part of it.
 */
export function signParams(params: Record<string, string | number | boolean>, apiSecret: string): string {
  const toSign = Object.entries(params)
    .filter(([k]) => !["file", "cloud_name", "resource_type", "api_key", "signature"].includes(k))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join("&");
  return createHash("sha1").update(`${toSign}${apiSecret}`).digest("hex");
}

export type UploadedImage = { publicId: string; version: number; width: number; height: number; bytes: number; format: string };

const base = (cloud: string) => `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}`;

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}
const errorText = (j: Record<string, unknown>, status: number) => {
  const e = j.error as { message?: unknown } | undefined;
  return typeof e?.message === "string" ? e.message.slice(0, 200) : `HTTP ${status}`;
};

/** Server-side Cloudinary client with an injectable fetch, so tests never touch the network. */
export class CloudinaryClient {
  constructor(
    private readonly creds: CloudinaryCreds,
    private readonly fetchImpl: Fetch = fetch,
    private readonly nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
    private readonly timeoutMs = 25_000,
  ) {}

  async upload(a: { bytes: Uint8Array; mime: string; publicId: string; tags?: string[] }): Promise<UploadedImage> {
    const params: Record<string, string> = { overwrite: "false", public_id: a.publicId, timestamp: String(this.nowSeconds()) };
    if (a.tags?.length) params.tags = a.tags.join(",");
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.set(k, v);
    form.set("api_key", this.creds.apiKey);
    form.set("signature", signParams(params, this.creds.apiSecret));
    form.set("file", new Blob([a.bytes as BlobPart], { type: a.mime }), "upload");
    const res = await this.fetchImpl(`${base(this.creds.cloudName)}/image/upload`, { method: "POST", body: form, signal: AbortSignal.timeout(this.timeoutMs) });
    const j = await readJson(res);
    if (!res.ok) throw new CloudinaryError(`Cloudinary refused the upload: ${errorText(j, res.status)}`, res.status);
    const w = Number(j.width);
    const h = Number(j.height);
    const bytes = Number(j.bytes);
    const version = Number(j.version);
    if (typeof j.public_id !== "string" || ![w, h, bytes, version].every((n) => Number.isFinite(n) && n > 0)) throw new CloudinaryError("Cloudinary's answer to the upload was incomplete.", res.status);
    return { publicId: j.public_id, version, width: w, height: h, bytes, format: typeof j.format === "string" ? j.format : "" };
  }

  /** Deletes an image. Returns true when it is gone (including "not found"). */
  async destroy(publicId: string): Promise<boolean> {
    const params: Record<string, string> = { public_id: publicId, timestamp: String(this.nowSeconds()) };
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.set(k, v);
    form.set("api_key", this.creds.apiKey);
    form.set("signature", signParams(params, this.creds.apiSecret));
    const res = await this.fetchImpl(`${base(this.creds.cloudName)}/image/destroy`, { method: "POST", body: form, signal: AbortSignal.timeout(this.timeoutMs) });
    const j = await readJson(res);
    if (!res.ok) throw new CloudinaryError(`Cloudinary refused the delete: ${errorText(j, res.status)}`, res.status);
    return j.result === "ok" || j.result === "not found";
  }

  /** Confirms the three values work. Returns the status text Cloudinary gives ("OK"). */
  async ping(): Promise<string> {
    const auth = Buffer.from(`${this.creds.apiKey}:${this.creds.apiSecret}`).toString("base64");
    const res = await this.fetchImpl(`${base(this.creds.cloudName)}/ping`, { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(this.timeoutMs) });
    const j = await readJson(res);
    if (!res.ok) throw new CloudinaryError(`Cloudinary did not accept the credentials: ${errorText(j, res.status)}`, res.status);
    return typeof j.status === "string" ? j.status : "OK";
  }
}
