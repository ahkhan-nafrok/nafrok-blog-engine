import { describe, expect, it } from "vitest";
import { AzureTransport, toTransportError, type ChatCreate } from "@/lib/ai/azure-transport";
import { TransportError } from "@/lib/ai/types";

const req = {
  deployment: "gpt-6-luna",
  system: "sys",
  user: "usr",
  jsonSchema: { type: "object", properties: { a: { type: "string" } } },
  schemaName: "x",
  maxOutputTokens: 100,
  timeoutMs: 1000,
};
const okBody = { choices: [{ message: { content: '{"a":"b"}' }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 3 } };
const httpErr = (status: number, message: string, headers?: Record<string, string>) =>
  Object.assign(new Error(message), { status, headers });

describe("AzureTransport", () => {
  it("sends strict json_schema first and maps usage", async () => {
    const bodies: Record<string, unknown>[] = [];
    const create: ChatCreate = async (b) => { bodies.push(b); return okBody; };
    const r = await new AzureTransport(create).complete(req);
    expect(r).toEqual({ text: '{"a":"b"}', inputTokens: 12, outputTokens: 3, finishReason: "stop" });
    expect((bodies[0]?.response_format as { type: string }).type).toBe("json_schema");
    expect(bodies[0]).not.toHaveProperty("temperature");
  });

  it("falls back to json_object once, remembers it, and puts the schema in the prompt", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fallbacks: string[] = [];
    const create: ChatCreate = async (b) => {
      bodies.push(b);
      if ((b.response_format as { type: string }).type === "json_schema") throw httpErr(400, "Invalid response_format: json_schema not supported");
      return okBody;
    };
    const t = new AzureTransport(create, (d) => fallbacks.push(d));
    await t.complete(req);
    await t.complete(req);
    expect(bodies.map((b) => (b.response_format as { type: string }).type)).toEqual(["json_schema", "json_object", "json_object"]);
    expect(fallbacks).toEqual(["gpt-6-luna"]);
    const system = (bodies[1]?.messages as { content: string }[])[0]?.content ?? "";
    expect(system).toContain("JSON Schema");
  });

  it("classifies errors: 429 and 5xx transient with Retry-After, 400 and 401 permanent, network transient", async () => {
    const t429 = toTransportError(httpErr(429, "slow down", { "retry-after": "9" }));
    expect(t429).toMatchObject({ transient: true, status: 429, retryAfterMs: 9000 });
    expect(toTransportError(httpErr(429, "x", { "retry-after-ms": "1500" })).retryAfterMs).toBe(1500);
    expect(toTransportError(httpErr(503, "x")).transient).toBe(true);
    expect(toTransportError(httpErr(400, "content filter")).transient).toBe(false);
    expect(toTransportError(httpErr(401, "bad key")).transient).toBe(false);
    expect(toTransportError(Object.assign(new Error("x"), { name: "APIConnectionTimeoutError" })).transient).toBe(true);
    expect(toTransportError(new Error("weird")).transient).toBe(false);
    const headers = new Headers({ "retry-after": "3" });
    expect(toTransportError(httpErr(429, "x", headers as unknown as Record<string, string>)).retryAfterMs).toBe(3000);
  });

  it("surfaces non-format errors as TransportError without fallback", async () => {
    const create: ChatCreate = async () => { throw httpErr(500, "boom"); };
    await expect(new AzureTransport(create).complete(req)).rejects.toBeInstanceOf(TransportError);
  });
});
