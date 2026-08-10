import { CronExpressionParser } from "cron-parser";

export const ALLOWED_TRADING_FREQUENCIES = [
  "daily",
  "weekly",
  "monthly",
] as const;

export const ALLOWED_STRATEGY_TYPES = [
  "dca",
  "value_averaging",
  "moving_average",
  "rsi",
  "drawdown",
  "volatility",
] as const;

export const MIN_CONFIGURABLE_MAX_SLIPPAGE_PERCENT = 1;
export const ABSOLUTE_MAX_SLIPPAGE_PERCENT = 2;
export const ABSOLUTE_MAX_STRATEGIES_PER_USER =
  ALLOWED_STRATEGY_TYPES.length;

export type TradingFrequency =
  (typeof ALLOWED_TRADING_FREQUENCIES)[number];
export type TradingStrategyType = (typeof ALLOWED_STRATEGY_TYPES)[number];

export type PolicyResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string };

export interface OrderAmountBounds {
  minOrderAUD: number;
  maxOrderAUD: number;
}

export interface FinalOrderAmountBounds {
  minOrderAUD: number;
  maxFinalOrderAUD: number;
}

export interface ServerSchedule {
  frequency: TradingFrequency;
  cronExpression: string;
  nextRun: number;
}

export interface ExistingSchedule extends ServerSchedule {
  enabled: boolean;
}

export type ScheduleDecision =
  | {
      action: "preserve";
      reason: "schedule_unchanged" | "disabled";
      enabled: boolean;
      frequency: TradingFrequency;
      cronExpression: string;
      nextRun: number;
    }
  | {
      action: "derive";
      reason: "new_schedule" | "frequency_changed" | "re_enabled";
      enabled: boolean;
      frequency: TradingFrequency;
      cronExpression: string;
      nextRun: number;
    };

function accepted<T>(value: T): PolicyResult<T> {
  return { ok: true, value };
}

