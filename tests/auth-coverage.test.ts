import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("authentication coverage invariants", () => {
  const humanApiRoutes = [
    "app/api/bitaroo/balance/route.ts",
    "app/api/bitaroo/market/route.ts",
    "app/api/bitaroo/orders/route.ts",
    "app/api/bitaroo/trades/route.ts",
    "app/api/purchases/route.ts",
    "app/api/strategies/config/route.ts",
  ];
  const lockedApiRoutes = [
    "app/api/settings/route.ts",
    "app/api/strategies/execute/route.ts",
    "app/api/strategies/sync/route.ts",
  ];
  const infrastructureApiRoutes = [
    "app/api/cron/route.ts",
    "app/api/health/route.ts",
  ];

  test("every API route has an explicit security classification", () => {
    const actual = Array.from(
      new Bun.Glob("app/api/**/route.ts").scanSync({ cwd: projectRoot })
    ).sort();
    const classified = [
      ...humanApiRoutes,
      ...lockedApiRoutes,
      ...infrastructureApiRoutes,
    ].sort();

    expect(actual).toEqual(classified);
  });

  test("every enabled human API route calls the load-bearing auth helper", async () => {
    for (const route of humanApiRoutes) {
      const source = await read(route);
      expect(source).toContain("requireApiUser");
      expect(source).toContain("isAuthErrorResponse");
    }
  });

  test("every dashboard page has its own server-side auth check", async () => {
    const pages = [
      "app/dashboard/page.tsx",
      "app/dashboard/strategies/page.tsx",
      "app/dashboard/settings/page.tsx",
      "app/dashboard/history/page.tsx",
    ];

    for (const page of pages) {
      expect(await read(page)).toContain("await requirePageUser()");
    }
  });

  test("the root page is also restricted to the owner allowlist", async () => {
    expect(await read("app/page.tsx")).toContain("await requirePageUser()");
  });

  test("proxy is secure for pages while APIs keep route-appropriate responses", async () => {
    const source = await read("proxy.ts");

    expect(source).toContain("authkitProxy");
    expect(source).toContain("enabled: true");
    expect(source).toContain('"/api/:path*"');
    expect(source).toContain("api/(?:cron|health)(?:/|$)");
    expect(source).toContain('"/callback"');
    expect(source).toContain('"/sign-in"');

    const matcher = source.match(/matcher:\s*\[\s*"([^"]+)"/)?.[1];
    expect(matcher).toBeDefined();
    const utility = resolve(
      projectRoot,
      "node_modules/next/dist/experimental/testing/server/middleware-testing-utils.js"
    );
    const urls = [
      "/api/cron",
      "/api/health",
      "/api/cronfoo",
      "/api/healthcheck",
      "/api/settings",
      "/reauthenticate",
      "/dashboard",
    ];
    const script = [
      `const { unstable_doesMiddlewareMatch: match } = require(${JSON.stringify(utility)});`,
      `const config = ${JSON.stringify({ matcher: [matcher!] })};`,
      `const urls = ${JSON.stringify(urls)};`,
      "process.stdout.write(JSON.stringify(urls.map((url) => match({ config, nextConfig: {}, url }))));",
    ].join("\n");
    const probe = Bun.spawnSync(["node", "-e", script], { cwd: projectRoot });

    expect(probe.exitCode).toBe(0);
    expect(JSON.parse(probe.stdout.toString())).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  test("callback and sign-in use the current AuthKit route APIs", async () => {
    expect(await read("app/callback/route.ts")).toContain(
      'handleAuth({ returnPathname: "/dashboard" })'
    );
    expect(await read("app/sign-in/route.ts")).toContain("getSignInUrl");
  });
});
