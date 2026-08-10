import "server-only";

import { NextResponse } from "next/server";
import {
  isAuthErrorResponse,
  requireApiUser,
  type AuthenticatedUser,
} from "@/lib/auth";
import {
  isAllowedWorkosUser,
  parseAllowedWorkosUserIds,
} from "@/lib/auth-allowlist";

export const RECENT_AUTH_MAX_AGE_SECONDS = 300;

export type RecentAuthIntent = "credentials" | "schedule" | "manual-buy";

const RECENT_AUTH_RETURN_PATHS: Record<RecentAuthIntent, string> = {
  credentials: "/dashboard/settings",
  schedule: "/dashboard/strategies",
  "manual-buy": "/dashboard",
};

const ALLOWED_REAUTHENTICATION_PATHS = new Set(
  Object.values(RECENT_AUTH_RETURN_PATHS)
);

interface RecentAuthResult {
  authenticatedAt: Date | null;
  isStale: boolean;
}

export interface RecentAuthenticatedUser {
  user: AuthenticatedUser;
  authenticatedAt: number;
}

async function defaultCheckRecentAuth(options: { maxAge: number }) {
  const { checkRecentAuth } = await import("@workos-inc/authkit-nextjs");
  return await checkRecentAuth(options);
}

export function getRecentAuthReturnPath(intent: RecentAuthIntent): string {
  const returnTo = RECENT_AUTH_RETURN_PATHS[intent];
  if (!returnTo) {
    throw new Error("Recent-auth intent is not allowed");
  }
  return returnTo;
}

export function sanitizeReauthenticationReturnTo(
  returnTo: string | null
): string {
  if (returnTo === null) {
    return "/dashboard";
  }
  if (!ALLOWED_REAUTHENTICATION_PATHS.has(returnTo)) {
    throw new Error("Recent-auth return path is not allowed");
  }
  return returnTo;
}

function validRecentAuth(
  result: RecentAuthResult
): result is { authenticatedAt: Date; isStale: false } {
  return (
    result.isStale === false &&
    result.authenticatedAt instanceof Date &&
    Number.isFinite(result.authenticatedAt.getTime())
  );
}

/**
 * Require the current authorized API user and active authentication within five
 * minutes. Future tenant routes may use this for their own sensitive actions;
 * owner-only administration must use requireRecentOwnerApiUser instead. A stale
 * session receives a reauthentication URL only, and the original credential,
 * configuration, or money action is never encoded or replayed.
 */
export async function requireRecentApiUser(
  intent: RecentAuthIntent
): Promise<RecentAuthenticatedUser | NextResponse> {
  return await requireRecentUser(intent, false);
}

/**
 * Stable owner-only variant for invitation/access administration. It repeats
 * the exact single-owner check independently so future multi-tenant broadening
 * of requireApiUser cannot weaken this boundary.
 */
export async function requireRecentOwnerApiUser(
  intent: RecentAuthIntent
): Promise<RecentAuthenticatedUser | NextResponse> {
  return await requireRecentUser(intent, true);
}

async function requireRecentUser(
  intent: RecentAuthIntent,
  ownerOnly: boolean
): Promise<RecentAuthenticatedUser | NextResponse> {
  const returnTo = getRecentAuthReturnPath(intent);
  const auth = await requireApiUser();
  if (isAuthErrorResponse(auth)) {
    return auth;
  }

  if (ownerOnly) {
    if (parseAllowedWorkosUserIds(process.env.WORKOS_ALLOWED_USER_IDS).size !== 1) {
      return NextResponse.json(
        { error: "Authentication is not configured" },
        {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }
    if (!isAllowedWorkosUser(auth.workosUserId)) {
      return NextResponse.json(
        { error: "Forbidden" },
        {
          status: 403,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }
  }

  let recent: RecentAuthResult;
  try {
    recent = await defaultCheckRecentAuth({
      maxAge: RECENT_AUTH_MAX_AGE_SECONDS,
    });
  } catch {
    return NextResponse.json(
      {
        error: "Recent authentication is temporarily unavailable",
        code: "reauth_unavailable",
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  if (validRecentAuth(recent)) {
    return {
      user: auth,
      // This timestamp is derived only from WorkOS checkRecentAuth evidence.
      // Future action adapters must never replace it with request data or now.
      authenticatedAt: recent.authenticatedAt.getTime(),
    };
  }

  const reauthenticate = `/reauthenticate?returnTo=${encodeURIComponent(returnTo)}`;

  return NextResponse.json(
    {
      error: "Recent authentication required",
      code: "reauth_required",
      reauthenticate,
    },
    {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate":
          'Bearer error="insufficient_user_authentication", error_description="More recent authentication is required", max_age="300"',
      },
    }
  );
}
