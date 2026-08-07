import { NextRequest, NextResponse } from "next/server";
import { decryptApiKeyHeader } from "@/lib/crypto";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { frequencyToCronExpression, getNextRunTime } from "@/lib/scheduler";
import { z } from "zod";

const strategyConfigSchema = z.object({
  amountAUD: z.number().nonnegative().optional(),
  frequency: z.enum(["daily", "weekly", "monthly"]).optional(),
  targetGrowthAUD: z.number().nonnegative().optional(),
  baseAmountAUD: z.number().nonnegative().optional(),
  multiplierBelow200MA: z.number().positive().optional(),
  rsiThresholds: z
    .object({
      below30: z.number().positive(),
      below40: z.number().positive(),
      below50: z.number().positive(),
    })
    .optional(),
  drawdownTiers: z
    .object({
      down15: z.number().positive(),
      down30: z.number().positive(),
      down50: z.number().positive(),
      down70: z.number().positive(),
    })
    .optional(),
  volTiers: z
    .object({
      above60: z.number().positive(),
      above80: z.number().positive(),
    })
    .optional(),
});

const syncStrategiesSchema = z.object({
  strategies: z
    .array(
      z.object({
        type: z.enum([
          "dca",
          "value_averaging",
          "moving_average",
          "rsi",
          "drawdown",
          "volatility",
        ]),
        enabled: z.boolean(),
        config: strategyConfigSchema,
      })
    )
    .min(1),
});

function logApiError(context: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(context, error.name, error.message);
    return;
  }
  console.error(context, "Unknown error");
}

export async function POST(request: NextRequest) {
  try {
    const encryptedApiKey = request.headers.get("X-Encrypted-Api-Key");

    if (!encryptedApiKey) {
      return NextResponse.json({ error: "API key required" }, { status: 401 });
    }

    let rotatedCiphertext: string | undefined;
    try {
      rotatedCiphertext = decryptApiKeyHeader(encryptedApiKey).rotatedCiphertext;
    } catch {
      return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
    }

    const body = await request.json();
    const validatedData = syncStrategiesSchema.parse(body);

    const convexUrl = getConvexHttpActionsUrl();
    const cronSecret = process.env.CRON_SECRET;

    if (!convexUrl || !cronSecret) {
      console.error("CONVEX_URL or CRON_SECRET environment variable is not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    const strategies = validatedData.strategies.map((strategy) => {
      const cronExpression = frequencyToCronExpression(
        strategy.config.frequency ?? "daily"
      );

      return {
        type: strategy.type,
        enabled: strategy.enabled,
        config: strategy.config,
        cronExpression,
        nextRun: getNextRunTime(cronExpression),
      };
    });

    const convexResponse = await fetch(`${convexUrl}/strategies/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ strategies }),
    });

    if (convexResponse.status === 404) {
      return NextResponse.json(
        { error: "No user configured. Save your API key in Settings first." },
        { status: 404 }
      );
    }

    if (!convexResponse.ok) {
      console.error("Failed to sync strategies to Convex:", convexResponse.status);
      return NextResponse.json(
        { error: "Failed to sync strategies" },
        { status: 502 }
      );
    }

    const convexResult = await convexResponse.json().catch(() => null);
    const failed = Array.isArray(convexResult?.failed) ? convexResult.failed : [];

    if (failed.length > 0) {
      console.error("Convex rejected strategies during sync:", failed.join(", "));
      return NextResponse.json(
        {
          error: `Failed to sync ${failed.join(", ")}. Push the Convex schema with \`bunx convex deploy\` and try again.`,
          failed,
        },
        { status: 502 }
      );
    }

    const response = NextResponse.json({ success: true });
    if (rotatedCiphertext) {
      response.headers.set("X-Encrypted-Api-Key-Rotated", rotatedCiphertext);
    }
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid request", details: error.issues },
        { status: 400 }
      );
    }

    logApiError("Strategy sync error:", error);
    return NextResponse.json({ error: "Strategy sync failed" }, { status: 500 });
  }
}
