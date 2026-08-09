import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["convex/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/_generated/server", "**/_generated/server.js"],
              importNames: ["query", "mutation", "action"],
              message:
                "Use the authenticated tenant builders; raw public Convex functions are forbidden.",
            },
            {
              // _generated/server re-exports these verbatim, so importing them directly
              // produces an identical PUBLIC function while sidestepping the rule above.
              group: ["convex/server"],
              importNames: ["queryGeneric", "mutationGeneric", "actionGeneric"],
              message:
                "Use the authenticated tenant builders; raw public Convex functions are forbidden.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["convex/tenantAuth.ts"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Convex generated files:
    "convex/_generated/**",
  ]),
]);

export default eslintConfig;
