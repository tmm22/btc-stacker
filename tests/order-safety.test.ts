import { describe, test, expect, mock } from "bun:test";
import { createBitarooClient } from "../lib/bitaroo";
import { executeStrategy } from "../lib/strategies";
import type { MarketData } from "../lib/market-data";

const marketData: MarketData = {
  price: 100000,
  ma200: 95000,
  rsi14: 50,
  vol30: 0.4,
  high365: 120000,
  athAUD: 120000,
  drawdownPercent: 16.666666,
  timestamp: 0,
};

const orderbook = {
  buy: [{ price: "100000", amount: "1" }],
  sell: [{ price: "100000", amount: "1" }],
};

function mockOrderFetch(
  onPost: () => Response,
  counter: { posts: number }
): typeof fetch {
  return mock((url: string, options?: RequestInit) => {
    if (url.includes("/market/order-book")) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(orderbook),
      } as Response);
    }

    if (options?.method === "POST") {
      counter.posts += 1;
      return Promise.resolve(onPost());
    }

    return Promise.resolve({
      ok: false,
      status: 404,
      text: () => Promise.resolve("not found"),
      headers: { get: () => null },
    } as unknown as Response);
  }) as unknown as typeof fetch;
}

describe("order placement is not retried on ambiguous failures", () => {
  test("a 503 sends exactly one POST /orders", async () => {
    const client = createBitarooClient("test.key");
    const counter = { posts: 0 };
    const originalFetch = global.fetch;

    global.fetch = mockOrderFetch(
      () =>
        ({
          ok: false,
          status: 503,
          text: () => Promise.resolve("unavailable"),
          headers: { get: () => null },
        }) as unknown as Response,
      counter
    );

    try {
      await expect(client.buyWithAUD("100", 1)).rejects.toThrow();
      expect(counter.posts).toBe(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("a client timeout sends exactly one POST /orders", async () => {
    const client = createBitarooClient("test.key");
    const counter = { posts: 0 };
    const originalFetch = global.fetch;

    global.fetch = mockOrderFetch(() => {
      const abortError = new Error("aborted");
      abortError.name = "AbortError";
      throw abortError;
    }, counter);

    try {
      await expect(client.buyWithAUD("100", 1)).rejects.toThrow();
      expect(counter.posts).toBe(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("a network failure sends exactly one POST /orders", async () => {
    const client = createBitarooClient("test.key");
    const counter = { posts: 0 };
    const originalFetch = global.fetch;

    global.fetch = mockOrderFetch(() => {
      throw new TypeError("ECONNREFUSED");
    }, counter);

    try {
      await expect(client.buyWithAUD("100", 1)).rejects.toThrow();
      expect(counter.posts).toBe(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("a 429 is still retried, because a rate-limited order was never accepted", async () => {
    const client = createBitarooClient("test.key");
    const counter = { posts: 0 };
    const originalFetch = global.fetch;

    global.fetch = mockOrderFetch(
      () =>
        ({
          ok: false,
          status: 429,
          text: () => Promise.resolve("rate limited"),
          headers: { get: (h: string) => (h === "Retry-After" ? "0" : null) },
        }) as unknown as Response,
      counter
    );

    try {
      await expect(client.buyWithAUD("100", 1)).rejects.toThrow();
      expect(counter.posts).toBeGreaterThan(1);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("order placement is buy-only", () => {
  test("an untyped sell request is rejected before any exchange call", async () => {
    const client = createBitarooClient("test.key");
    const originalFetch = global.fetch;
    let calls = 0;
    global.fetch = mock(() => {
      calls += 1;
      throw new Error("fetch must not be called");
    }) as unknown as typeof fetch;

    try {
      await expect(
        client.createOrder({
          orderType: "market",
          side: "sell",
          amount: "0.01",
        } as never)
      ).rejects.toThrow("Sell orders are prohibited");
      expect(calls).toBe(0);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("a strategy only ever spends the amount it was configured with", () => {
  test("dca with amountAUD 0 does not buy", () => {
    const result = executeStrategy(
      "dca",
      { amountAUD: 0, frequency: "monthly" },
      marketData
    );

    expect(result.shouldBuy).toBe(false);
    expect(result.amountAUD).toBe(0);
  });

  test("an omitted amountAUD never buys a default amount", () => {
    const result = executeStrategy("dca", { frequency: "monthly" }, marketData);

    expect(result.shouldBuy).toBe(false);
    expect(result.amountAUD).toBe(0);
    expect(result.reason).toContain("not set");
  });

  test("an omitted base amount never buys a default amount", () => {
    for (const type of ["moving_average", "rsi", "drawdown", "volatility"] as const) {
      const result = executeStrategy(type, {}, marketData);

      expect(result.shouldBuy).toBe(false);
      expect(result.amountAUD).toBe(0);
    }
  });

  test("an omitted targetGrowthAUD never buys a default amount", () => {
    const result = executeStrategy("value_averaging", {}, marketData);

    expect(result.shouldBuy).toBe(false);
    expect(result.amountAUD).toBe(0);
  });

  test("an unset multiplier is executed as 1x, never as a default multiplier", () => {
    const belowMA = { ...marketData, ma200: 200000 };
    const result = executeStrategy("moving_average", { baseAmountAUD: 100 }, belowMA);

    expect(result.shouldBuy).toBe(true);
    expect(result.amountAUD).toBe(100);
  });

  test("drawdown with baseAmountAUD 0 does not buy", () => {
    const result = executeStrategy("drawdown", { baseAmountAUD: 0 }, marketData);

    expect(result.shouldBuy).toBe(false);
    expect(result.amountAUD).toBe(0);
  });

  test("volatility with baseAmountAUD 0 does not buy", () => {
    const result = executeStrategy("volatility", { baseAmountAUD: 0 }, marketData);

    expect(result.shouldBuy).toBe(false);
    expect(result.amountAUD).toBe(0);
  });

  test("rsi with baseAmountAUD 0 does not buy", () => {
    const result = executeStrategy("rsi", { baseAmountAUD: 0 }, marketData);

    expect(result.shouldBuy).toBe(false);
    expect(result.amountAUD).toBe(0);
  });
});
