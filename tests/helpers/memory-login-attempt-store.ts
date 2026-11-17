import type { LoginAttemptStore } from "@/lib/auth/lockout";

/** In-memory twin of MongoLoginAttemptStore for unit tests. */
export class MemoryLoginAttemptStore implements LoginAttemptStore {
  rows: Array<{ key: string; at: Date }> = [];

  async countFailures(key: string, since: Date): Promise<number> {
    return this.rows.filter((r) => r.key === key && r.at.getTime() >= since.getTime()).length;
  }
  async recordFailure(key: string, at: Date): Promise<void> {
    this.rows.push({ key, at });
  }
  async clearFailures(key: string): Promise<void> {
    this.rows = this.rows.filter((r) => r.key !== key);
  }
}
