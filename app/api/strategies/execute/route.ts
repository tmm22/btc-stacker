import { NextResponse } from "next/server";

// Phase 0 lockdown: manual execution can place a real order and must remain
// unavailable until credentials are resolved from an authenticated user.
export async function POST() {
  return NextResponse.json(
    { error: "Manual strategy execution is temporarily unavailable" },
    { status: 405, headers: { Allow: "" } }
  );
}
