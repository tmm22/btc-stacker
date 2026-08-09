import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("recent-auth foundation remains inert", () => {
  test("is server-only and does not encode or replay sensitive actions", async () => {
    const source = await read("lib/recent-auth.ts");
    expect(source).toContain('import "server-only"');
    expect(source).toContain("checkRecentAuth");
    expect(source).toContain("authenticatedAt: recent.authenticatedAt.getTime()");
    expect(source).not.toContain("apiKey");
    expect(source).not.toContain("amountAUD");
    expect(source).not.toContain("executeStrategy");
    expect(source).not.toContain("fetch(");
    expect(source).not.toContain("console.");
  });

  test("no route or executor uses the helper before adoption", async () => {
    for (const path of new Bun.Glob("app/**/route.ts").scanSync({ cwd: projectRoot })) {
      const source = await read(path);
      if (path === "app/reauthenticate/route.ts") {
        expect(source).toContain("sanitizeReauthenticationReturnTo");
        expect(source).not.toContain("requireRecentApiUser");
        expect(source).not.toContain("requireRecentOwnerApiUser");
      } else {
        expect(source).not.toContain("recent-auth");
        expect(source).not.toContain("requireRecentApiUser");
        expect(source).not.toContain("requireRecentOwnerApiUser");
      }
    }
  });

  test("the reauthentication route remains protected by the auth proxy", async () => {
    const proxy = await read("proxy.ts");
    expect(proxy).not.toContain('"/reauthenticate"');
    expect(proxy).toContain("authkitProxy");
    expect(proxy).toContain("enabled: true");
  });

  test("the reauthentication endpoint stays GET-only and side-effect free", async () => {
    const route = await read("app/reauthenticate/route.ts");
    expect(route).toContain("export async function GET");
    expect(route).not.toMatch(/export\s+(?:async\s+)?function\s+(?:POST|PUT|PATCH|DELETE)/);
    expect(route).not.toContain("request.json");
    expect(route).not.toContain("fetch(");
    expect(route).not.toContain("ConvexHttpClient");
    expect(route).not.toContain("resolveTenantBitarooApiKey");
    expect(route).not.toContain("createBitarooClient");
    expect(route).not.toContain("executeStrategy");
    expect(route).not.toContain("amountAUD");
    expect(route).not.toContain("mutation");
  });
});
