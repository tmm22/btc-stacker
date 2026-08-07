import { describe, test, expect } from "bun:test";
import { executeStrategy, combineStrategies } from "../lib/strategies";
import type { MarketData } from "../lib/market-data";

describe("Strategy Orchestrator", () => {
  const mockMarketData: MarketData = {
    price: 100000,
    ma200: 110000,
    rsi14: 35,
    vol30: 0.7,
    high365: 200000,
    athAUD: 200000,
    drawdownPercent: 50,
    timestamp: Date.now(),
  };

  describe("executeStrategy", () => {
    test("executes DCA strategy", () => {
      const result = executeStrategy(
        "dca",
        { amountAUD: 100, frequency: "weekly" },
        mockMarketData
      );

      expect(result.strategyType).toBe("dca");
      expect(result.amountAUD).toBe(100);
      expect(result.shouldBuy).toBe(true);
    });

    test("executes moving_average strategy with price below MA", () => {
      const result = executeStrategy(
        "moving_average",
        { baseAmountAUD: 100, multiplierBelow200MA: 2 },
        mockMarketData
      );

      expect(result.strategyType).toBe("moving_average");
      expect(result.amountAUD).toBe(200);
      expect(result.shouldBuy).toBe(true);
    });

    test("executes RSI strategy with oversold condition", () => {
      const result = executeStrategy(
        "rsi",
        {
          baseAmountAUD: 100,
          rsiThresholds: { below30: 2, below40: 1.5, below50: 1.2 },
        },
        mockMarketData
      );

      expect(result.strategyType).toBe("rsi");
      expect(result.amountAUD).toBe(150);
      expect(result.shouldBuy).toBe(true);
    });

    test("executes drawdown strategy below all-time high", () => {
      const result = executeStrategy(
        "drawdown",
        {
          baseAmountAUD: 100,
          drawdownTiers: { down15: 1.5, down30: 2, down50: 3, down70: 4 },
        },
        mockMarketData
      );

      expect(result.strategyType).toBe("drawdown");
      expect(result.amountAUD).toBe(300);
      expect(result.shouldBuy).toBe(true);
    });

    test("drawdown applies 1x for tiers that are not set", () => {
      const result = executeStrategy(
        "drawdown",
        { baseAmountAUD: 100, drawdownTiers: { down70: 4 } },
        mockMarketData
      );

      expect(result.amountAUD).toBe(100);
      expect(result.reason).toContain("all-time high");
    });

    test("skips drawdown rather than buying blind when the ATH is unavailable", () => {
      const result = executeStrategy("drawdown", { baseAmountAUD: 100 }, {
        ...mockMarketData,
        athAUD: null,
        drawdownPercent: null,
      });

      expect(result.amountAUD).toBe(0);
      expect(result.shouldBuy).toBe(false);
      expect(result.degraded).toBe(true);
      expect(result.reason).toContain("All-time high is unavailable");
      expect(result.marketData.drawdownPercent).toBeNull();
    });

    test("executes volatility strategy in a turbulent market", () => {
      const result = executeStrategy(
        "volatility",
        { baseAmountAUD: 100, volTiers: { above60: 1.5, above80: 2 } },
        mockMarketData
      );

      expect(result.strategyType).toBe("volatility");
      expect(result.amountAUD).toBe(150);
      expect(result.shouldBuy).toBe(true);
    });

    test("volatility applies 1x for tiers that are not set", () => {
      const result = executeStrategy(
        "volatility",
        { baseAmountAUD: 100 },
        mockMarketData
      );

      expect(result.amountAUD).toBe(100);
      expect(result.reason).toContain("volatility");
    });

    test("skips volatility rather than buying blind when volatility is unavailable", () => {
      const result = executeStrategy("volatility", { baseAmountAUD: 100 }, {
        ...mockMarketData,
        vol30: null,
      });

      expect(result.amountAUD).toBe(0);
      expect(result.shouldBuy).toBe(false);
      expect(result.degraded).toBe(true);
      expect(result.marketData.vol30).toBeNull();
    });

    test("skips the indicator strategies and keeps DCA when market history is degraded", () => {
      const degraded: MarketData = {
        ...mockMarketData,
        ma200: null,
        rsi14: null,
        vol30: null,
        high365: null,
        athAUD: null,
        drawdownPercent: null,
        degradedReason: "Price history unavailable: Rate limit exceeded",
      };

      for (const type of ["moving_average", "rsi", "volatility", "drawdown"] as const) {
        const result = executeStrategy(type, { baseAmountAUD: 100 }, degraded);

        expect(result.shouldBuy).toBe(false);
        expect(result.amountAUD).toBe(0);
        expect(result.degraded).toBe(true);
        expect(result.reason).toContain("Rate limit exceeded");
      }

      const dca = executeStrategy("dca", { amountAUD: 100, frequency: "weekly" }, degraded);

      expect(dca.shouldBuy).toBe(true);
      expect(dca.amountAUD).toBe(100);
      expect(dca.degraded).toBeUndefined();
    });

    test("includes market data in result", () => {
      const result = executeStrategy(
        "dca",
        { amountAUD: 100 },
        mockMarketData
      );

      expect(result.marketData.price).toBe(100000);
      expect(result.marketData.ma200).toBe(110000);
      expect(result.marketData.rsi14).toBe(35);
      expect(result.marketData.vol30).toBe(0.7);
      expect(result.marketData.drawdownPercent).toBe(50);
    });

    test("throws on unknown strategy", () => {
      expect(() =>
        executeStrategy(
          "unknown" as never,
          {},
          mockMarketData
        )
      ).toThrow("Unknown strategy type");
    });
  });

  describe("combineStrategies", () => {
    test("combines strategies with equal weights", () => {
      const result = combineStrategies(
        [
          { type: "dca", config: { amountAUD: 100 }, weight: 1 },
          { type: "dca", config: { amountAUD: 200 }, weight: 1 },
        ],
        mockMarketData
      );

      expect(result.amountAUD).toBe(150);
    });

    test("combines strategies with different weights", () => {
      const result = combineStrategies(
        [
          { type: "dca", config: { amountAUD: 100 }, weight: 1 },
          { type: "dca", config: { amountAUD: 200 }, weight: 3 },
        ],
        mockMarketData
      );

      expect(result.amountAUD).toBe(175);
    });

    test("combines different strategy types", () => {
      const result = combineStrategies(
        [
          { type: "dca", config: { amountAUD: 100 }, weight: 1 },
          {
            type: "moving_average",
            config: { baseAmountAUD: 100, multiplierBelow200MA: 2 },
            weight: 1,
          },
        ],
        mockMarketData
      );

      expect(result.amountAUD).toBe(150);
      expect(result.reason).toContain("dca");
      expect(result.reason).toContain("moving_average");
    });
  });
});
