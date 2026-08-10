import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import { NextRequest, NextResponse } from "next/server";
import type { AuthenticatedUser } from "@/lib/auth";
import type {
  getRecentAuthReturnPath as GetRecentAuthReturnPath,
  requireRecentApiUser as RequireRecentApiUser,
  requireRecentOwnerApiUser as RequireRecentOwnerApiUser,
  sanitizeReauthenticationReturnTo as SanitizeReauthenticationReturnTo,
} from "@/lib/recent-auth";

mock.module("server-only", () => ({}));

const user: AuthenticatedUser = {
  workosUserId: "user_owner",
  email: "owner@example.com",
  accessToken: "access-token",
};
const originalAllowedUserIds = process.env.WORKOS_ALLOWED_USER_IDS;

let authResult: AuthenticatedUser | NextResponse = user;
const requireApiUserMock = mock(async () => authResult);
const checkRecentAuthMock = mock<
  (options: { maxAge: number }) => Promise<{
    authenticatedAt: Date | null;
    isStale: boolean;
  }>
>(async () => ({ authenticatedAt: new Date(), isStale: false }));
const getSignInUrlMock = mock(async () => "https://auth.example/authorize");

mock.module("@/lib/auth", () => ({
  requireApiUser: requireApiUserMock,
  isAuthErrorResponse: (value: AuthenticatedUser | NextResponse) =>
    value instanceof NextResponse,
}));
mock.module("@workos-inc/authkit-nextjs", () => ({
  checkRecentAuth: checkRecentAuthMock,
  getSignInUrl: getSignInUrlMock,
}));

let getRecentAuthReturnPath: typeof GetRecentAuthReturnPath;
let requireRecentApiUser: typeof RequireRecentApiUser;
let requireRecentOwnerApiUser: typeof RequireRecentOwnerApiUser;
let sanitizeReauthenticationReturnTo: typeof SanitizeReauthenticationReturnTo;
let reauthenticateGet: (request: NextRequest) => Promise<NextResponse>;

