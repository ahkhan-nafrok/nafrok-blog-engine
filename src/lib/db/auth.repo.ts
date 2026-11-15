import type { Collection } from "mongodb";
import type { LoginAttemptDoc } from "@/schemas";
import type { LoginAttemptStore } from "@/lib/auth/lockout";
import { newId } from "@/lib/ids";

/** The only code that writes `authAttempts`. Failures only; a TTL index deletes them after an hour. */
export class MongoLoginAttemptStore implements LoginAttemptStore {
  constructor(
    private readonly col: Collection<LoginAttemptDoc>,
    private readonly siteId: string,
  ) {}

  async countFailures(key: string, since: Date): Promise<number> {
    return this.col.countDocuments({ siteId: this.siteId, key, at: { $gte: since } });
  }

  async recordFailure(key: string, at: Date): Promise<void> {
    await this.col.insertOne({ _id: newId("att"), siteId: this.siteId, key, at });
  }

  async clearFailures(key: string): Promise<void> {
    await this.col.deleteMany({ siteId: this.siteId, key });
  }
}
