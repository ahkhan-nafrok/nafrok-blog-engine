import { searchConsole } from "./search-console";
import { briefDelivery } from "./brief-delivery";
import { weeklyResearch } from "./weekly-research";
import { topicBrief } from "./topic-brief";
import { articleWrite } from "./article-write";
import { seoPrepare } from "./seo-prepare";
import { seoSweep } from "./seo-sweep";
import { publishRun } from "./publish-run";
import { publishSweep } from "./publish-sweep";
import { publishNotify } from "./publish-notify";

/** Register every function here. After adding one, re-sync the app in Inngest Cloud. */
export const functions = [weeklyResearch, searchConsole, topicBrief, briefDelivery, articleWrite, seoPrepare, seoSweep, publishRun, publishSweep, publishNotify];
