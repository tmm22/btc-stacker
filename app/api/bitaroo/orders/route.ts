import { NextRequest, NextResponse } from "next/server";
import { createBitarooClient, BitarooApiError } from "@/lib/bitaroo";
import { decryptApiKeyHeader } from "@/lib/crypto";
import { isAuthErrorResponse, requireApiUser } from "@/lib/auth";

function getErrorResponse(error: unknown): { message: string; status: number } {
  if (error instanceof BitarooApiError) {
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

    const { apiKey, rotatedCiphertext } = decryptApiKeyHeader(encryptedApiKey);
    const client = createBitarooClient(apiKey);

    const searchParams = request.nextUrl.searchParams;
    const activeOnly = searchParams.get("activeOnly") === "true";
    const historyOnly = searchParams.get("historyOnly") === "true";

    const orders = await client.getOrders({ activeOnly, historyOnly });

    const response = NextResponse.json({ orders });
    if (rotatedCiphertext) {
      response.headers.set("X-Encrypted-Api-Key-Rotated", rotatedCiphertext);
    }
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    logApiError("Orders fetch error:", error);
    const { message, status } = getErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function POST() {
  return NextResponse.json(
    { error: "Order creation is temporarily unavailable" },
    { status: 405, headers: { Allow: "GET" } }
  );
}

export async function DELETE() {
  return NextResponse.json(
    { error: "Order cancellation is temporarily unavailable" },
    { status: 405, headers: { Allow: "GET" } }
  );
}
