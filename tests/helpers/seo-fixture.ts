/* eslint-disable @typescript-eslint/no-explicit-any -- these tests build deliberately malformed or partial records and fake drivers */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SeoSource } from "@/engines/seo/ports";

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** The first article written live (2026-12-01) with its brief, as the database holds them. Competitor pages trimmed. */
export function firstArticle(): { packet: Record<string, any>; article: Record<string, any>; revision: Record<string, any> } {
  const text = readFileSync(path.resolve("tests/fixtures/seo/first-article.json"), "utf8");
  return JSON.parse(text, (_k, v) => (typeof v === "string" && ISO.test(v) ? new Date(v) : v));
}

/** In-memory source. Each record can be replaced to build a broken case. */
export function memorySource(data = firstArticle()): SeoSource & { data: ReturnType<typeof firstArticle> } {
  return {
    data,
    getArticle: async (id) => (data.article?._id === id ? data.article : null),
    getRevision: async (id, n) => (data.revision?.articleId === id && data.revision.revision === n ? data.revision : null),
    getPacket: async (topic, v) => (data.packet?.topicId === topic && data.packet.packetVersion === v ? data.packet : null),
    listDrafted: async () => (data.article?.status === "drafted" ? [{ articleId: data.article._id, currentRevision: data.article.currentRevision }] : []),
    listDraftedPage: async (after) => (data.article?.status === "drafted" && (after === null || data.article._id > after) ? [{ articleId: data.article._id, currentRevision: data.article.currentRevision }] : []),
  };
}
