import { getSignInUrl } from "@workos-inc/authkit-nextjs";
import { NextRequest, NextResponse } from "next/server";
import { isAuthErrorResponse, requireApiUser } from "@/lib/auth";
import { sanitizeReauthenticationReturnTo } from "@/lib/recent-auth";

export async function GET(request: NextRequest) {
  const auth = await requireApiUser();
  if (isAuthErrorResponse(auth)) {
    return auth;
  }

  let returnTo: string;
  try {
    returnTo = sanitizeReauthenticationReturnTo(
      request.nextUrl.searchParams.get("returnTo")
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid reauthentication return path" },
      {
        status: 400,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }

  // This GET creates only a fresh AuthKit/PKCE flow. It never receives or
  // replays the credential, strategy, or order action that led the user here.
  let signInUrl: string;
  try {
    signInUrl = await getSignInUrl({ maxAge: 0, returnTo });
  } catch {
    return NextResponse.json(
      { error: "Reauthentication is temporarily unavailable" },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
  const response = NextResponse.redirect(signInUrl);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
