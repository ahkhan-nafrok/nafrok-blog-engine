import { z } from "zod";

/** Contract of the search adapter (file 03, B6). Provider-specific code stays inside the adapter. */
export const SerpOrganicResult = z.object({
  position: z.number().int().positive(),
  title: z.string(),
  url: z.url(),
  domain: z.string(),
  snippet: z.string().default(""),
});

export const SerpResponse = z.object({
  query: z.string(),
  country: z.string().length(2),
  language: z.string().min(2),
  organicResults: z.array(SerpOrganicResult),
  relatedSearches: z.array(z.string()),
  peopleAlsoAsk: z.array(z.string()),
  features: z.array(z.string()),
  retrievedAt: z.date(),
});
export type SerpResponse = z.infer<typeof SerpResponse>;

export interface SearchAdapter {
  search(input: { query: string; country: string; language: string }): Promise<SerpResponse>;
}

/** What the provider told us when a call failed. Never contains the API key. */
export type ProviderErrorDetail = {
  outerStatus?: number | null | undefined;
  innerStatus?: number | null | undefined;
  errorHeader?: string | null | undefined;
  errorCode?: string | null | undefined;
};

/**
 * A failed provider call. `outcome` drives retry and the circuit breaker:
 * - transient: worth one retry (inner 5xx, 429, network error, timeout)
 * - blocked:   access problem (401/403/407); retrying will not help
 * - failed:    anything else (bad request, unreadable response)
 */
export class SerpProviderError extends Error {
  readonly outerStatus: number | null;
  readonly innerStatus: number | null;
  readonly errorHeader: string | null;
  readonly errorCode: string | null;

  constructor(
    public readonly outcome: "transient" | "blocked" | "failed",
    message: string,
    detail: ProviderErrorDetail = {},
  ) {
    super(message);
    this.name = "SerpProviderError";
    this.outerStatus = detail.outerStatus ?? null;
    this.innerStatus = detail.innerStatus ?? null;
    this.errorHeader = detail.errorHeader ?? null;
    this.errorCode = detail.errorCode ?? null;
  }

  get detail(): ProviderErrorDetail {
    return {
      outerStatus: this.outerStatus,
      innerStatus: this.innerStatus,
      errorHeader: this.errorHeader,
      errorCode: this.errorCode,
    };
  }
}