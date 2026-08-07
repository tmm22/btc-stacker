import { describe, test, expect, mock } from "bun:test";
import { createBitarooClient } from "../lib/bitaroo";
import { reconcileOrder } from "../lib/order-reconciliation";

const mockOrder = {
  orderId: "12345",
  orderType: "limit",
  side: "buy",
  price: "101000",
  amount: "0.001",
  filled: "0.0002",
  status: "processed",
  cancelled: true,
  timestamp: 1767225600000,
};

function mockFetch(order: unknown, trades: unknown) {
  return mock((url: string) =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve(url.includes("/trades") ? trades : order),
    } as Response)
  ) as unknown as typeof fetch;
}

describe("reconcileOrder", () => {
  test("reports the AUD actually spent on a partial fill", async () => {
    const client = createBitarooClient("test.key");

    const originalFetch = global.fetch;
    global.fetch = mockFetch(
      [mockOrder],
      [
        {
          tradeId: 1,
          orderId: "12345",
          price: "100000",
          amount: "0.0002",
          fee: "0.01",
          side: "buy",
          timestamp: 1767225600000,
        },
      ]
    );

    try {
      const result = await reconcileOrder(client, 12345);

      expect(result.status).toBe("partial");
      expect(result.btcReceived).toBeCloseTo(0.0002, 10);
      expect(result.price).toBeCloseTo(100000, 6);
      expect(result.amountAUD).toBeCloseTo(20, 10);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("reports zero spend for an unfilled cancelled order", async () => {
    const client = createBitarooClient("test.key");

    const originalFetch = global.fetch;
    global.fetch = mockFetch([{ ...mockOrder, filled: "0" }], []);

    try {
      const result = await reconcileOrder(client, 12345);

      expect(result.status).toBe("cancelled");
      expect(result.btcReceived).toBe(0);
      expect(result.amountAUD).toBe(0);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("falls back to the order fill when trades are unavailable", async () => {
    const client = createBitarooClient("test.key");

    const originalFetch = global.fetch;
    global.fetch = mock((url: string) =>
      Promise.resolve(
        url.includes("/trades")
          ? ({
              ok: false,
              status: 400,
              text: () => Promise.resolve("error"),
              headers: { get: () => null },
            } as unknown as Response)
          : ({
              ok: true,
              json: () => Promise.resolve([{ ...mockOrder, cancelled: false }]),
            } as Response)
      )
    ) as unknown as typeof fetch;

    try {
      const result = await reconcileOrder(client, 12345);

      expect(result.status).toBe("partial");
      expect(result.btcReceived).toBeCloseTo(0.0002, 10);
      expect(result.price).toBeCloseTo(101000, 6);
      expect(result.amountAUD).toBeCloseTo(20.2, 10);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
