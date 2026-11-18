import { weeklyResearch } from "./weekly-research";
import { topicBrief } from "./topic-brief";

/** Register every function here. After adding one, re-sync the app in Inngest Cloud. */
export const functions = [weeklyResearch, topicBrief];