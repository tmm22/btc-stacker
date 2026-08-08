import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { api } from "@/convex/_generated/api";
import type { createTenantConvexClient as CreateTenantConvexClient } from "@/lib/tenant-convex";

mock.module("server-only", () => ({}));

let createTenantConvexClient: typeof CreateTenantConvexClient;

describe("per-request authenticated Convex client", () => {
  const originalConvexUrl = process.env.CONVEX_URL;
  const originalPublicConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

  beforeAll(async () => {
    ({ createTenantConvexClient } = await import("@/lib/tenant-convex"));
  });

  beforeEach(() => {
    delete process.env.CONVEX_URL;
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://tenant-test.convex.cloud";
  });

  afterAll(() => {
    if (originalConvexUrl) {
      process.env.CONVEX_URL = originalConvexUrl;
    } else {
      delete process.env.CONVEX_URL;
    }
    if (originalPublicConvexUrl) {
      process.env.NEXT_PUBLIC_CONVEX_URL = originalPublicConvexUrl;
    } else {
      delete process.env.NEXT_PUBLIC_CONVEX_URL;
    }
  });

  test("creates distinct clients so auth state cannot cross requests", () => {
    const first = createTenantConvexClient("token-one");
    const second = createTenantConvexClient("token-two");
    expect(first).not.toBe(second);
  });

  test("sends only the current request token with no-store fetch semantics", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const requestFetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          status: "success",
          value: {
            tradingEnabled: false,
            credentialPresent: false,
            credentialVerified: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const client = createTenantConvexClient("request-token", requestFetch);
    await client.query(api.tenantQueries.getAccountState, {});

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://tenant-test.convex.cloud/api/query");
    expect(calls[0].init?.cache).toBe("no-store");
    expect(calls[0].init?.headers).toMatchObject({
      Authorization: "Bearer request-token",
    });
    expect(JSON.stringify(calls[0])).not.toContain("CRON_SECRET");
  });

  test("rejects empty auth and missing deployment configuration", () => {
    expect(() => createTenantConvexClient(" ")).toThrow(
      "A WorkOS access token is required"
    );

    delete process.env.NEXT_PUBLIC_CONVEX_URL;
    delete process.env.CONVEX_URL;
    expect(() => createTenantConvexClient("request-token")).toThrow(
      "NEXT_PUBLIC_CONVEX_URL is not configured"
    );
  });
});
