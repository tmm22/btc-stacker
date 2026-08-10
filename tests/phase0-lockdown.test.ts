import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
import { POST as updateSettings } from "@/app/api/settings/route";
import {
  DELETE as cancelOrder,
  POST as createOrder,
} from "@/app/api/bitaroo/orders/route";
import { GET as getMarket } from "@/app/api/bitaroo/market/route";
import { POST as syncStrategies } from "@/app/api/strategies/sync/route";
import { POST as executeStrategy } from "@/app/api/strategies/execute/route";
import { POST as recordPurchase } from "@/app/api/purchases/route";

describe("Phase 0 security lockdown", () => {
  const originalFetch = global.fetch;
  let fetchMock: ReturnType<typeof mock>;

  beforeEach(() => {
    fetchMock = mock(() => {
      throw new Error("A locked route must not make an outbound request");
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test("credential writes are disabled", async () => {
    const response = await updateSettings();

    expect(response.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("manual order creation and cancellation are disabled", async () => {
    const [createResponse, cancelResponse] = await Promise.all([
      createOrder(),
      cancelOrder(),
    ]);

    expect(createResponse.status).toBe(405);
    expect(cancelResponse.status).toBe(405);
    expect(createResponse.headers.get("Allow")).toBe("GET");
    expect(cancelResponse.headers.get("Allow")).toBe("GET");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("strategy writes and manual execution are disabled", async () => {
    const [syncResponse, executeResponse, purchaseResponse] = await Promise.all([
      syncStrategies(),
      executeStrategy(),
      recordPurchase(),
    ]);

    expect(syncResponse.status).toBe(405);
    expect(executeResponse.status).toBe(405);
    expect(purchaseResponse.status).toBe(405);
    expect(purchaseResponse.headers.get("Allow")).toBe("GET");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("market data rejects requests without an encrypted API key", async () => {
    const response = await getMarket(
      new NextRequest("http://localhost/api/bitaroo/market")
    );

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