function rejected(code: string): PolicyResult<never> {
  return { ok: false, code };
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function validateAmountBounds(minimum: number, maximum: number): boolean {
  return (
    isPositiveFinite(minimum) &&
    isPositiveFinite(maximum) &&
    maximum >= minimum
  );
}

export function validateOrderAmountAUD(
  amountAUD: number,
  bounds: OrderAmountBounds
): PolicyResult<number> {
  if (!validateAmountBounds(bounds.minOrderAUD, bounds.maxOrderAUD)) {
    return rejected("invalid_order_bounds");
  }
  if (!Number.isFinite(amountAUD)) {
    return rejected("order_amount_not_finite");
  }
  if (amountAUD <= 0) {
    return rejected("order_amount_not_positive");
  }
  if (amountAUD < bounds.minOrderAUD) {
    return rejected("order_amount_below_minimum");
  }
  if (amountAUD > bounds.maxOrderAUD) {
    return rejected("order_amount_above_maximum");
  }
  return accepted(amountAUD);
}

// Strategy multipliers are applied before this check. Validating only the base
// amount would let a drawdown/volatility tier exceed the server's spending cap.
export function validateFinalOrderAmountAUD(
  computedAmountAUD: number,
  bounds: FinalOrderAmountBounds
): PolicyResult<number> {
  if (!validateAmountBounds(bounds.minOrderAUD, bounds.maxFinalOrderAUD)) {
    return rejected("invalid_final_order_bounds");
  }
  if (!Number.isFinite(computedAmountAUD)) {
    return rejected("final_order_amount_not_finite");
  }
  if (computedAmountAUD <= 0) {
    return rejected("final_order_amount_not_positive");
  }
  if (computedAmountAUD < bounds.minOrderAUD) {
    return rejected("final_order_amount_below_minimum");
  }
  if (computedAmountAUD > bounds.maxFinalOrderAUD) {
    return rejected("final_order_amount_above_cap");
  }
  return accepted(computedAmountAUD);
}

export function validateSlippagePercent(
  slippagePercent: number,
  configuredMaximumPercent: number
): PolicyResult<number> {
  if (
    !Number.isFinite(configuredMaximumPercent) ||
    configuredMaximumPercent < MIN_CONFIGURABLE_MAX_SLIPPAGE_PERCENT ||
    configuredMaximumPercent > ABSOLUTE_MAX_SLIPPAGE_PERCENT
  ) {
    return rejected("invalid_slippage_policy");
  }
  if (!Number.isFinite(slippagePercent)) {
    return rejected("slippage_not_finite");
  }
  if (slippagePercent < 0) {
    return rejected("slippage_negative");
  }
  if (slippagePercent > configuredMaximumPercent) {
    return rejected("slippage_above_maximum");
  }
  return accepted(slippagePercent);
}

export function parseTradingFrequency(
  value: unknown
): PolicyResult<TradingFrequency> {
  if (
    typeof value !== "string" ||
    !ALLOWED_TRADING_FREQUENCIES.includes(value as TradingFrequency)
  ) {
    return rejected("frequency_not_allowed");
  }
  return accepted(value as TradingFrequency);
}

export function frequencyToServerCronExpression(
  frequency: TradingFrequency,
  hourUTC = 9,
  minuteUTC = 0
): PolicyResult<string> {
  if (
    !Number.isInteger(hourUTC) ||
    hourUTC < 0 ||
    hourUTC > 23 ||
    !Number.isInteger(minuteUTC) ||
    minuteUTC < 0 ||
    minuteUTC > 59
  ) {
    return rejected("invalid_execution_time");
  }

  switch (frequency) {
    case "daily":
      return accepted(`${minuteUTC} ${hourUTC} * * *`);
    case "weekly":
      return accepted(`${minuteUTC} ${hourUTC} * * 1`);
    case "monthly":
      return accepted(`${minuteUTC} ${hourUTC} 1 * *`);
    default:
      return rejected("frequency_not_allowed");
  }
}

export function deriveServerSchedule(
  frequencyInput: unknown,
  from: number,
  executionTime: { hourUTC?: number; minuteUTC?: number } = {}
): PolicyResult<ServerSchedule> {
  if (!Number.isFinite(from)) {
    return rejected("schedule_time_not_finite");
  }

  const frequency = parseTradingFrequency(frequencyInput);
  if (!frequency.ok) return frequency;

  const cronExpression = frequencyToServerCronExpression(
    frequency.value,
    executionTime.hourUTC,
    executionTime.minuteUTC
  );
  if (!cronExpression.ok) return cronExpression;

  try {
    const nextRun = CronExpressionParser.parse(cronExpression.value, {
      currentDate: new Date(from),
      tz: "UTC",
    })
      .next()
      .getTime();
    if (!Number.isFinite(nextRun) || nextRun <= from) {
      return rejected("invalid_derived_next_run");
    }
    return accepted({
      frequency: frequency.value,
      cronExpression: cronExpression.value,
      nextRun,
    });
  } catch {
    return rejected("invalid_derived_schedule");
  }
}

export function validateStrategyCreation(
  existingTypeInputs: readonly unknown[],
  requestedTypeInput: unknown,
  maxStrategiesPerUser: number = ABSOLUTE_MAX_STRATEGIES_PER_USER
): PolicyResult<TradingStrategyType> {
  if (
    !Number.isInteger(maxStrategiesPerUser) ||
    maxStrategiesPerUser <= 0 ||
    maxStrategiesPerUser > ABSOLUTE_MAX_STRATEGIES_PER_USER
  ) {
    return rejected("invalid_strategy_limit");
  }

  const existingTypes: TradingStrategyType[] = [];
  for (const value of existingTypeInputs) {
    if (
      typeof value !== "string" ||
      !ALLOWED_STRATEGY_TYPES.includes(value as TradingStrategyType)
    ) {
      return rejected("existing_strategy_type_not_allowed");
    }
    existingTypes.push(value as TradingStrategyType);
  }

  if (new Set(existingTypes).size !== existingTypes.length) {
    return rejected("duplicate_existing_strategy_type");
  }
  if (
    typeof requestedTypeInput !== "string" ||
    !ALLOWED_STRATEGY_TYPES.includes(requestedTypeInput as TradingStrategyType)
  ) {
    return rejected("strategy_type_not_allowed");
  }
  if (existingTypes.includes(requestedTypeInput as TradingStrategyType)) {
    return rejected("strategy_type_already_exists");
  }
  if (existingTypes.length >= maxStrategiesPerUser) {
    return rejected("strategy_limit_reached");
  }

  return accepted(requestedTypeInput as TradingStrategyType);
}

export function decideScheduleTransition(args: {
  current: ExistingSchedule | null;
  requestedFrequency: unknown;
  requestedEnabled: boolean;
  now: number;
  executionTime?: { hourUTC?: number; minuteUTC?: number };
}): PolicyResult<ScheduleDecision> {
  if (typeof args.requestedEnabled !== "boolean") {
    return rejected("enabled_must_be_boolean");
  }
  const requestedFrequency = parseTradingFrequency(args.requestedFrequency);
  if (!requestedFrequency.ok) return requestedFrequency;

  if (args.current === null) {
    const derived = deriveServerSchedule(
      requestedFrequency.value,
      args.now,
      args.executionTime
    );
    if (!derived.ok) return derived;
    return accepted({
      action: "derive",
      reason: "new_schedule",
      enabled: args.requestedEnabled,
      ...derived.value,
    });
  }

  const currentFrequency = parseTradingFrequency(args.current.frequency);
  const canonicalCurrentCron = currentFrequency.ok
    ? frequencyToServerCronExpression(
        currentFrequency.value,
        args.executionTime?.hourUTC,
        args.executionTime?.minuteUTC
      )
    : currentFrequency;
  if (
    !currentFrequency.ok ||
    !canonicalCurrentCron.ok ||
    !Number.isFinite(args.current.nextRun) ||
    typeof args.current.cronExpression !== "string" ||
    args.current.cronExpression !== canonicalCurrentCron.value
  ) {
    return rejected("invalid_current_schedule");
  }

  const frequencyChanged =
    currentFrequency.value !== requestedFrequency.value;
  const reEnabled = !args.current.enabled && args.requestedEnabled;
  if (frequencyChanged || reEnabled) {
    const derived = deriveServerSchedule(
      requestedFrequency.value,
      args.now,
      args.executionTime
    );
    if (!derived.ok) return derived;
    return accepted({
      action: "derive",
      reason: frequencyChanged ? "frequency_changed" : "re_enabled",
      enabled: args.requestedEnabled,
      ...derived.value,
    });
  }

  return accepted({
    action: "preserve",
    reason: args.current.enabled ? "schedule_unchanged" : "disabled",
    enabled: args.requestedEnabled,
    frequency: currentFrequency.value,
    cronExpression: args.current.cronExpression,
    nextRun: args.current.nextRun,
  });
}
