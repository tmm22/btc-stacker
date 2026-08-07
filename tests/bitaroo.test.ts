import { describe, test, expect, mock } from "bun:test";
import { createBitarooClient } from "../lib/bitaroo";

describe("Bitaroo API Client", () => {
  describe("createBitarooClient", () => {
    test("creates client with API key", () => {
      const client = createBitarooClient("test-key.test-secret");
      expect(client).toBeDefined();
    });
  });

  describe("getCurrentPrice", () => {
    test("calculates mid price from orderbook", async () => {
      const mockOrderbook = {
        buy: [{ price: "100000", amount: "1" }],
        sell: [{ price: "100100", amount: "1" }],
      };

      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockOrderbook),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getCurrentPrice();

        expect(result.bid).toBe("100000");
        expect(result.ask).toBe("100100");
        expect(result.mid).toBe("100050.00");
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("handles empty orderbook", async () => {
      const mockOrderbook = {
        buy: [],
        sell: [],
      };

      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockOrderbook),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getCurrentPrice();

        expect(result.bid).toBe("0");
        expect(result.ask).toBe("0");
        expect(result.mid).toBe("0.00");
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe("buyWithAUD", () => {
    test("calculates correct BTC amount with slippage", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      let capturedBody: string | undefined;

      global.fetch = mock((url: string, options?: RequestInit) => {
        if (url.includes("/market/order-book")) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                buy: [{ price: "100000", amount: "1" }],
                sell: [{ price: "100000", amount: "1" }],
              }),
          } as Response);
        }

        if (options?.method === "POST") {
          capturedBody = options.body as string;
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ orderId: "12345" }),
          } as Response);
        }

        return Promise.resolve({
          ok: false,
          text: () => Promise.resolve("Not found"),
        } as Response);
      }) as unknown as typeof fetch;

      try {
        const result = await client.buyWithAUD("100", 1);

        expect(result.orderId).toBe(12345);
        expect(capturedBody).toBeDefined();

        const body = JSON.parse(capturedBody!);
        expect(body.orderType).toBe("limit");
        expect(body.side).toBe("buy");
        expect(parseFloat(body.price)).toBeCloseTo(101000, -2);
        expect(parseFloat(body.amount)).toBeCloseTo(0.00099, 4);
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("rejects when orderbook has no asks", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      let postCalled = false;

      global.fetch = mock((url: string, options?: RequestInit) => {
        if (url.includes("/market/order-book")) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                buy: [],
                sell: [],
              }),
          } as Response);
        }

        if (options?.method === "POST") {
          postCalled = true;
        }

        return Promise.resolve({
          ok: false,
          status: 404,
          text: () => Promise.resolve("Not found"),
        } as Response);
      }) as unknown as typeof fetch;

      try {
        await expect(client.buyWithAUD("100", 1)).rejects.toThrow(
          "Invalid market price data"
        );
        expect(postCalled).toBe(false);
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("rejects on non-positive amount", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      let postCalled = false;

      global.fetch = mock((url: string, options?: RequestInit) => {
        if (url.includes("/market/order-book")) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                buy: [{ price: "100000", amount: "1" }],
                sell: [{ price: "100000", amount: "1" }],
              }),
          } as Response);
        }

        if (options?.method === "POST") {
          postCalled = true;
        }

        return Promise.resolve({
          ok: false,
          status: 404,
          text: () => Promise.resolve("Not found"),
        } as Response);
      }) as unknown as typeof fetch;

      try {
        await expect(client.buyWithAUD("0", 1)).rejects.toThrow(
          "Invalid order amount"
        );
        await expect(client.buyWithAUD("abc", 1)).rejects.toThrow(
          "Invalid order amount"
        );
        expect(postCalled).toBe(false);
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe("getOrder", () => {
    const mockOrder = {
      orderId: "12345",
      orderType: "limit",
      side: "buy",
      price: "100000",
      amount: "0.001",
      filled: "0.001",
      status: "closed",
      cancelled: false,
      timestamp: 1767225600000,
    };

    test("handles array response", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve([
              { ...mockOrder, orderId: "99999" },
              mockOrder,
            ]),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getOrder(12345);

        expect(result.orderId).toBe(12345);
        expect(result.filled).toBe("0.001");
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("handles single-object response", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockOrder),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getOrder(12345);

        expect(result.orderId).toBe(12345);
        expect(result.status).toBe("closed");
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("throws when order is absent", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        await expect(client.getOrder(12345)).rejects.toThrow("Order not found");
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("falls back to order history when the order is no longer active", async () => {
      const client = createBitarooClient("test.key");

      const requested: string[] = [];
      const originalFetch = global.fetch;
      global.fetch = mock((url: string) => {
        requested.push(url);
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve(url.includes("historyOnly=true") ? [mockOrder] : []),
        } as Response);
      }) as unknown as typeof fetch;

      try {
        const result = await client.getOrder(12345);

        expect(result.orderId).toBe(12345);
        expect(requested.length).toBe(2);
        expect(requested[1]).toContain("historyOnly=true");
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe("getOrderFill", () => {
    const mockTrades = [
      {
        tradeId: 1,
        orderId: "12345",
        price: "100000",
        amount: "0.0001",
        fee: "0.01",
        side: "buy",
        timestamp: 1767225600000,
      },
      {
        tradeId: 2,
        orderId: "12345",
        price: "101000",
        amount: "0.0001",
        fee: "0.01",
        side: "buy",
        timestamp: 1767225601000,
      },
      {
        tradeId: 3,
        orderId: "99999",
        price: "200000",
        amount: "0.5",
        fee: "0.01",
        side: "buy",
        timestamp: 1767225602000,
      },
    ];

    test("aggregates the average execution price for the order", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockTrades),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getOrderFill(12345);

        expect(result?.btcFilled).toBeCloseTo(0.0002, 10);
        expect(result?.audSpent).toBeCloseTo(20.1, 10);
        expect(result?.averagePrice).toBeCloseTo(100500, 6);
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("returns null when the order has no trades", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getOrderFill(12345);

        expect(result).toBeNull();
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe("testConnection", () => {
    test("returns true on successful balance fetch", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.testConnection();
        expect(result).toBe(true);
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("throws on failed balance fetch", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: false,
          status: 401,
          text: () => Promise.resolve("Unauthorized"),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        await expect(client.testConnection()).rejects.toThrow();
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  describe("getBalance", () => {
    test("returns specific asset balance", async () => {
      const mockBalances = [
        {
          assetSymbol: "aud",
          available: "1000.00",
          locked: "0",
          balance: "1000.00",
        },
        {
          assetSymbol: "btc",
          available: "0.5",
          locked: "0.1",
          balance: "0.6",
        },
      ];

      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockBalances),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const audBalance = await client.getBalance("AUD");
        const btcBalance = await client.getBalance("BTC");

        expect(audBalance?.available).toBe("1000.00");
        expect(btcBalance?.balance).toBe("0.6");
      } finally {
        global.fetch = originalFetch;
      }
    });

    test("returns null for missing asset", async () => {
      const client = createBitarooClient("test.key");

      const originalFetch = global.fetch;
      global.fetch = mock(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve([]),
        } as Response)
      ) as unknown as typeof fetch;

      try {
        const result = await client.getBalance("AUD");
        expect(result).toBeNull();
      } finally {
        global.fetch = originalFetch;
      }
    });
  });
});
