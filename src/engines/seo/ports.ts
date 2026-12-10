/**
 * Engine 3's read side of Engine 1 and Engine 2 data. There is deliberately NO write method here: Engine 3 never
 * changes an article, a revision, a topic or a packet. Values are returned unparsed; contract.ts validates them.
 */
export interface SeoSource {
  getArticle(articleId: string): Promise<unknown>;
  getRevision(articleId: string, revision: number): Promise<unknown>;
  /** The packet with exactly this version: the brief the article was written from, never "latest". */
  getPacket(topicId: string, packetVersion: number): Promise<unknown>;
  /** Drafted articles, newest change first. Used by the sweeper (E3-3) and the analyse script. */
  listDrafted(limit: number): Promise<Array<{ articleId: string; currentRevision: number }>>;
}
