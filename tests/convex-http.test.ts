import { describe, test, expect, beforeEach, afterAll } from "bun:test";
import { getConvexHttpActionsUrl } from "../lib/convex-http";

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
