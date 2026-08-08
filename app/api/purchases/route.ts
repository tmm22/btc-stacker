import { NextRequest, NextResponse } from "next/server";
import { decryptApiKeyHeader } from "@/lib/crypto";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { z } from "zod";
import { isAuthErrorResponse, requireApiUser } from "@/lib/auth";

const recordPurchaseSchema = z.object({
  strategyType: z.string().min(1),
  amountAUD: z.number().nonnegative(),
  price: z.number().nonnegative(),
  btcReceived: z.number().nonnegative(),
  orderId: z.string().min(1),
  status: z.enum(["pending", "filled", "partial", "cancelled", "failed"]),
});

interface ConvexPurchase {
  _id: string;
  strategyType: string;
  amountAUD: number;
  price: number;
  btcReceived: number;
  status: string;
  createdAt: number;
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

    const limitParam = request.nextUrl.searchParams.get("limit");
    const limit = limitParam ? Number(limitParam) : 50;

    if (!Number.isInteger(limit) || limit <= 0 || limit > 500) {
      return NextResponse.json({ error: "Invalid limit" }, { status: 400 });
    }

    const convexResponse = await fetch(
      `${convexUrl}/purchases/list?limit=${limit}`,
      {
        headers: {
          Authorization: `Bearer ${cronSecret}`,
        },
      }
    );

    if (convexResponse.status === 404) {
      return NextResponse.json(
        { error: "No user configured. Save your API key in Settings first." },
        { status: 404 }
      );
    }

    if (!convexResponse.ok) {
      console.error("Failed to fetch purchases from Convex:", convexResponse.status);
      return NextResponse.json(
        { error: "Failed to fetch purchases" },
        { status: 502 }
      );
    }

    const data = await convexResponse.json();
    const purchases: ConvexPurchase[] = data.purchases || [];

    const response = NextResponse.json({
      purchases: purchases.map((purchase) => ({
        id: purchase._id,
        strategyType: purchase.strategyType,
        amountAUD: purchase.amountAUD,
        price: purchase.price,
        btcReceived: purchase.btcReceived,
        status: purchase.status,
        createdAt: purchase.createdAt,
      })),
    });
    if (rotatedCiphertext) {
      response.headers.set("X-Encrypted-Api-Key-Rotated", rotatedCiphertext);
    }
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    logApiError("Purchases fetch error:", error);
    return NextResponse.json(
      { error: "Failed to fetch purchases" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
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

    const body = await request.json();
    const validatedData = recordPurchaseSchema.parse(body);

    const convexUrl = getConvexHttpActionsUrl();
    const cronSecret = process.env.CRON_SECRET;

    if (!convexUrl || !cronSecret) {
      console.error("CONVEX_URL or CRON_SECRET environment variable is not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    const convexResponse = await fetch(`${convexUrl}/purchases/record`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(validatedData),
    });

    if (convexResponse.status === 404) {
      return NextResponse.json(
        { error: "No user configured. Save your API key in Settings first." },
        { status: 404 }
      );
    }

    if (!convexResponse.ok) {
      console.error("Failed to record purchase to Convex:", convexResponse.status);
      return NextResponse.json(
        { error: "Failed to record purchase" },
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

    logApiError("Purchase record error:", error);
    return NextResponse.json(
      { error: "Failed to record purchase" },
      { status: 500 }
    );
  }
}
