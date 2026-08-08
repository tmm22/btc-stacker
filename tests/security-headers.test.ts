import { describe, expect, test } from "bun:test";
import {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from "../next.config";

function asHeaderMap(isProduction: boolean): Map<string, string> {
  return new Map(
    buildSecurityHeaders(isProduction).map(({ key, value }) => [key, value]),
  );
}

describe("security headers", () => {
  test("production CSP permits the app runtime and Convex without development eval", () => {
    const policy = buildContentSecurityPolicy(true);

    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain(
      "connect-src 'self' https://*.convex.cloud wss://*.convex.cloud https://*.convex.site",
    );
    expect(policy).not.toMatch(/connect-src[^;]*\sws:/);
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("upgrade-insecure-requests");
    expect(policy).not.toMatch(/[\r\n]/);
  });

  test("development CSP supports React debugging without upgrading localhost", () => {
    const policy = buildContentSecurityPolicy(false);

    expect(policy).toContain("'unsafe-eval'");
    expect(policy).toMatch(/connect-src[^;]*\sws:/);
    expect(policy).not.toContain("upgrade-insecure-requests");
  });

  test("production-only transport security does not leak into development", () => {
    const productionHeaders = asHeaderMap(true);
    const developmentHeaders = asHeaderMap(false);

    expect(productionHeaders.get("Strict-Transport-Security")).toBe(
      "max-age=31536000",
    );
    expect(developmentHeaders.has("Strict-Transport-Security")).toBe(false);

    for (const headers of [productionHeaders, developmentHeaders]) {
      expect(headers.get("Content-Security-Policy")).toBeTruthy();
      expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(headers.get("X-Frame-Options")).toBe("DENY");
      expect(headers.get("Referrer-Policy")).toBe(
        "strict-origin-when-cross-origin",
      );
      expect(headers.get("Permissions-Policy")).toBeTruthy();
      expect(headers.has("X-XSS-Protection")).toBe(false);
    }
  });
});
