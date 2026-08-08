import { NextResponse } from "next/server";

// Phase 0 lockdown: credential validation and storage must remain unavailable until
// authenticated, user-bound server-side credential storage ships.
export async function POST() {
  return NextResponse.json(
    { error: "Settings changes are temporarily unavailable" },
    { status: 405, headers: { Allow: "" } }
  );
}
