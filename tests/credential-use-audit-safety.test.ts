import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("credential-use audit write and exchange integration remains inert", () => {
  test("stores only bounded metadata and exposes no secret-bearing fields", async () => {
    const schema = await read("convex/schema.ts");
    const table = schema.slice(
      schema.indexOf("credentialUseAuditEvents:"),
      schema.indexOf("strategies:")
    );
    const validators = await read("convex/validators.ts");
    const eventInput = validators.slice(
      validators.indexOf("credentialUseSourceValidator"),
      validators.indexOf("strategyConfigValidator")
    );
    const implementation = await read("convex/credentialUseAudit.ts");
    const readerOutput = implementation.slice(
      implementation.indexOf("page: result.page.map"),
      implementation.indexOf(
        "    };",
        implementation.indexOf("page: result.page.map")
      )
    );
    const combined = `${table}\n${eventInput}\n${readerOutput}`;

    for (const forbidden of [
      "encryptedApiKey",
      "encryptedApiSecret",
      "Authorization",
      "accessToken",
      "apiSecret",
      "requestBody",
      "responseBody",
      "orderId",
      "amountAUD",
      "btcReceived",
      "errorMessage",
      "userAgent",
      "ipAddress",
    ]) {
      expect(combined).not.toContain(forbidden);
    }
    expect(combined).not.toContain('v.literal("sell")');
    expect(combined).not.toContain('v.literal("withdraw")');
  });

  test("is internal-write-only, tenant-derived on read, and execution-unwired", async () => {
    const implementation = await read("convex/credentialUseAudit.ts");
    expect(implementation).toContain("internalMutation");
    expect(implementation).toContain("authenticatedQuery");
    expect(implementation).toContain("ctx.tenant._id");
    expect(implementation).not.toMatch(/\bmutation\s*\(/);
    expect(implementation).not.toMatch(/^import .*bitaroo/im);
    expect(implementation).not.toContain("fetch(");
    expect(implementation).not.toContain("console.");

    const runtimeFiles = [
      ...new Bun.Glob("app/**/*.{ts,tsx}").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("components/**/*.{ts,tsx}").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("lib/**/*.ts").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("scripts/**/*.ts").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("convex/**/*.ts").scanSync({ cwd: projectRoot }),
      ...new Bun.Glob("*.{ts,tsx}").scanSync({ cwd: projectRoot }),
    ];
    for (const path of runtimeFiles) {
      if (
        path === "convex/credentialUseAudit.ts" ||
        path === "convex/schema.ts" ||
        path === "convex/validators.ts" ||
        path.startsWith("convex/_generated/")
      ) {
        continue;
      }
      const source = await read(path);
      expect(source).not.toContain("credentialUseAudit");
      expect(source).not.toContain("credentialUseAuditEvents");
    }
  });

  test("adds no scheduler and cannot control execution or retries", async () => {
    const implementation = await read("convex/credentialUseAudit.ts");
    for (const forbidden of [
      "claimDue",
      "recordExecution",
      "rearmAt",
      "nextRun",
      "createOrder",
      "buyWithAUD",
      "isRetryableStatus",
      "crons.",
      "scheduler",
    ]) {
      expect(implementation).not.toContain(forbidden);
    }
  });
});