describe("recent authentication gate", () => {
  beforeAll(async () => {
    ({
      getRecentAuthReturnPath,
      requireRecentApiUser,
      requireRecentOwnerApiUser,
      sanitizeReauthenticationReturnTo,
    } = await import("@/lib/recent-auth"));
    ({ GET: reauthenticateGet } = await import("@/app/reauthenticate/route"));
  });

  beforeEach(() => {
    process.env.WORKOS_ALLOWED_USER_IDS = "user_owner";
    authResult = user;
    requireApiUserMock.mockClear();
    checkRecentAuthMock.mockClear();
    getSignInUrlMock.mockClear();
    checkRecentAuthMock.mockImplementation(async () => ({
      authenticatedAt: new Date(),
      isStale: false,
    }));
  });

  afterAll(() => {
    if (originalAllowedUserIds === undefined) {
      delete process.env.WORKOS_ALLOWED_USER_IDS;
    } else {
      process.env.WORKOS_ALLOWED_USER_IDS = originalAllowedUserIds;
    }
  });

  test("authenticates and authorizes the owner before checking recency", async () => {
    const authError = NextResponse.json({ error: "Forbidden" }, { status: 403 });
    authResult = authError;

    expect(await requireRecentApiUser("credentials")).toBe(authError);
    expect(checkRecentAuthMock).not.toHaveBeenCalled();
  });

  test("owner administration stays exact when ordinary tenant access broadens", async () => {
    authResult = {
      workosUserId: "user_other",
      email: "other@example.com",
      accessToken: "other-token",
    };
    const forbidden = (await requireRecentOwnerApiUser(
      "schedule"
    )) as NextResponse;
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("Cache-Control")).toBe("no-store");
    expect(checkRecentAuthMock).not.toHaveBeenCalled();

    for (const configuredOwners of [undefined, "", "user_owner,user_second"]) {
      if (configuredOwners === undefined) {
        delete process.env.WORKOS_ALLOWED_USER_IDS;
      } else {
        process.env.WORKOS_ALLOWED_USER_IDS = configuredOwners;
      }
      authResult = user;
      const unconfigured = (await requireRecentOwnerApiUser(
        "schedule"
      )) as NextResponse;
      expect(unconfigured.status).toBe(503);
      expect(unconfigured.headers.get("Cache-Control")).toBe("no-store");
      expect(checkRecentAuthMock).not.toHaveBeenCalled();
    }
  });

  test("accepts fresh and inclusive-boundary SDK results", async () => {
    for (const authenticatedAt of [new Date(), new Date(1_000_000)]) {
      checkRecentAuthMock.mockImplementationOnce(async () => ({
        authenticatedAt,
        isStale: false,
      }));
      await expect(requireRecentApiUser("schedule")).resolves.toEqual({
        user,
        authenticatedAt: authenticatedAt.getTime(),
      });
    }
    expect(checkRecentAuthMock).toHaveBeenCalledWith({ maxAge: 300 });
  });

  test("returns WorkOS authentication evidence through the exact-owner gate", async () => {
    const authenticatedAt = new Date(1_234_567);
    checkRecentAuthMock.mockImplementationOnce(async () => ({
      authenticatedAt,
      isStale: false,
    }));
    await expect(requireRecentOwnerApiUser("schedule")).resolves.toEqual({
      user,
      authenticatedAt: authenticatedAt.getTime(),
    });
  });

  test("missing, malformed, inconsistent, and stale results fail closed", async () => {
    const cases = [
      { authenticatedAt: null, isStale: true },
      { authenticatedAt: null, isStale: false },
      { authenticatedAt: new Date(Number.NaN), isStale: false },
      { authenticatedAt: new Date(0), isStale: true },
    ];

    for (const recent of cases) {
      checkRecentAuthMock.mockImplementationOnce(async () => recent);
      const response = (await requireRecentApiUser("manual-buy")) as NextResponse;
      expect(response.status).toBe(401);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("WWW-Authenticate")).toContain(
        'error="insufficient_user_authentication"'
      );
      expect(await response.json()).toEqual({
        error: "Recent authentication required",
        code: "reauth_required",
        reauthenticate: "/reauthenticate?returnTo=%2Fdashboard",
      });
    }
  });

  test("checker failures return 503 without creating a reauthentication loop", async () => {
    checkRecentAuthMock.mockImplementationOnce(async () => {
      throw new Error("Auth service unavailable");
    });
    const response = (await requireRecentApiUser("credentials")) as NextResponse;
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Recent authentication is temporarily unavailable",
      code: "reauth_unavailable",
    });
    expect(getSignInUrlMock).not.toHaveBeenCalled();
  });

  test("intents map to exact pages and hostile return paths are rejected", () => {
    expect(getRecentAuthReturnPath("credentials")).toBe("/dashboard/settings");
    expect(getRecentAuthReturnPath("schedule")).toBe("/dashboard/strategies");
    expect(getRecentAuthReturnPath("manual-buy")).toBe("/dashboard");
    expect(() => getRecentAuthReturnPath("unknown" as never)).toThrow(
      "Recent-auth intent is not allowed"
    );
    expect(sanitizeReauthenticationReturnTo(null)).toBe("/dashboard");

    for (const path of [
      "/dashboard",
      "/dashboard/settings",
      "/dashboard/strategies",
    ]) {
      expect(sanitizeReauthenticationReturnTo(path)).toBe(path);
    }
    for (const path of [
      "https://evil.example/dashboard",
      "//evil.example/dashboard",
      "\\evil.example\\dashboard",
      "/dashboard/settings?apiKey=secret",
      "/dashboard/strategies#save",
      "/dashboard/%2e%2e/api/settings",
      "/dashboard/",
      "/api/settings",
      "/callback",
    ]) {
      expect(() => sanitizeReauthenticationReturnTo(path)).toThrow(
        "Recent-auth return path is not allowed"
      );
    }
  });

  test("the authenticated GET forces active auth and only returns to an allowed page", async () => {
    const response = await reauthenticateGet(
      new NextRequest(
        "https://btc-stacker.example/reauthenticate?returnTo=%2Fdashboard%2Fsettings"
      )
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://auth.example/authorize"
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(getSignInUrlMock).toHaveBeenCalledWith({
      maxAge: 0,
      returnTo: "/dashboard/settings",
    });
  });

  test("the reauthentication GET preserves auth errors and rejects hostile paths", async () => {
    const authError = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    authResult = authError;
    expect(
      await reauthenticateGet(
        new NextRequest("https://btc-stacker.example/reauthenticate")
      )
    ).toBe(authError);
    expect(getSignInUrlMock).not.toHaveBeenCalled();

    authResult = user;
    const invalid = await reauthenticateGet(
      new NextRequest(
        "https://btc-stacker.example/reauthenticate?returnTo=https://evil.example"
      )
    );
    expect(invalid.status).toBe(400);
    expect(getSignInUrlMock).not.toHaveBeenCalled();
  });

  test("reauthentication setup failures return no-store 503 without redirecting", async () => {
    getSignInUrlMock.mockImplementationOnce(async () => {
      throw new Error("WorkOS unavailable");
    });
    const response = await reauthenticateGet(
      new NextRequest("https://btc-stacker.example/reauthenticate")
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("location")).toBeNull();
    expect(await response.json()).toEqual({
      error: "Reauthentication is temporarily unavailable",
    });
  });
});
