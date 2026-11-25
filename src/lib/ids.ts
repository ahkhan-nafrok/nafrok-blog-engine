import { randomUUID } from "node:crypto";

export type IdPrefix = "run" | "top" | "pkt" | "use" | "scr" | "log" | "att" | "art";

/** String ids with a readable prefix, so a pasted id tells you what it is. */
export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomUUID()}`;
}

