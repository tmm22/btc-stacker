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
  // Tier multipliers are individually optional: clearing one field must not block the
  // whole sync, and an unset multiplier is executed as 1x rather than as a default.
  rsiThresholds: z
    .object({
      below30: z.number().positive().optional(),
      below40: z.number().positive().optional(),
      below50: z.number().positive().optional(),
    })
    .optional(),
  drawdownTiers: z
    .object({
      down15: z.number().positive().optional(),
      down30: z.number().positive().optional(),
      down50: z.number().positive().optional(),
      down70: z.number().positive().optional(),
    })
    .optional(),
  volTiers: z
    .object({
      above60: z.number().positive().optional(),
      above80: z.number().positive().optional(),
    })
    .optional(),
});

const strategyEntrySchema = z.object({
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
});

// Only the envelope is validated as a whole. Each strategy is validated on its own
// below so one out-of-range field cannot block saving the five that are fine.
const syncEnvelopeSchema = z.object({
  strategies: z.array(z.unknown()).min(1),
});

type StrategyEntry = z.infer<typeof strategyEntrySchema>;

interface RejectedStrategy {
  type: string;
  message: string;
}

function describeEntryType(entry: unknown): string {
  const type = (entry as { type?: unknown })?.type;
  return typeof type === "string" ? type : "unknown";
}

function describeIssues(issues: z.ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

function partitionStrategies(entries: unknown[]): {
  valid: StrategyEntry[];
  rejected: RejectedStrategy[];
} {
  const valid: StrategyEntry[] = [];
  const rejected: RejectedStrategy[] = [];

  for (const entry of entries) {
    const parsed = strategyEntrySchema.safeParse(entry);

    if (parsed.success) {
      valid.push(parsed.data);
      continue;
    }

    rejected.push({
      type: describeEntryType(entry),
      message: describeIssues(parsed.error.issues),
    });
  }

  return { valid, rejected };
}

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
    const envelope = syncEnvelopeSchema.parse(body);
    const { valid, rejected } = partitionStrategies(envelope.strategies);

    if (valid.length === 0) {
      return NextResponse.json(
        { error: "Invalid request", invalid: rejected },
        { status: 400 }
      );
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

    const strategies = valid.map((strategy) => {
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

    // The strategies that passed validation are saved; the rejected ones are named so
    // the dashboard can say which configuration is not on the server.
    const response = NextResponse.json({ success: true, invalid: rejected });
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
