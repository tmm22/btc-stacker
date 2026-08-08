import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { encryptCredential } from "@/lib/crypto";
import type { resolveTenantBitarooApiKey as ResolveTenantBitarooApiKey } from "@/lib/server-credentials";

mock.module("server-only", () => ({}));

let resolveTenantBitarooApiKey: typeof ResolveTenantBitarooApiKey;

describe("authenticated server credential resolution", () => {
  const originalEnv = {
    convexUrl: process.env.CONVEX_URL,
    publicConvexUrl: process.env.NEXT_PUBLIC_CONVEX_URL,
    cronSecret: process.env.CRON_SECRET,
    encryptionKey: process.env.ENCRYPTION_KEY,
    encryptionKeys: process.env.ENCRYPTION_KEYS,
    primaryKeyId: process.env.ENCRYPTION_PRIMARY_KEY_ID,
  };

  beforeAll(async () => {
    ({ resolveTenantBitarooApiKey } = await import("@/lib/server-credentials"));
  });

  beforeEach(() => {
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://tenant-test.convex.cloud";
    process.env.CONVEX_URL = "https://tenant-test.convex.site";
    process.env.CRON_SECRET = "server-channel-secret";
    process.env.ENCRYPTION_KEY = "ab".repeat(32);
    delete process.env.ENCRYPTION_KEYS;
    delete process.env.ENCRYPTION_PRIMARY_KEY_ID;
  });

  afterAll(() => {
    for (const [name, value] of [
      ["CONVEX_URL", originalEnv.convexUrl],
      ["NEXT_PUBLIC_CONVEX_URL", originalEnv.publicConvexUrl],
      ["CRON_SECRET", originalEnv.cronSecret],
      ["ENCRYPTION_KEY", originalEnv.encryptionKey],
      ["ENCRYPTION_KEYS", originalEnv.encryptionKeys],
      ["ENCRYPTION_PRIMARY_KEY_ID", originalEnv.primaryKeyId],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  function encryptedRow(userId = "tenant-user", credentialId = "credential-one") {
    return {
      _id: credentialId,
      userId,
      encryptedApiKey: encryptCredential("key-id", {
        userId,
        credentialId,
        purpose: "bitaroo_api_key",
      }),
      encryptedApiSecret: encryptCredential("key-secret", {
        userId,
        credentialId,
        purpose: "bitaroo_api_secret",
      }),
      verifiedAt: 123,
    };
  }

  function requestFetch(
    row: ReturnType<typeof encryptedRow> | Record<string, unknown> = encryptedRow(),
    locator: {
      userId: string;
      credentialId: string | null;
      credentialVerified: boolean;
    } = {
      userId: "tenant-user",
      credentialId: "credential-one",
      credentialVerified: true,
    }
  ) {
    return mock(async (url: string | URL | Request, init?: RequestInit) => {
      void init;
      if (String(url).endsWith("/api/query")) {
        return new Response(
          JSON.stringify({
            status: "success",
            value: locator,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (String(url).endsWith("/credentials/get")) {
        return new Response(JSON.stringify({ credential: row }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    });
  }

  test("keeps WorkOS and server-secret credentials on their separate channels", async () => {
    const fetchMock = requestFetch();
    await expect(
      resolveTenantBitarooApiKey("workos-access-token", fetchMock)
    ).resolves.toBe("key-id.key-secret");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [queryUrl, queryInit] = fetchMock.mock.calls[0];
    const [credentialUrl, credentialInit] = fetchMock.mock.calls[1];
    expect(String(queryUrl)).toBe("https://tenant-test.convex.cloud/api/query");
    expect(queryInit?.headers).toMatchObject({
      Authorization: "Bearer workos-access-token",
    });
    expect(String(credentialUrl)).toBe(
      "https://tenant-test.convex.site/credentials/get"
    );
    expect(credentialInit?.headers).toMatchObject({
      Authorization: "Bearer server-channel-secret",
    });
    expect(JSON.parse(String(credentialInit?.body))).toEqual({
      userId: "tenant-user",
    });
    expect(JSON.stringify(queryInit)).not.toContain("server-channel-secret");
    expect(JSON.stringify(credentialInit)).not.toContain("workos-access-token");
  });

  test("fails closed when the server response does not match the auth locator", async () => {
    for (const mismatched of [
      encryptedRow("other-user", "credential-one"),
      encryptedRow("tenant-user", "other-credential"),
    ]) {
      await expect(
        resolveTenantBitarooApiKey("workos-access-token", requestFetch(mismatched))
      ).rejects.toThrow("Tenant credential ownership mismatch");
    }
  });

  test("does not open the server-secret channel for missing or unverified credentials", async () => {
    for (const locator of [
      {
        userId: "tenant-user",
        credentialId: null,
        credentialVerified: false,
      },
      {
        userId: "tenant-user",
        credentialId: "credential-one",
        credentialVerified: false,
      },
    ]) {
      const fetchMock = requestFetch(encryptedRow(), locator);
      await expect(
        resolveTenantBitarooApiKey("workos-access-token", fetchMock)
      ).rejects.toThrow("Verified tenant credentials are unavailable");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  test("rejects pending, legacy, tampered, and field-swapped ciphertext", async () => {
    const valid = encryptedRow();
    const invalidRows = [
      { ...valid, encryptedApiKey: "pending" },
      { ...valid, encryptedApiKey: "legacy-ciphertext" },
      {
        ...valid,
        encryptedApiKey: `${valid.encryptedApiKey.slice(0, -1)}${
          valid.encryptedApiKey.endsWith("0") ? "1" : "0"
        }`,
      },
      {
        ...valid,
        encryptedApiKey: valid.encryptedApiSecret,
        encryptedApiSecret: valid.encryptedApiKey,
      },
    ];

    for (const row of invalidRows) {
      await expect(
        resolveTenantBitarooApiKey("workos-access-token", requestFetch(row))
      ).rejects.toThrow();
    }
  });

  test("fails before reading credentials from a different Convex deployment", async () => {
    process.env.CONVEX_URL = "https://other-deployment.convex.site";
    const fetchMock = requestFetch();
    await expect(
      resolveTenantBitarooApiKey("workos-access-token", fetchMock)
    ).rejects.toThrow("different deployments");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("fails closed on a non-JSON credential response", async () => {
    const fetchMock = mock(
      async (url: string | URL | Request, init?: RequestInit) => {
        void init;
        if (String(url).endsWith("/api/query")) {
          return new Response(
            JSON.stringify({
              status: "success",
              value: {
                userId: "tenant-user",
                credentialId: "credential-one",
                credentialVerified: true,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("not-json", { status: 200 });
      }
    );

    await expect(
      resolveTenantBitarooApiKey("workos-access-token", fetchMock)
    ).rejects.toThrow();
  });
});
