import { describe, test, expect } from "bun:test";
import {
  calculateVolatilityStrategy,
  getDefaultVolTiers,
} from "../lib/strategies/volatility";

describe("Volatility Strategy", () => {
  describe("calculateVolatilityStrategy", () => {
    const defaultConfig = {
      baseAmountAUD: 100,
      volTiers: getDefaultVolTiers(),
    };

    test("uses base amount when volatility is low", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.35);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.currentVol).toBe(0.35);
      expect(result.reason).toContain("35%");
    });

    test("applies 1.5x multiplier at exactly 0.6 volatility", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.6);

      expect(result.amountAUD).toBe(150);
      expect(result.multiplierApplied).toBe(1.5);
      expect(result.reason).toContain("60%");
    });

    test("applies 1.5x multiplier between 0.6 and 0.8", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.72);

      expect(result.amountAUD).toBe(150);
      expect(result.multiplierApplied).toBe(1.5);
      expect(result.reason).toContain("72%");
    });

    test("applies 2x multiplier at exactly 0.8 volatility", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.8);

      expect(result.amountAUD).toBe(200);
      expect(result.multiplierApplied).toBe(2);
      expect(result.reason).toContain("80%");
    });

    test("applies 2x multiplier above 0.8 volatility", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 1.25);

      expect(result.amountAUD).toBe(200);
      expect(result.multiplierApplied).toBe(2);
    });

    test("uses base amount just under the 0.6 boundary", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.59);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
    });

    test("applies 1.5x multiplier just under the 0.8 boundary", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.79);

      expect(result.multiplierApplied).toBe(1.5);
    });

    test("handles null volatility gracefully", () => {
      const result = calculateVolatilityStrategy(defaultConfig, null);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.currentVol).toBeNull();
      expect(result.reason).toContain("Volatility not available");
    });

    test("handles zero volatility", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.currentVol).toBe(0);
    });

    test("applies custom tiers and base amount", () => {
      const customConfig = {
        baseAmountAUD: 50,
        volTiers: { above60: 2, above80: 4 },
      };

      const result = calculateVolatilityStrategy(customConfig, 0.9);
      expect(result.amountAUD).toBe(200);
      expect(result.multiplierApplied).toBe(4);
    });

    test("correctly reports current volatility", () => {
      const result = calculateVolatilityStrategy(defaultConfig, 0.645);
      expect(result.currentVol).toBe(0.645);
    });
  });

  describe("getDefaultVolTiers", () => {
    test("returns correct default values", () => {
      const tiers = getDefaultVolTiers();

      expect(tiers.above60).toBe(1.5);
      expect(tiers.above80).toBe(2);
    });
  });
});
