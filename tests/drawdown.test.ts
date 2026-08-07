import { describe, test, expect } from "bun:test";
import {
  calculateDrawdownStrategy,
  getDefaultDrawdownTiers,
} from "../lib/strategies/drawdown";

describe("Drawdown Strategy", () => {
  describe("calculateDrawdownStrategy", () => {
    const defaultConfig = {
      baseAmountAUD: 100,
      drawdownTiers: getDefaultDrawdownTiers(),
    };

    test("uses base amount when price is at all-time high", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 100000, 100000);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.drawdownPercent).toBe(0);
      expect(result.reason).toContain("base amount");
    });

    test("uses base amount for a shallow drawdown", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 90000, 100000);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.drawdownPercent).toBeCloseTo(10, 10);
    });

    test("applies 1.5x multiplier at exactly 15% drawdown", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 85000, 100000);

      expect(result.amountAUD).toBe(150);
      expect(result.multiplierApplied).toBe(1.5);
      expect(result.drawdownPercent).toBeCloseTo(15, 10);
      expect(result.reason).toContain("BELOW");
    });

    test("applies 2x multiplier at exactly 30% drawdown", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 70000, 100000);

      expect(result.amountAUD).toBe(200);
      expect(result.multiplierApplied).toBe(2);
      expect(result.drawdownPercent).toBeCloseTo(30, 10);
    });

    test("applies 3x multiplier at exactly 50% drawdown", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 50000, 100000);

      expect(result.amountAUD).toBe(300);
      expect(result.multiplierApplied).toBe(3);
      expect(result.drawdownPercent).toBeCloseTo(50, 10);
    });

    test("applies 4x multiplier at exactly 70% drawdown", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 30000, 100000);

      expect(result.amountAUD).toBe(400);
      expect(result.multiplierApplied).toBe(4);
      expect(result.drawdownPercent).toBeCloseTo(70, 10);
    });

    test("applies deepest tier below 70% drawdown", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 10000, 100000);

      expect(result.amountAUD).toBe(400);
      expect(result.multiplierApplied).toBe(4);
    });

    test("uses lower tier just under a boundary", () => {
      expect(
        calculateDrawdownStrategy(defaultConfig, 85100, 100000).multiplierApplied
      ).toBe(1);
      expect(
        calculateDrawdownStrategy(defaultConfig, 70100, 100000).multiplierApplied
      ).toBe(1.5);
      expect(
        calculateDrawdownStrategy(defaultConfig, 50100, 100000).multiplierApplied
      ).toBe(2);
      expect(
        calculateDrawdownStrategy(defaultConfig, 30100, 100000).multiplierApplied
      ).toBe(3);
    });

    test("handles null ATH gracefully", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 50000, null);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.drawdownPercent).toBeNull();
      expect(result.reason).toContain("All-time high not available");
    });

    test("handles zero ATH gracefully", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 50000, 0);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.drawdownPercent).toBeNull();
      expect(result.reason).toContain("All-time high not available");
    });

    test("handles negative ATH gracefully", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 50000, -100);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.drawdownPercent).toBeNull();
    });

    test("uses base amount when price is above ATH", () => {
      const result = calculateDrawdownStrategy(defaultConfig, 120000, 100000);

      expect(result.amountAUD).toBe(100);
      expect(result.multiplierApplied).toBe(1);
      expect(result.drawdownPercent).toBeCloseTo(-20, 10);
    });

    test("applies custom tiers and base amount", () => {
      const customConfig = {
        baseAmountAUD: 50,
        drawdownTiers: { down15: 2, down30: 3, down50: 5, down70: 10 },
      };

      const result = calculateDrawdownStrategy(customConfig, 65000, 100000);
      expect(result.amountAUD).toBe(150);
      expect(result.multiplierApplied).toBe(3);
    });
  });

  describe("getDefaultDrawdownTiers", () => {
    test("returns correct default values", () => {
      const tiers = getDefaultDrawdownTiers();

      expect(tiers.down15).toBe(1.5);
      expect(tiers.down30).toBe(2);
      expect(tiers.down50).toBe(3);
      expect(tiers.down70).toBe(4);
    });
  });
});
