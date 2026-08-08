import { NextResponse } from "next/server";

// Phase 0 lockdown: strategy writes must remain unavailable until they are bound to
// an authenticated user instead of the first Convex user row.
export async function POST() {
  return NextResponse.json(
    { error: "Strategy changes are temporarily unavailable" },
    { status: 405, headers: { Allow: "" } }
  );
}
