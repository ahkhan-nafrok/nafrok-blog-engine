// A9 + decision D1: does the standard `openai` SDK work against the Azure v1 endpoint with Terra and Luna?
// Prints pass/fail, tokens and timing per test. Never prints the key.
import OpenAI from "openai";
import { z } from "zod";
import { azureEnvSchema, readEnv } from "../src/lib/env";

const env = readEnv(azureEnvSchema);
const client = new OpenAI({ apiKey: env.AZURE_OPENAI_API_KEY, baseURL: env.AZURE_OPENAI_ENDPOINT });

const Answer = z.object({ city: z.string(), country: z.string() });
const answerJsonSchema = z.toJSONSchema(Answer);

type Test = {
  name: string;
  run: (model: string) => Promise<OpenAI.Chat.Completions.ChatCompletion>;
};

const tests: Test[] = [
  {
    name: "plain text",
    run: (model) =>
      client.chat.completions.create({
        model,
        messages: [{ role: "user", content: "Reply with the single word: ready" }],
        max_completion_tokens: 200,
      }),
  },
  {
    name: "json_object + zod",
    run: (model) =>
      client.chat.completions.create({
        model,
        messages: [
          {
            role: "user",
            content: 'Return JSON only: {"city":"...","country":"..."} for the capital of India.',
          },
        ],
        response_format: { type: "json_object" },
        max_completion_tokens: 400,
      }),
  },
  {
    name: "json_schema strict + zod",
    run: (model) =>
      client.chat.completions.create({
        model,
        messages: [{ role: "user", content: "Give the capital of India." }],
        response_format: {
          type: "json_schema",
          json_schema: { name: "answer", strict: true, schema: answerJsonSchema },
        },
        max_completion_tokens: 400,
      }),
  },
];

let anyFail = false;
for (const model of [env.MODEL_LIGHT, env.MODEL_WRITER]) {
  console.log(`\n== deployment: ${model}`);
  for (const t of tests) {
    const t0 = Date.now();
    try {
      const res = await t.run(model);
      const text = res.choices[0]?.message?.content ?? "";
      let valid = "n/a";
      if (t.name !== "plain text")
        valid = Answer.safeParse(JSON.parse(text)).success ? "zod OK" : "zod FAIL";
      if (valid === "zod FAIL") anyFail = true;
      console.log(
        `PASS  ${t.name.padEnd(24)} ${Date.now() - t0}ms  in=${res.usage?.prompt_tokens} out=${res.usage?.completion_tokens}  ${valid}`,
      );
    } catch (e) {
      anyFail = true;
      const err = e as { status?: number; code?: string; message?: string };
      console.log(
        `FAIL  ${t.name.padEnd(24)} ${Date.now() - t0}ms  status=${err.status ?? "?"} code=${err.code ?? "?"} ${err.message ?? ""}`,
      );
    }
  }
}
console.log(
  anyFail
    ? "\nSome tests failed. If json_schema fails on both models, use Option 2 (Vercel AI SDK)."
    : "\nAll passed: keep Option 1 (openai SDK).",
);
process.exit(anyFail ? 1 : 0);
