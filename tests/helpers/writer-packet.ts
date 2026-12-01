import { TopicPacket } from "@/schemas/topic-packet";
import { T0, TOPIC_ID } from "./writer-builders";

export const CTA_URL = "https://nafrok.com/services/crm-pipelines";

/**
 * A complete packet in the shape Engine 1 stores, parsed with the real shared schema so that a change to the packet
 * fails here, at the factory, and says which field.
 */
export function makePacket(over: Partial<TopicPacket> = {}): TopicPacket {
  return TopicPacket.parse({
    _id: `pkt_${TOPIC_ID}_v1`,
    packetVersion: 1,
    topicId: TOPIC_ID,
    siteId: "nafrok",
    createdAt: T0,
    models: ["gpt-6-luna"],
    ruleVersions: { qualityGate: 1 },
    workingTitle: "Sales pipeline template",
    description: "A short description of the reader, the problem, the questions and the limits of the article.",
    targetReader: "An Indian small business owner who tracks deals on a sheet.",
    searchIntent: "transactional",
    funnelStage: "consideration",
    topicType: "evergreen",
    timeSensitive: false,
    primaryKeyword: "sales pipeline template",
    secondaryKeywords: ["pipeline stages"],
    relatedQuestions: [],
    mustCover: ["fields", "stages", "stage rules", "whatsapp leads", "upkeep", "moving to a crm"],
    mustAvoid: ["Do not promise sales growth"],
    outlineGaps: [],
    keyFacts: [{ statement: "A pipeline has 5 stages in this source.", sourceUrl: "https://example.com/a", retrievedAt: T0 }],
    angle: "practical",
    suggestedCTA: `Talk to us about CRM pipelines. (CRM pipelines, ${CTA_URL})`,
    sources: [{ url: "https://example.com/a", title: "Example A", retrievedAt: T0 }],
    riskFlags: [],
    metrics: {
      volume: "not measured",
      competitionProxy: { value: 0.5, method: "share of heavy domains in top 10", label: "proxy, not measured keyword difficulty" },
    },
    registryVerdict: { verdict: "OK", ruleId: "NONE", matchedTopicIds: [], similarity: null },
    ...over,
  });
}
