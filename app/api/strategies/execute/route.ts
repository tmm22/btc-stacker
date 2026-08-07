import { NextRequest, NextResponse } from "next/server";
import {
  createBitarooClient,
  BitarooApiError,
  TAKER_FEE_RATE,
  BALANCE_SAFETY_MARGIN,
} from "@/lib/bitaroo";
import { decryptApiKeyHeader } from "@/lib/crypto";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { reconcileOrder } from "@/lib/order-reconciliation";
import { MarketDataError } from "@/lib/market-data";
import { fetchMarketDataWithAth } from "@/lib/ath";
import {
  executeStrategy,
  StrategyType,
  StrategyConfig,
} from "@/lib/strategies";
import { z } from "zod";

const DEFAULT_SLIPPAGE_PERCENT = 1;

type PurchaseStatus = "pending" | "filled" | "partial" | "cancelled" | "failed";

interface RecordPurchasePayload {
  strategyType: string;
  amountAUD: number;
  price: number;
  btcReceived: number;
  orderId: string;
  status: PurchaseStatus;
}

const executeStrategySchema = z.object({
  strategyType: z.enum([
    "dca",
    "value_averaging",
    "moving_average",
    "rsi",
    "drawdown",
    "volatility",
  ]),
  // Amounts match /api/strategies/sync: a stored 0 is a valid configuration that the
  // executor explains ("nothing to buy") rather than a request the schema rejects.
  config: z.object({
    amountAUD: z.number().nonnegative().optional(),
    frequency: z.enum(["daily", "weekly", "monthly"]).optional(),
    targetGrowthAUD: z.number().nonnegative().optional(),
    baseAmountAUD: z.number().nonnegative().optional(),
    multiplierBelow200MA: z.number().positive().optional(),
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
  }),
  dryRun: z.boolean().optional().default(false),
});

function getErrorResponse(error: unknown): { message: string; status: number } {
  if (error instanceof BitarooApiError) {
    return {
      message: error.message,
      status: error.statusCode ?? 500,
    };
  }
  if (error instanceof MarketDataError) {
    return {
      message: error.message,
      status: error.statusCode ?? 500,
    };
  }
  return {
    message: "An unexpected error occurred",
    status: 500,
  };
}

function logApiError(context: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(context, error.name, error.message);
    return;
  }
  console.error(context, "Unknown error");
}

async function recordPurchase(payload: RecordPurchasePayload): Promise<void> {
  const convexUrl = getConvexHttpActionsUrl();
  const cronSecret = process.env.CRON_SECRET;

  if (!convexUrl || !cronSecret) {
    console.error("CONVEX_URL or CRON_SECRET environment variable is not configured");
    return;
  }

  const response = await fetch(`${convexUrl}/purchases/record`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    console.error("Failed to record purchase to Convex:", response.status);
  }
}

export async function POST(request: NextRequest) {
  try {
    const encryptedApiKey = request.headers.get("X-Encrypted-Api-Key");

    if (!encryptedApiKey) {
      return NextResponse.json({ error: "API key required" }, { status: 401 });
    }

    const body = await request.json();
    const validatedData = executeStrategySchema.parse(body);

    const { apiKey, rotatedCiphertext } = decryptApiKeyHeader(encryptedApiKey);
    const client = createBitarooClient(apiKey);

    const marketData = await fetchMarketDataWithAth(apiKey);

    const result = executeStrategy(
      validatedData.strategyType as StrategyType,
      validatedData.config as StrategyConfig,
      marketData
    );

    if (!result.shouldBuy) {
      const response = NextResponse.json({
        success: true,
        executed: false,
        result,
        message: result.reason,
      });
      if (rotatedCiphertext) {
        response.headers.set("X-Encrypted-Api-Key-Rotated", rotatedCiphertext);
      }
      response.headers.set("Cache-Control", "no-store");
      return response;
    }

    if (validatedData.dryRun) {
      const response = NextResponse.json({
        success: true,
        executed: false,
        dryRun: true,
        result,
        message: `Dry run: Would buy $${result.amountAUD.toFixed(2)} AUD`,
      });
      if (rotatedCiphertext) {
        response.headers.set("X-Encrypted-Api-Key-Rotated", rotatedCiphertext);
      }
      response.headers.set("Cache-Control", "no-store");
      return response;
    }

    const balances = await client.getBalances();
    const audBalance = balances.find(
      (b) => b.assetSymbol.toLowerCase() === "aud"
    );
    const availableAUD = parseFloat(audBalance?.available || "0");

    if (!isFinite(availableAUD)) {
      return NextResponse.json(
        { error: "Invalid balance data received" },
        { status: 500 }
      );
    }

    const requiredAUD =
      result.amountAUD * (1 + TAKER_FEE_RATE + BALANCE_SAFETY_MARGIN);

    if (availableAUD < requiredAUD) {
      const shortfall = requiredAUD - availableAUD;
      return NextResponse.json(
        {
          success: false,
          executed: false,
          result,
          error: `Insufficient balance. Available: $${availableAUD.toFixed(2)}, Required: $${requiredAUD.toFixed(2)} (order plus exchange fee), Shortfall: $${shortfall.toFixed(2)}`,
        },
        { status: 400 }
      );
    }

    const order = await client.buyWithAUD(String(result.amountAUD));

    const priceWithSlippage =
      marketData.price * (1 + DEFAULT_SLIPPAGE_PERCENT / 100);
    const estimatedBTC = result.amountAUD / priceWithSlippage;

    let amountAUD = result.amountAUD;
    let price = priceWithSlippage;
    let btcReceived = estimatedBTC;
    let status: PurchaseStatus = "pending";

    try {
      const reconciled = await reconcileOrder(client, order.orderId);
      status = reconciled.status;

      if (reconciled.btcReceived > 0) {
        amountAUD = reconciled.amountAUD;
        price = reconciled.price;
        btcReceived = reconciled.btcReceived;
      } else if (status === "cancelled") {
        amountAUD = 0;
        btcReceived = 0;
      }
    } catch (error) {
      logApiError("Order lookup error:", error);
    }

    try {
      await recordPurchase({
        strategyType: validatedData.strategyType,
        amountAUD,
        price,
        btcReceived,
        orderId: String(order.orderId),
        status,
      });
    } catch (error) {
      logApiError("Purchase record error:", error);
    }

    const response = NextResponse.json({
      success: true,
      executed: true,
      result,
      order: {
        orderId: order.orderId,
        amountAUD,
        estimatedBTC,
        price,
        btcReceived,
        status,
      },
    });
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

    logApiError("Strategy execution error:", error);
    const { message, status } = getErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
