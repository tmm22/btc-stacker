import { describe, expect, test } from "bun:test";
import {
  isAllowedWorkosUser,
  parseAllowedWorkosUserIds,
} from "@/lib/auth-allowlist";

describe("WorkOS owner allowlist", () => {
  test("fails closed when the allowlist is missing or empty", () => {
    expect(isAllowedWorkosUser("user_owner", undefined)).toBe(false);
    expect(isAllowedWorkosUser("user_owner", "  , ")).toBe(false);
  });

  test("matches exactly one stable owner ID", () => {
    expect(isAllowedWorkosUser("user_owner", " user_owner ")).toBe(true);
    expect(isAllowedWorkosUser("USER_OWNER", "user_owner")).toBe(false);
    expect(isAllowedWorkosUser("user_owner_extra", "user_owner")).toBe(false);
  });

  test("fails closed when multiple IDs are configured", () => {
    const configured = "user_owner, user_friend";

    expect(isAllowedWorkosUser("user_owner", configured)).toBe(false);
    expect(isAllowedWorkosUser("user_friend", configured)).toBe(false);
  });

  test("trims whitespace and ignores empty entries", () => {
    expect([...parseAllowedWorkosUserIds(" user_a, ,user_b ")]).toEqual([
      "user_a",
      "user_b",
    ]);
  });
});
