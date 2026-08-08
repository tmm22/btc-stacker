import { NextRequest, NextResponse } from "next/server";
import { decryptApiKeyHeader } from "@/lib/crypto";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { isAuthErrorResponse, requireApiUser } from "@/lib/auth";

interface ConvexStrategyConfig {
  type: string;
  enabled: boolean;
  config: Record<string, unknown>;
  cronExpression: string | null;
  nextRun: number | null;
  lastRun: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
}

function logApiError(context: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(context, error.name, error.message);
    return;
  }
  console.error(context, "Unknown error");
}

export async function GET(request: NextRequest) {
  try {
    const encryptedApiKey = request.headers.get("X-Encrypted-Api-Key");

    if (!encryptedApiKey) {
      return NextResponse.json({ error: "API key required" }, { status: 401 });
    }

    const auth = await requireApiUser();
    if (isAuthErrorResponse(auth)) {
      return auth;
    }

    let rotatedCiphertext: string | undefined;
    try {
      rotatedCiphertext = decryptApiKeyHeader(encryptedApiKey).rotatedCiphertext;
    } catch {
      return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
    }

    const convexUrl = getConvexHttpActionsUrl();
    const cronSecret = process.env.CRON_SECRET;

    if (!convexUrl || !cronSecret) {
      console.error("CONVEX_URL or CRON_SECRET environment variable is not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    const convexResponse = await fetch(`${convexUrl}/strategies/config`, {
      headers: {
        Authorization: `Bearer ${cronSecret}`,
      },
    });

    if (convexResponse.status === 404) {
      const upstream = (await convexResponse.json().catch(() => null)) as
        | { error?: string }
        | null;
      return NextResponse.json(
        { error: upstream?.error || "No user configured" },
        { status: 404 }
      );
    }

    if (!convexResponse.ok) {
      console.error("Failed to fetch strategy config from Convex:", convexResponse.status);
      return NextResponse.json(
        { error: "Failed to fetch strategy config" },
        { status: 502 }
      );
    }

    const data = await convexResponse.json();
    const strategies: ConvexStrategyConfig[] = data.strategies || [];

    const response = NextResponse.json({
      strategies: strategies.map((strategy) => ({
        type: strategy.type,
        enabled: strategy.enabled,
        config: strategy.config,
        cronExpression: strategy.cronExpression ?? null,
        nextRun: strategy.nextRun ?? null,
        lastRun: strategy.lastRun ?? null,
        lastError: strategy.lastError ?? null,
        lastErrorAt: strategy.lastErrorAt ?? null,
      })),
    });
    if (rotatedCiphertext) {
      response.headers.set("X-Encrypted-Api-Key-Rotated", rotatedCiphertext);
    }
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    logApiError("Strategy config fetch error:", error);
    return NextResponse.json(
      { error: "Failed to fetch strategy config" },
      { status: 500 }
    );
  }
}
