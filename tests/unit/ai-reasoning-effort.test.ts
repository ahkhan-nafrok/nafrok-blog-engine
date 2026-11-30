import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AzureModelClient } from "@/lib/ai/client";
import { AzureTransport, type ChatCreate } from "@/lib/ai/azure-transport";
import { FakeTransport } from "@/lib/ai/fake-transport";
import { TransportError } from "@/lib/ai/types";
import { SpendMeter } from "@/lib/spend/meter";
import { MemoryUsageStore } from "../helpers/memory-usage-store";

const req = {
  deployment: "gpt-6.1-terra", system: "sys", user: "usr", jsonSchema: { type: "object" }, schemaName: "x",
  maxOutputTokens: 100, timeoutMs: 1000,
};
const okBody = { choices: [{ message: { content: '{"a":"b"}' }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } };
const httpErr = (status: number, message: string) => Object.assign(new Error(message), { status });

describe("reasoning effort (optional, additive)", () => {
  it("sends nothing extra when no effort is asked for", async () => {
    const bodies: Record<string, unknown>[] = [];
    const create: ChatCreate = async (b) => { bodies.push(b); return okBody; };
    await new AzureTransport(create).complete(req);
    expect(bodies[0]).not.toHaveProperty("reasoning_effort");
  });

  it("sends reasoning_effort when asked", async () => {
    const bodies: Record<string, unknown>[] = [];
    const create: ChatCreate = async (b) => { bodies.push(b); return okBody; };
    await new AzureTransport(create).complete({ ...req, reasoningEffort: "low" });
    expect(bodies[0]?.reasoning_effort).toBe("low");
  });

  it("drops it once when the deployment rejects it, remembers that, and still answers", async () => {
    const bodies: Record<string, unknown>[] = [];
    const notes: string[] = [];
    const create: ChatCreate = async (b) => {
      bodies.push(b);
      if ("reasoning_effort" in b) throw httpErr(400, "Unsupported parameter: 'reasoning_effort' is not supported with this model.");
      return okBody;
    };
    const t = new AzureTransport(create, (_d, why) => notes.push(why));
    expect((await t.complete({ ...req, reasoningEffort: "medium" })).text).toBe('{"a":"b"}');
    await t.complete({ ...req, reasoningEffort: "medium" });
    expect(bodies.map((b) => "reasoning_effort" in b)).toEqual([true, false, false]);
    expect(notes).toEqual(["reasoning_effort rejected; calling without it"]);
  });

  it("can fall back twice: without reasoning_effort AND to json_object", async () => {
    const bodies: Record<string, unknown>[] = [];
    const create: ChatCreate = async (b) => {
      bodies.push(b);
      if ("reasoning_effort" in b) throw httpErr(400, "Unsupported parameter: reasoning_effort");
      if ((b.response_format as { type: string }).type === "json_schema") throw httpErr(400, "Invalid response_format json_schema");
      return okBody;
    };
    const r = await new AzureTransport(create).complete({ ...req, reasoningEffort: "high" });
    expect(r.text).toBe('{"a":"b"}');
    expect(bodies).toHaveLength(3);
  });

  it("does not hide an unrelated 400 behind the fallback", async () => {
    const create: ChatCreate = async () => { throw httpErr(400, "content filter triggered"); };
    await expect(new AzureTransport(create).complete({ ...req, reasoningEffort: "low" })).rejects.toBeInstanceOf(TransportError);
  });

  it("the model client passes the effort through, and leaves it out when the call has none", async () => {
    const transport = new FakeTransport([{ json: { a: "b" } }, { json: { a: "b" } }]);
    const usage = new MemoryUsageStore();
    const client = new AzureModelClient({
      transport, usage, spend: new SpendMeter({ store: usage, getCapUsd: async () => 5 }), siteId: "nafrok",
      deployments: { light: "l", writer: "w" }, pricing: { verified: false, source: "t", light: { inputUsdPerMillion: 1, outputUsdPerMillion: 1 }, writer: { inputUsdPerMillion: 1, outputUsdPerMillion: 1 } },
      retries: { maxAttempts: 1, baseDelayMs: 100, maxDelayMs: 100 }, minGapSeconds: 0, runBudget: { maxModelCalls: 5, maxCostUsd: 1 }, sleep: async () => {},
    });
    const call = { stage: "e2_outline" as const, role: "writer" as const, system: "s", input: "i", schema: z.object({ a: z.string() }), schemaName: "x", ceiling: { maxInputTokens: 1000, maxOutputTokens: 1000 } };
    await client.call({ ...call, reasoningEffort: "low" });
    await client.call(call);
    expect(transport.requests[0]?.reasoningEffort).toBe("low");
    expect(transport.requests[1]).not.toHaveProperty("reasoningEffort");
  });
});
