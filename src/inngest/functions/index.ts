import { weeklyResearch } from "./weekly-research";
import { topicBrief } from "./topic-brief";
import { articleWrite } from "./article-write";
import { seoPrepare } from "./seo-prepare";
import { seoSweep } from "./seo-sweep";

/** Register every function here. After adding one, re-sync the app in Inngest Cloud. */
export const functions = [weeklyResearch, topicBrief, articleWrite, seoPrepare, seoSweep];
