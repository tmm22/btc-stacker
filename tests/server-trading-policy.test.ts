import { describe, expect, test } from "bun:test";
import {
  ABSOLUTE_MAX_STRATEGIES_PER_USER,
  deriveServerSchedule,
  decideScheduleTransition,
  frequencyToServerCronExpression,
  validateFinalOrderAmountAUD,
  validateOrderAmountAUD,
  validateSlippagePercent,
  validateStrategyCreation,
} from "../lib/server-trading-policy";

const NOW = Date.UTC(2026, 7, 9, 8, 0);

describe("server trading policy", () => {
  describe("order amount bounds", () => {
    const bounds = { minOrderAUD: 10, maxOrderAUD: 500 };

    test("accepts the inclusive positive finite minimum and maximum", () => {
      expect(validateOrderAmountAUD(10, bounds)).toEqual({ ok: true, value: 10 });
      expect(validateOrderAmountAUD(500, bounds)).toEqual({ ok: true, value: 500 });
    });

    test("rejects zero, negative, non-finite, below-minimum, and above-maximum values", () => {
      expect(validateOrderAmountAUD(0, bounds)).toMatchObject({
        ok: false,
        code: "order_amount_not_positive",
      });
      expect(validateOrderAmountAUD(-1, bounds).ok).toBe(false);
      expect(validateOrderAmountAUD(Number.NaN, bounds).ok).toBe(false);
      expect(validateOrderAmountAUD(Number.POSITIVE_INFINITY, bounds).ok).toBe(false);
      expect(validateOrderAmountAUD(9.99, bounds)).toMatchObject({
        ok: false,
        code: "order_amount_below_minimum",
      });
      expect(validateOrderAmountAUD(500.01, bounds)).toMatchObject({
        ok: false,
        code: "order_amount_above_maximum",
      });
    });

    test("fails closed on invalid server bounds", () => {
      expect(
        validateOrderAmountAUD(100, { minOrderAUD: 0, maxOrderAUD: 500 }).ok
      ).toBe(false);
      expect(
        validateOrderAmountAUD(100, { minOrderAUD: 500, maxOrderAUD: 10 }).ok
      ).toBe(false);
    });
  });

  describe("final computed order cap", () => {
    const bounds = { minOrderAUD: 10, maxFinalOrderAUD: 1_000 };

    test("checks the post-multiplier amount rather than only the base amount", () => {
      expect(validateOrderAmountAUD(400, { minOrderAUD: 10, maxOrderAUD: 500 }).ok).toBe(true);
      expect(validateFinalOrderAmountAUD(1_200, bounds)).toMatchObject({
        ok: false,
        code: "final_order_amount_above_cap",
      });
      expect(validateFinalOrderAmountAUD(1_000, bounds)).toEqual({
        ok: true,
        value: 1_000,
      });
    });

    test("also rejects non-positive, non-finite, and below-minimum computed amounts", () => {
      expect(validateFinalOrderAmountAUD(0, bounds).ok).toBe(false);
      expect(validateFinalOrderAmountAUD(Number.NaN, bounds).ok).toBe(false);
      expect(validateFinalOrderAmountAUD(9.99, bounds).ok).toBe(false);
    });
  });

  describe("slippage bound", () => {
    test("permits a configured maximum from 1% through 2% and treats it as inclusive", () => {
      expect(validateSlippagePercent(1, 1)).toEqual({ ok: true, value: 1 });
      expect(validateSlippagePercent(2, 2)).toEqual({ ok: true, value: 2 });
      expect(validateSlippagePercent(0, 1)).toEqual({ ok: true, value: 0 });
    });

    test("rejects requests above the configured maximum and policies outside 1–2%", () => {
      expect(validateSlippagePercent(1.01, 1)).toMatchObject({
        ok: false,
        code: "slippage_above_maximum",
      });
      expect(validateSlippagePercent(2.01, 2).ok).toBe(false);
      expect(validateSlippagePercent(1, 0.99).ok).toBe(false);
      expect(validateSlippagePercent(1, 2.01).ok).toBe(false);
      expect(validateSlippagePercent(-0.01, 1).ok).toBe(false);
      expect(validateSlippagePercent(Number.NaN, 1).ok).toBe(false);
    });
  });

  describe("frequency and server-derived schedules", () => {
    test("maps only allowlisted frequencies to canonical UTC cron expressions", () => {
      expect(frequencyToServerCronExpression("daily")).toEqual({
        ok: true,
        value: "0 9 * * *",
      });
      expect(frequencyToServerCronExpression("weekly")).toEqual({
        ok: true,
        value: "0 9 * * 1",
      });
      expect(frequencyToServerCronExpression("monthly")).toEqual({
        ok: true,
        value: "0 9 1 * *",
      });
    });

    test("rejects arbitrary frequencies and never accepts a client cron expression", () => {
      expect(deriveServerSchedule("hourly", NOW).ok).toBe(false);
      expect(deriveServerSchedule("*/1 * * * *", NOW).ok).toBe(false);
      expect(frequencyToServerCronExpression("hourly" as never).ok).toBe(false);
      expect(frequencyToServerCronExpression("daily", 24, 0).ok).toBe(false);
      expect(frequencyToServerCronExpression("daily", 9, 60).ok).toBe(false);
    });

    test("derives nextRun in UTC regardless of the host timezone", () => {
      expect(deriveServerSchedule("daily", NOW)).toEqual({
        ok: true,
        value: {
          frequency: "daily",
          cronExpression: "0 9 * * *",
          nextRun: Date.UTC(2026, 7, 9, 9, 0),
        },
      });
    });
  });

  describe("per-user strategy limits", () => {
    test("accepts one new allowlisted type below the configured user limit", () => {
      expect(validateStrategyCreation(["dca", "rsi"], "drawdown", 3)).toEqual({
        ok: true,
        value: "drawdown",
      });
    });

    test("rejects duplicate, unknown, corrupt-existing, and over-limit strategies", () => {
      expect(validateStrategyCreation(["dca"], "dca")).toMatchObject({
        ok: false,
        code: "strategy_type_already_exists",
      });
      expect(validateStrategyCreation([], "grid_trading").ok).toBe(false);
      expect(validateStrategyCreation(["unknown"], "dca").ok).toBe(false);
      expect(validateStrategyCreation(["dca", "dca"], "rsi").ok).toBe(false);
      expect(validateStrategyCreation(["dca", "rsi"], "drawdown", 2)).toMatchObject({
        ok: false,
        code: "strategy_limit_reached",
      });
      expect(
        validateStrategyCreation([], "dca", ABSOLUTE_MAX_STRATEGIES_PER_USER + 1).ok
      ).toBe(false);
    });
  });

  describe("schedule-preservation decisions", () => {
    const futureNextRun = NOW + 24 * 60 * 60 * 1_000;
    const current = {
      enabled: true,
      frequency: "daily" as const,
      cronExpression: "0 9 * * *",
      nextRun: futureNextRun,
    };

    test("config-only changes preserve every schedule field", () => {
      expect(
        decideScheduleTransition({
          current,
          requestedFrequency: "daily",
          requestedEnabled: true,
          now: NOW,
        })
      ).toEqual({
        ok: true,
        value: {
          action: "preserve",
          reason: "schedule_unchanged",
          enabled: true,
          frequency: "daily",
          cronExpression: "0 9 * * *",
          nextRun: futureNextRun,
        },
      });
    });

    test("an overdue unchanged job remains due instead of being pushed forward", () => {
      const overdueNextRun = NOW - 1;
      const result = decideScheduleTransition({
        current: { ...current, nextRun: overdueNextRun },
        requestedFrequency: "daily",
        requestedEnabled: true,
        now: NOW,
      });
      expect(result).toMatchObject({
        ok: true,
        value: { action: "preserve", nextRun: overdueNextRun },
      });
    });

    test("a non-canonical current cron fails closed instead of being preserved", () => {
      expect(
        decideScheduleTransition({
          current: { ...current, cronExpression: "*/1 * * * *" },
          requestedFrequency: "daily",
          requestedEnabled: true,
          now: NOW,
        })
      ).toEqual({ ok: false, code: "invalid_current_schedule" });
    });

    test("re-enabling derives a fresh server schedule", () => {
      const result = decideScheduleTransition({
        current: { ...current, enabled: false, nextRun: NOW - 1 },
        requestedFrequency: "daily",
        requestedEnabled: true,
        now: NOW,
      });
      expect(result).toEqual({
        ok: true,
        value: {
          action: "derive",
          reason: "re_enabled",
          enabled: true,
          frequency: "daily",
          cronExpression: "0 9 * * *",
          nextRun: Date.UTC(2026, 7, 9, 9, 0),
        },
      });
    });

    test("a frequency change derives a fresh server schedule", () => {
      const result = decideScheduleTransition({
        current,
        requestedFrequency: "monthly",
        requestedEnabled: true,
        now: NOW,
      });
      expect(result).toEqual({
        ok: true,
        value: {
          action: "derive",
          reason: "frequency_changed",
          enabled: true,
          frequency: "monthly",
          cronExpression: "0 9 1 * *",
          nextRun: Date.UTC(2026, 8, 1, 9, 0),
        },
      });
    });

    test("disabling preserves nextRun while preventing execution", () => {
      expect(
        decideScheduleTransition({
          current,
          requestedFrequency: "daily",
          requestedEnabled: false,
          now: NOW,
        })
      ).toMatchObject({
        ok: true,
        value: {
          action: "preserve",
          reason: "schedule_unchanged",
          enabled: false,
          nextRun: futureNextRun,
        },
      });
    });
  });
});
