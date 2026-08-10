import { describe, test, expect, beforeEach, afterAll } from "bun:test";
import {
  convexUrlsReferToSameDeployment,
  getConvexClientUrl,
  getConvexHttpActionsUrl,
} from "../lib/convex-http";

describe("getConvexHttpActionsUrl", () => {
  const originalConvexUrl = process.env.CONVEX_URL;
  const originalPublicConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

  beforeEach(() => {
    delete process.env.CONVEX_URL;
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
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

  test("rewrites .convex.cloud to .convex.site", () => {
    process.env.CONVEX_URL = "https://happy-otter-123.convex.cloud";
    expect(getConvexHttpActionsUrl()).toBe("https://happy-otter-123.convex.site");
  });

  test("passes through a .convex.site url unchanged", () => {
    process.env.CONVEX_URL = "https://happy-otter-123.convex.site";
    expect(getConvexHttpActionsUrl()).toBe("https://happy-otter-123.convex.site");
  });

  test("strips a trailing slash", () => {
    process.env.CONVEX_URL = "https://happy-otter-123.convex.cloud/";
    expect(getConvexHttpActionsUrl()).toBe("https://happy-otter-123.convex.site");
  });

  test("returns null when neither variable is set", () => {
    expect(getConvexHttpActionsUrl()).toBeNull();
  });

  test("falls back to NEXT_PUBLIC_CONVEX_URL", () => {
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://public-otter-456.convex.cloud";
    expect(getConvexHttpActionsUrl()).toBe("https://public-otter-456.convex.site");
  });

  test("prefers CONVEX_URL over NEXT_PUBLIC_CONVEX_URL", () => {
    process.env.CONVEX_URL = "https://server-otter-789.convex.cloud";
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://public-otter-456.convex.cloud";
    expect(getConvexHttpActionsUrl()).toBe("https://server-otter-789.convex.site");
  });
});

describe("convexUrlsReferToSameDeployment", () => {
  test("matches only the paired cloud and actions hosts", () => {
    expect(
      convexUrlsReferToSameDeployment(
        "https://happy-otter-123.convex.cloud",
        "https://happy-otter-123.convex.site"
      )
    ).toBe(true);
    expect(
      convexUrlsReferToSameDeployment(
        "https://happy-otter-123.convex.cloud",
        "https://other-otter-999.convex.site"
      )
    ).toBe(false);
  });

  test("rejects insecure or confused hosted deployment URLs", () => {
    for (const actionsUrl of [
      "http://happy-otter-123.convex.site",
      "https://happy-otter-123.convex.site/credentials/get",
      "https://happy-otter-123.convex.site?target=other",
      "https://user:password@happy-otter-123.convex.site",
      "https://happy-otter-123.convex.site:444",
    ]) {
      expect(
        convexUrlsReferToSameDeployment(
          "https://happy-otter-123.convex.cloud",
          actionsUrl
        )
      ).toBe(false);
    }

    expect(
      convexUrlsReferToSameDeployment(
        "http://happy-otter-123.convex.cloud",
        "https://happy-otter-123.convex.site"
      )
    ).toBe(false);
  });

  test("accepts the same origin for local development", () => {
    expect(
      convexUrlsReferToSameDeployment(
        "http://127.0.0.1:3210",
        "http://127.0.0.1:3210/"
      )
    ).toBe(true);
    expect(convexUrlsReferToSameDeployment("not a URL", "still not a URL")).toBe(
      false
    );
    expect(
      convexUrlsReferToSameDeployment("http://example.com", "http://example.com")
    ).toBe(false);
  });
});

describe("getConvexClientUrl", () => {
  const originalConvexUrl = process.env.CONVEX_URL;
  const originalPublicConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

  beforeEach(() => {
    delete process.env.CONVEX_URL;
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
  });

  afterAll(() => {
    if (originalConvexUrl) process.env.CONVEX_URL = originalConvexUrl;
    else delete process.env.CONVEX_URL;
    if (originalPublicConvexUrl) {
      process.env.NEXT_PUBLIC_CONVEX_URL = originalPublicConvexUrl;
    } else {
      delete process.env.NEXT_PUBLIC_CONVEX_URL;
    }
  });

  test("prefers the public client URL and rewrites an actions URL", () => {
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://public-otter-456.convex.cloud/";
    process.env.CONVEX_URL = "https://server-otter-789.convex.site";
    expect(getConvexClientUrl()).toBe("https://public-otter-456.convex.cloud");

    delete process.env.NEXT_PUBLIC_CONVEX_URL;
    expect(getConvexClientUrl()).toBe("https://server-otter-789.convex.cloud");
  });

  test("returns null when no deployment URL is configured", () => {
    expect(getConvexClientUrl()).toBeNull();
  });
});
