import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("server credential boundary", () => {
  test("the public locator contains no credential ciphertext", async () => {
    const source = await read("convex/tenantQueries.ts");
    const locator = source.slice(
      source.indexOf("export const getCredentialLocator"),
      source.indexOf("export const listStrategies")
    );
    expect(locator).toContain("ctx.tenant._id");
    expect(locator).toContain("credential?._id");
    expect(locator).not.toContain("encryptedApiKey");
    expect(locator).not.toContain("encryptedApiSecret");
  });

  test("the resolver neither logs nor retries credential material", async () => {
    const source = await read("lib/server-credentials.ts");
    const clientSource = await read("lib/tenant-convex.ts");
    expect(source).toContain('import "server-only"');
    expect(clientSource).toContain('import "server-only"');
    expect(source).not.toContain("console.");
    expect(source).not.toMatch(/retry/i);
    expect(source).not.toContain("setTimeout");
    expect(source).not.toContain("X-Encrypted-Api-Key");
  });

  test("the scheduled executor never fetches credentials after claiming a job", async () => {
    const cron = await read("app/api/cron/route.ts");
    expect(cron).not.toContain("server-credentials");
    expect(cron).not.toContain("resolveTenantBitarooApiKey");
    expect(cron).not.toContain("/credentials/get");
  });
});
