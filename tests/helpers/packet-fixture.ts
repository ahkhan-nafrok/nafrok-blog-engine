import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TopicPacket } from "@/schemas/topic-packet";

/** Packets saved as JSON have ISO strings where the schema wants Dates. Keys ending in "At" are revived. */
const reviveDates = (key: string, value: unknown) =>
  typeof value === "string" && /At$/.test(key) && !Number.isNaN(Date.parse(value)) ? new Date(value) : value;

/** A real packet copied from `npm run brief:run -- --topic=<id> --show`. Parsed with the shared TopicPacket schema. */
export function loadPacketFixture(name: string): TopicPacket {
  const raw = readFileSync(join(process.cwd(), "tests", "fixtures", "packets", `${name}.json`), "utf8");
  return TopicPacket.parse(JSON.parse(raw, reviveDates));
}
