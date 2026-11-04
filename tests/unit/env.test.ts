import { describe, expect, it } from "vitest";
import { azureEnvSchema, EnvError, mongoEnvSchema, readEnv, serpEnvSchema } from "@/lib/env";

describe("readEnv", () => {
  it("names missing variables and never leaks values", () => {
    const secret = "sk-SUPER-SECRET-VALUE-1234567890";
    try {
      readEnv(azureEnvSchema, {
        AZURE_OPENAI_API_KEY: secret,
        AZURE_OPENAI_ENDPOINT: "https://x.openai.azure.com/wrong",
      });
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(EnvError);
      const msg = (e as Error).message;
      expect(msg).toContain("AZURE_OPENAI_ENDPOINT");
      expect(msg).toContain("MODEL_WRITER");
      expect(msg).not.toContain(secret);
    }
  });

  it("accepts a valid Azure v1 endpoint", () => {
    const env = readEnv(azureEnvSchema, {
      AZURE_OPENAI_ENDPOINT: "https://res.openai.azure.com/openai/v1/",
      AZURE_OPENAI_API_KEY: "k".repeat(32),
      MODEL_WRITER: "gpt-6.1-terra",
      MODEL_LIGHT: "gpt-6-luna",
    });
    expect(env.MODEL_LIGHT).toBe("gpt-6-luna");
  });

  it("rejects a non-mongodb URI", () => {
    expect(() => readEnv(mongoEnvSchema, { MONGODB_URI: "http://nope", MONGODB_DB: "x" })).toThrow(
      EnvError,
    );
  });

  it("treats empty strings as unset and defaults the SERP provider", () => {
    const env = readEnv(serpEnvSchema, { SERP_PROVIDER: "", SERP_API_KEY: "" });
    expect(env.SERP_PROVIDER).toBe("none");
    expect(env.SERP_API_KEY).toBeUndefined();
  });
});
