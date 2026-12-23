import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const vendorSdks = ["openai", "openai/*", "ai", "@ai-sdk/*"];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "node_modules/**", "next-env.d.ts", "coverage/**"]),

  // Boundary 1: engines and tools are plain TypeScript. No framework, no vendor SDK, no raw driver.
  // They reach models through src/lib/ai and data through src/lib/db (type-only imports are allowed).
  {
    files: ["src/engines/**/*.ts", "src/tools/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [...vendorSdks],
              message: "Engines and tools must call models through src/lib/ai, never a vendor SDK.",
              allowTypeImports: true,
            },
            {
              group: ["mongodb"],
              message: "Use src/lib/db repositories, not the raw driver.",
              allowTypeImports: true,
            },
            {
              group: ["next", "next/*", "inngest", "inngest/*"],
              message:
                "Engines and tools must not depend on the framework or the workflow runtime. Wrap them in src/inngest/functions.",
            },
            {
              group: ["@/app/*", "@/inngest/*"],
              message: "Engines and tools sit below the app and workflow layers.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 2: the research engine never imports another engine, and never touches Engine 2's code or storage.
  {
    files: ["src/engines/research/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/engines/writer",
                "@/engines/writer/*",
                "@/engines/seo",
                "@/engines/seo/*",
                "@/engines/audit",
                "@/engines/audit/*",
                "@/engines/publish",
                "@/engines/publish/*",
                "@/schemas/publish",
                "@/schemas/publish/*",
                "@/schemas/writer",
                "@/schemas/writer/*",
                "@/lib/db/articles.repo",
                "@/lib/db/packet-source",
                "@/lib/writer-deps",
              ],
              message:
                "Engines communicate only through saved records (Topic Packet), never by importing each other.",
            },
            { group: [...vendorSdks], message: "Use src/lib/ai.", allowTypeImports: true },
            { group: ["mongodb"], message: "Use src/lib/db.", allowTypeImports: true },
            {
              group: ["next", "next/*", "inngest", "inngest/*", "@/app/*", "@/inngest/*"],
              message: "Keep engines framework-free.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 3: only src/lib/ai may import a vendor model SDK (scripts may, for smoke tests).
  {
    files: [
      "src/lib/!(ai)/**/*.ts",
      "src/schemas/**/*.ts",
      "src/inngest/**/*.ts",
      "src/app/**/*.{ts,tsx}",
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [...vendorSdks],
              message: "Vendor model SDKs are imported only inside src/lib/ai.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 4: the writer engine (and its schemas) never import another engine, Engine 1's config or wiring, or the
  // database layer as values. It receives storage and the model client through ports (src/engines/writer/ports.ts).
  // Listed AFTER boundaries 1 and 3 because in flat config the last matching block replaces the rule's options.
  {
    files: ["src/engines/writer/**/*.ts", "src/schemas/writer/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/engines/research",
                "@/engines/research/*",
                "@/engines/seo",
                "@/engines/seo/*",
                "@/engines/audit",
                "@/engines/audit/*",
                "../research",
                "../research/*",
                "../../research/*",
                "../seo",
                "../seo/*",
                "../audit",
                "../audit/*",
                "@/engines/publish",
                "@/engines/publish/*",
                "../publish",
                "../publish/*",
                "../../publish/*",
                "@/schemas/publish",
                "@/schemas/publish/*",
              ],
              message: "Engines communicate only through saved records (Topic Packet), never by importing each other.",
            },
            {
              group: ["@/lib/config/engine-1", "@/lib/brief-deps", "@/lib/research-deps", "@/lib/ai/factory"],
              message: "Engine 2 has its own config and wiring (src/lib/writer-deps.ts). Do not borrow Engine 1's.",
            },
            {
              group: ["@/lib/db/*"],
              message: "Use the ports in src/engines/writer/ports.ts; the Mongo classes are wired in src/lib/writer-deps.ts.",
              allowTypeImports: true,
            },
            { group: [...vendorSdks], message: "Use src/lib/ai.", allowTypeImports: true },
            { group: ["mongodb"], message: "Use src/lib/db.", allowTypeImports: true },
            {
              group: ["next", "next/*", "inngest", "inngest/*", "@/app/*", "@/inngest/*"],
              message: "Keep engines framework-free.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 5: Engine 3 (SEO) imports nothing from Engine 1 or Engine 2: no engine code, schemas, config, wiring or
  // repositories. It states what it reads in src/engines/seo/contract.ts and reaches data through ports.
  // Listed last because in flat config the last matching block replaces the rule's options.
  // The reverse direction (Engines 1 and 2 never import Engine 3) is enforced by tests/unit/seo-boundary.test.ts.
  {
    files: ["src/engines/seo/**/*.ts", "src/schemas/seo/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/engines/research",
                "@/engines/research/*",
                "@/engines/writer",
                "@/engines/writer/*",
                "@/engines/audit",
                "@/engines/audit/*",
                "@/engines/publish",
                "@/engines/publish/*",
                "@/schemas/publish",
                "@/schemas/publish/*",
                "@/schemas/writer",
                "@/schemas/writer/*",
                "@/schemas/topic-packet",
                "@/schemas/topic",
                "**/research/**",
                "**/writer/**",
              ],
              message: "Engine 3 reads saved records through its own contract; it never imports Engine 1 or 2.",
            },
            {
              group: ["@/lib/config/engine-1", "@/lib/config/engine-2", "@/lib/brief-deps", "@/lib/research-deps", "@/lib/writer-deps", "@/lib/writer-model", "@/lib/ai/factory"],
              message: "Engine 3 has its own config and wiring.",
            },
            { group: ["@/lib/db/*"], message: "Use the ports in src/engines/seo/ports.ts.", allowTypeImports: true },
            { group: [...vendorSdks], message: "Use src/lib/ai.", allowTypeImports: true },
            { group: ["mongodb"], message: "Use src/lib/db.", allowTypeImports: true },
            {
              group: ["next", "next/*", "inngest", "inngest/*", "@/app/*", "@/inngest/*"],
              message: "Keep engines framework-free.",
            },
          ],
        },
      ],
    },
  },

  // Boundary 6: Engine 4 (publishing) imports nothing from Engines 1, 2 or 3: no engine code, schemas, config, wiring or
  // repositories. It states what it reads in src/engines/publish/contract.ts and reaches data through ports.
  // Listed last because in flat config the last matching block replaces the rule's options.
  // The reverse direction (Engines 1 to 3 never import Engine 4) is enforced above and by tests/unit/pub-boundary.test.ts.
  {
    files: ["src/engines/publish/**/*.ts", "src/schemas/publish/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/engines/research",
                "@/engines/research/*",
                "@/engines/writer",
                "@/engines/writer/*",
                "@/engines/seo",
                "@/engines/seo/*",
                "@/engines/audit",
                "@/engines/audit/*",
                "@/schemas/writer",
                "@/schemas/writer/*",
                "@/schemas/seo",
                "@/schemas/seo/*",
                "@/schemas/topic-packet",
                "@/schemas/topic",
                "**/research/**",
                "**/writer/**",
                "**/seo/**",
              ],
              message: "Engine 4 reads saved records through its own contract; it never imports Engine 1, 2 or 3.",
            },
            {
              group: ["@/lib/config/engine-1", "@/lib/config/engine-2", "@/lib/config/engine-3", "@/lib/brief-deps", "@/lib/research-deps", "@/lib/writer-deps", "@/lib/writer-model", "@/lib/seo-deps", "@/lib/seo-model", "@/lib/ai/factory"],
              message: "Engine 4 has its own config and wiring.",
            },
            { group: ["@/lib/db/*"], message: "Use the ports in src/engines/publish/ports.ts.", allowTypeImports: true },
            { group: [...vendorSdks], message: "Engine 4 uses no model.", allowTypeImports: true },
            { group: ["mongodb"], message: "Use src/lib/db.", allowTypeImports: true },
            {
              group: ["next", "next/*", "inngest", "inngest/*", "@/app/*", "@/inngest/*"],
              message: "Keep engines framework-free.",
            },
          ],
        },
      ],
    },
  },
]);
