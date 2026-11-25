import type { Collection, Db } from "mongodb";
import type {
  LoginAttemptDoc,
  ResearchRunDoc,
  RuntimeSettings,
  ScreeningDoc,
  SearchLogDoc,
  SerpCacheDoc,
  TopicDoc,
  TopicPacket,
  TopicReviewDoc,
  UsageLogDoc,
} from "@/schemas";
import type { ArticleDoc, ArticleRevisionDoc } from "@/schemas/writer/article";
import { getDb } from "./client";

export const COLLECTION_NAMES = {
  researchRuns: "researchRuns",
  topics: "topics",
  screenings: "screenings",
  topicPackets: "topicPackets",
  topicReviews: "topicReviews",
  usageLogs: "usageLogs",
  serpCache: "serpCache",
  searchLogs: "searchLogs",
  authAttempts: "authAttempts",
  config: "config",
  // Engine 2 (writer)
  articles: "articles",
  articleRevisions: "articleRevisions",
} as const;

export type Collections = {
  researchRuns: Collection<ResearchRunDoc>;
  topics: Collection<TopicDoc>;
  screenings: Collection<ScreeningDoc>;
  topicPackets: Collection<TopicPacket>;
  topicReviews: Collection<TopicReviewDoc>;
  usageLogs: Collection<UsageLogDoc>;
  serpCache: Collection<SerpCacheDoc>;
  searchLogs: Collection<SearchLogDoc>;
  authAttempts: Collection<LoginAttemptDoc>;
  config: Collection<RuntimeSettings>;
  articles: Collection<ArticleDoc>;
  articleRevisions: Collection<ArticleRevisionDoc>;
};

export function collectionsFor(db: Db): Collections {
  return {
    researchRuns: db.collection(COLLECTION_NAMES.researchRuns),
    topics: db.collection(COLLECTION_NAMES.topics),
    screenings: db.collection(COLLECTION_NAMES.screenings),
    topicPackets: db.collection(COLLECTION_NAMES.topicPackets),
    topicReviews: db.collection(COLLECTION_NAMES.topicReviews),
    usageLogs: db.collection(COLLECTION_NAMES.usageLogs),
    serpCache: db.collection(COLLECTION_NAMES.serpCache),
    searchLogs: db.collection(COLLECTION_NAMES.searchLogs),
    authAttempts: db.collection(COLLECTION_NAMES.authAttempts),
    config: db.collection(COLLECTION_NAMES.config),
    articles: db.collection(COLLECTION_NAMES.articles),
    articleRevisions: db.collection(COLLECTION_NAMES.articleRevisions),
  };
}

export async function getCollections(): Promise<Collections> {
  return collectionsFor(await getDb());
}


