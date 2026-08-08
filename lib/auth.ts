import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { cache } from "react";
import { isAllowedWorkosUser, parseAllowedWorkosUserIds } from "@/lib/auth-allowlist";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";

export interface AuthenticatedUser {
  workosUserId: string;
  email: string;
  accessToken: string;
}

function noStoreJson(body: { error: string }, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

const ensureConvexIdentity = cache(
  async (workosUserId: string, email: string): Promise<void> => {
    const convexUrl = getConvexHttpActionsUrl();
    const cronSecret = process.env.CRON_SECRET;
    if (!convexUrl || !cronSecret) {
      throw new Error("Identity storage is not configured");
    }

    const response = await fetch(`${convexUrl}/users/ensure-identity`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ workosUserId, email }),
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`Identity storage failed with status ${response.status}`);
    }
  }
);

export async function requireApiUser(): Promise<AuthenticatedUser | NextResponse> {
  const { withAuth } = await import("@workos-inc/authkit-nextjs");
  const { user, accessToken } = await withAuth();

  if (!user || !accessToken) {
    return noStoreJson({ error: "Unauthorized" }, 401);
  }

  if (parseAllowedWorkosUserIds(process.env.WORKOS_ALLOWED_USER_IDS).size !== 1) {
    console.error("WORKOS_ALLOWED_USER_IDS must contain exactly one owner ID");
    return noStoreJson({ error: "Authentication is not configured" }, 503);
  }

  if (!isAllowedWorkosUser(user.id)) {
    return noStoreJson({ error: "Forbidden" }, 403);
  }

  return {
    workosUserId: user.id,
    email: user.email,
    accessToken,
  };
}

export async function requirePageUser(): Promise<AuthenticatedUser> {
  // Do not wrap this call in try/catch: Next.js implements the unauthenticated
  // redirect by throwing a NEXT_REDIRECT control-flow exception.
  const { withAuth } = await import("@workos-inc/authkit-nextjs");
  const { user, accessToken } = await withAuth({ ensureSignedIn: true });

  if (
    parseAllowedWorkosUserIds(process.env.WORKOS_ALLOWED_USER_IDS).size !== 1 ||
    !isAllowedWorkosUser(user.id)
  ) {
    redirect("/access-denied");
  }

  // The exact WorkOS subject is the only stable tenant key. This additive write
  // creates a separate, trading-disabled user; it never claims or mutates the
  // legacy owner row or its September job.
  await ensureConvexIdentity(user.id, user.email);

  return {
    workosUserId: user.id,
    email: user.email,
    accessToken,
  };
}

export function isAuthErrorResponse(
  value: AuthenticatedUser | NextResponse
): value is NextResponse {
  return value instanceof NextResponse;
}
