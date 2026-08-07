import { describe, test, expect, beforeEach, afterAll, mock } from "bun:test";
import {
  calculateSMA,
  calculateRSI,
  calculate200DayMA,
  calculateRealizedVolatility,
  fetchMarketData,
  clearCache,
} from "../lib/market-data";

describe("Market Data Calculations", () => {
  describe("calculateSMA", () => {
    test("calculates simple moving average correctly", () => {
      const prices = [10, 20, 30, 40, 50];
      const result = calculateSMA(prices, 5);

      expect(result).toBe(30);
    });

    test("uses only the last N prices", () => {
      const prices = [100, 10, 20, 30, 40, 50];
      const result = calculateSMA(prices, 5);

      expect(result).toBe(30);
    });

    test("returns null when not enough data", () => {
      const prices = [10, 20, 30];
      const result = calculateSMA(prices, 5);

      expect(result).toBeNull();
    });

    test("handles single price with period 1", () => {
      const prices = [100];
      const result = calculateSMA(prices, 1);

      expect(result).toBe(100);
    });

    test("handles decimal prices", () => {
      const prices = [10.5, 20.5, 30.5];
      const result = calculateSMA(prices, 3);

      expect(result).toBeCloseTo(20.5, 5);
    });
  });

  describe("calculate200DayMA", () => {
    test("returns null when less than 200 prices", () => {
      const prices = Array(199).fill(100);
      const result = calculate200DayMA(prices);

      expect(result).toBeNull();
    });

    test("calculates 200-day MA with exactly 200 prices", () => {
      const prices = Array(200).fill(100);
      const result = calculate200DayMA(prices);

      expect(result).toBe(100);
    });

    test("uses last 200 prices only", () => {
      const prices = [
        ...Array(100).fill(50),
        ...Array(200).fill(100),
      ];
      const result = calculate200DayMA(prices);

      expect(result).toBe(100);
    });
  });

  describe("calculateRSI", () => {
    test("returns 100 when all gains", () => {
      const prices = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25];
      const result = calculateRSI(prices, 14);

      expect(result).toBe(100);
    });

    test("returns low RSI when all losses", () => {
      const prices = [100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 87, 86, 85];
      const result = calculateRSI(prices, 14);

      expect(result).toBe(0);
    });

    test("returns ~50 RSI for balanced gains/losses", () => {
      const prices = [100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101];
      const result = calculateRSI(prices, 14);

      expect(result).toBeCloseTo(50, 0);
    });

    test("returns null when not enough data", () => {
      const prices = [10, 11, 12];
      const result = calculateRSI(prices, 14);

      expect(result).toBeNull();
    });

    test("handles flat prices", () => {
      const prices = Array(20).fill(100);
      const result = calculateRSI(prices, 14);

      expect(result).toBe(100);
    });
  });

  describe("calculateRealizedVolatility", () => {
    test("matches hand-computed annualized volatility", () => {
      const prices = [100, 110, 99];
      const result = calculateRealizedVolatility(prices, 2);

      expect(result).toBeCloseTo(2.7109118, 6);
    });

    test("uses only the last N returns", () => {
      const prices = [10, 500, 100, 110, 99];
      const result = calculateRealizedVolatility(prices, 2);

      expect(result).toBeCloseTo(2.7109118, 6);
    });

    test("returns null when not enough data", () => {
      const prices = Array(30).fill(100);
      const result = calculateRealizedVolatility(prices, 30);

      expect(result).toBeNull();
    });

    test("returns 0 for constant prices", () => {
      const prices = Array(31).fill(100);
      const result = calculateRealizedVolatility(prices, 30);

      expect(result).toBe(0);
    });
  });
});

describe("fetchMarketData", () => {
  const CURRENT_PRICE = 150000;
  const HISTORICAL_PRICE = 100000;
  const originalFetch = global.fetch;

  function priceResponse(): Response {
    return {
      ok: true,
      headers: new Headers(),
      json: () => Promise.resolve({ bitcoin: { aud: CURRENT_PRICE } }),
    } as unknown as Response;
  }

  function historyResponse(): Response {
    return {
      ok: true,
      headers: new Headers(),
      json: () =>
        Promise.resolve({
          prices: Array(365)
            .fill(HISTORICAL_PRICE)
            .map((price, index) => [index, price]),
        }),
    } as unknown as Response;
  }

  beforeEach(() => {
    clearCache();
  });

  afterAll(() => {
    global.fetch = originalFetch;
    clearCache();
  });

  test("computes indicators when both requests succeed", async () => {
    global.fetch = mock((url: string) =>
      Promise.resolve(url.includes("market_chart") ? historyResponse() : priceResponse())
    ) as unknown as typeof fetch;

    try {
      const result = await fetchMarketData();

      expect(result.price).toBe(CURRENT_PRICE);
      expect(result.ma200).toBeCloseTo(100250, 6);
      expect(result.rsi14).toBe(100);
      expect(result.vol30).not.toBeNull();
      expect(result.high365).toBe(CURRENT_PRICE);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("keeps the price and nulls the indicators when history is unavailable", async () => {
    global.fetch = mock((url: string) => {
      if (url.includes("market_chart")) {
        return Promise.resolve({
          ok: false,
          status: 404,
          headers: new Headers(),
        } as unknown as Response);
      }
      return Promise.resolve(priceResponse());
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketData();

      expect(result.price).toBe(CURRENT_PRICE);
      expect(result.ma200).toBeNull();
      expect(result.rsi14).toBeNull();
      expect(result.vol30).toBeNull();
      expect(result.high365).toBeNull();
      expect(result.athAUD).toBeNull();
      expect(result.drawdownPercent).toBeNull();
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("still throws when the current price is unavailable", async () => {
    global.fetch = mock((url: string) => {
      if (url.includes("market_chart")) {
        return Promise.resolve(historyResponse());
      }
      return Promise.resolve({
        ok: false,
        status: 404,
        headers: new Headers(),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      await expect(fetchMarketData()).rejects.toThrow("Market data request failed");
    } finally {
      global.fetch = originalFetch;
    }
  });
});
