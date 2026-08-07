import { describe, test, expect, beforeEach, afterAll, mock } from "bun:test";
import { fetchMarketDataWithAth, clearAthCache } from "../lib/ath";
import { clearCache } from "../lib/market-data";

const CURRENT_PRICE = 100000;
const HISTORICAL_HIGH = 120000;

const historicalPrices = [
  ...Array(40).fill(90000),
  HISTORICAL_HIGH,
  ...Array(40).fill(95000),
];

function marketDataResponse(url: string): Response | null {
  if (url.includes("simple/price")) {
    return {
      ok: true,
      headers: new Headers(),
      json: () => Promise.resolve({ bitcoin: { aud: CURRENT_PRICE } }),
    } as unknown as Response;
  }

  if (url.includes("market_chart")) {
    return {
      ok: true,
      headers: new Headers(),
      json: () =>
        Promise.resolve({
          prices: historicalPrices.map((price, index) => [index, price]),
        }),
    } as unknown as Response;
  }

  return null;
}

describe("fetchMarketDataWithAth", () => {
  const originalFetch = global.fetch;
  const originalConvexUrl = process.env.CONVEX_URL;
  const originalCronSecret = process.env.CRON_SECRET;
  const originalSeedAth = process.env.ATH_SEED_AUD;

  beforeEach(() => {
    clearCache();
    clearAthCache();
    process.env.CONVEX_URL = "https://example.convex.cloud";
    process.env.CRON_SECRET = "test-secret";
    delete process.env.ATH_SEED_AUD;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    if (originalSeedAth === undefined) {
      delete process.env.ATH_SEED_AUD;
    } else {
      process.env.ATH_SEED_AUD = originalSeedAth;
    }
    if (originalConvexUrl === undefined) {
      delete process.env.CONVEX_URL;
    } else {
      process.env.CONVEX_URL = originalConvexUrl;
    }
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  test("falls back to the local high when Convex is unreachable", async () => {
    global.fetch = mock((url: string) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }
      return Promise.reject(new Error("ECONNREFUSED"));
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(result.price).toBe(CURRENT_PRICE);
      expect(result.high365).toBe(HISTORICAL_HIGH);
      expect(result.athAUD).toBe(HISTORICAL_HIGH);
      expect(result.drawdownPercent).toBeCloseTo(16.6667, 3);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("falls back to the local high when CRON_SECRET is missing", async () => {
    delete process.env.CRON_SECRET;

    let athRequests = 0;
    global.fetch = mock((url: string) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }
      athRequests += 1;
      return Promise.reject(new Error("unexpected request"));
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(athRequests).toBe(0);
      expect(result.athAUD).toBe(HISTORICAL_HIGH);
      expect(result.drawdownPercent).toBeCloseTo(16.6667, 3);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("uses the stored ATH when it is higher than the local high", async () => {
    let postCount = 0;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postCount += 1;
      }

      return Promise.resolve({
        ok: true,
        headers: new Headers(),
        json: () => Promise.resolve({ athAUD: 200000 }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(result.athAUD).toBe(200000);
      expect(result.drawdownPercent).toBeCloseTo(50, 6);
      expect(postCount).toBe(0);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("stores a new high when the local high exceeds the stored ATH", async () => {
    let postedAth: number | undefined;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postedAth = JSON.parse(options.body as string).athAUD;
        return Promise.resolve({
          ok: true,
          headers: new Headers(),
          json: () => Promise.resolve({ athAUD: postedAth }),
        } as unknown as Response);
      }

      return Promise.resolve({
        ok: true,
        headers: new Headers(),
        json: () => Promise.resolve({ athAUD: 110000 }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(postedAth).toBe(HISTORICAL_HIGH);
      expect(result.athAUD).toBe(HISTORICAL_HIGH);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("clamps a candidate far above the stored ATH instead of discarding it", async () => {
    let postedAth: number | undefined;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postedAth = JSON.parse(options.body as string).athAUD;
        return Promise.resolve({
          ok: true,
          headers: new Headers(),
          json: () => Promise.resolve({ athAUD: postedAth }),
        } as unknown as Response);
      }

      return Promise.resolve({
        ok: true,
        headers: new Headers(),
        json: () => Promise.resolve({ athAUD: 50000 }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(postedAth).toBe(75000);
      expect(result.athAUD).toBe(75000);
      expect(result.drawdownPercent).toBe(0);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("skips writes when the stored ATH cannot be read", async () => {
    process.env.ATH_SEED_AUD = "200000";

    let postCount = 0;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postCount += 1;
      }

      return Promise.resolve({
        ok: false,
        status: 500,
        headers: new Headers(),
        json: () => Promise.resolve({ error: "Server configuration error" }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(postCount).toBe(0);
      expect(result.athAUD).toBe(200000);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("does not force a lower seed over a higher stored ATH", async () => {
    process.env.ATH_SEED_AUD = "80000";

    let postCount = 0;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postCount += 1;
      }

      return Promise.resolve({
        ok: true,
        headers: new Headers(),
        json: () => Promise.resolve({ athAUD: 200000 }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(postCount).toBe(0);
      expect(result.athAUD).toBe(200000);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("never writes in read-only mode and caches the ATH read", async () => {
    let getCount = 0;
    let postCount = 0;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postCount += 1;
      } else {
        getCount += 1;
      }

      return Promise.resolve({
        ok: true,
        headers: new Headers(),
        json: () => Promise.resolve({ athAUD: 110000 }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const first = await fetchMarketDataWithAth(undefined, { readOnly: true });
      const second = await fetchMarketDataWithAth(undefined, { readOnly: true });

      expect(first.athAUD).toBe(HISTORICAL_HIGH);
      expect(second.athAUD).toBe(HISTORICAL_HIGH);
      expect(getCount).toBe(1);
      expect(postCount).toBe(0);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("seeds the stored ATH from ATH_SEED_AUD", async () => {
    process.env.ATH_SEED_AUD = "200000";

    let postedBody: { athAUD: number; force: boolean } | undefined;

    global.fetch = mock((url: string, options?: RequestInit) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }

      if (options?.method === "POST") {
        postedBody = JSON.parse(options.body as string);
        return Promise.resolve({
          ok: true,
          headers: new Headers(),
          json: () => Promise.resolve({ athAUD: postedBody?.athAUD }),
        } as unknown as Response);
      }

      return Promise.resolve({
        ok: true,
        headers: new Headers(),
        json: () => Promise.resolve({ athAUD: 110000 }),
      } as unknown as Response);
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(postedBody).toEqual({ athAUD: 200000, force: true });
      expect(result.athAUD).toBe(200000);
      expect(result.drawdownPercent).toBeCloseTo(50, 6);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("uses ATH_SEED_AUD when Convex is unavailable", async () => {
    process.env.ATH_SEED_AUD = "200000";
    delete process.env.CRON_SECRET;

    global.fetch = mock((url: string) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }
      return Promise.reject(new Error("unexpected request"));
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(result.athAUD).toBe(200000);
      expect(result.drawdownPercent).toBeCloseTo(50, 6);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("ignores an invalid ATH_SEED_AUD value", async () => {
    process.env.ATH_SEED_AUD = "not-a-number";
    delete process.env.CRON_SECRET;

    global.fetch = mock((url: string) => {
      const marketResponse = marketDataResponse(url);
      if (marketResponse) {
        return Promise.resolve(marketResponse);
      }
      return Promise.reject(new Error("unexpected request"));
    }) as unknown as typeof fetch;

    try {
      const result = await fetchMarketDataWithAth();

      expect(result.athAUD).toBe(HISTORICAL_HIGH);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
