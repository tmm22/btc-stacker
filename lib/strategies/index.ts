import { calculateDCAAmount, DCAConfig } from "./dca";
import {
  calculateValueAveraging,
  ValueAveragingConfig,
  calculateTargetPortfolioValue,
  calculatePeriodsSinceStart,
} from "./value-averaging";
import { calculateMovingAverageStrategy, MovingAverageConfig } from "./moving-average";
import { calculateRSIStrategy, RSIConfig } from "./rsi";
import { calculateDrawdownStrategy, DrawdownConfig } from "./drawdown";
import { calculateVolatilityStrategy, VolatilityConfig } from "./volatility";
import { MarketData } from "../market-data";

export type StrategyType =
  | "dca"
  | "value_averaging"
  | "moving_average"
  | "rsi"
  | "drawdown"
  | "volatility";

export interface StrategyConfig {
  amountAUD?: number;
  frequency?: "daily" | "weekly" | "monthly";
  targetGrowthAUD?: number;
  baseAmountAUD?: number;
  multiplierBelow200MA?: number;
  rsiThresholds?: {
    below30?: number;
    below40?: number;
    below50?: number;
  };
  drawdownTiers?: {
    down15?: number;
    down30?: number;
    down50?: number;
    down70?: number;
  };
  volTiers?: {
    above60?: number;
    above80?: number;
  };
}

export interface StrategyExecutionResult {
  strategyType: StrategyType;
  amountAUD: number;
  shouldBuy: boolean;
  // True when the strategy could not be evaluated because its driving indicator was
  // unavailable. The caller reports this rather than treating it as a clean skip.
  degraded?: boolean;
  reason: string;
  marketData: {
    price: number;
    ma200: number | null;
    rsi14: number | null;
    vol30: number | null;
    drawdownPercent: number | null;
  };
}

export interface PortfolioContext {
  currentBTCBalance: number;
  totalInvestedAUD: number;
  startDate: Date;
}

// Must match the fallback the sync route uses to build the cron expression, so the
// cadence a strategy is scheduled at is the cadence it is computed at.
const DEFAULT_FREQUENCY = "daily" as const;

const amountLabels: Record<StrategyType, string> = {
  dca: "Purchase amount",
  value_averaging: "Target growth per period",
  moving_average: "Base amount",
  rsi: "Base amount",
  drawdown: "Base amount",
  volatility: "Base amount",
};

// The configured amount is the only thing that authorises spending, so an absent one
// is never replaced by a default: the UI omits the key entirely when the field is
// cleared, and defaulting here would buy money the user did not ask to spend.
function configuredAmount(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

// An unset multiplier means "no amplification" rather than a default that spends more.
function configuredMultiplier(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
}

function computeStrategy(
  strategyType: StrategyType,
  config: StrategyConfig,
  marketData: MarketData,
  portfolioContext?: PortfolioContext
): StrategyExecutionResult {
  const baseResult = {
    strategyType,
    shouldBuy: true,
    marketData: {
      price: marketData.price,
      ma200: marketData.ma200,
      rsi14: marketData.rsi14,
      vol30: marketData.vol30 ?? null,
      drawdownPercent: marketData.drawdownPercent ?? null,
    },
  };

  const unsetAmount: StrategyExecutionResult = {
    ...baseResult,
    amountAUD: 0,
    shouldBuy: false,
    reason: `${amountLabels[strategyType]} is not set - nothing to buy.`,
  };

  // The multipliers are the whole point of an indicator strategy. Without the indicator
  // the base amount would be spent blind, so the run is skipped and reported instead.
  const unavailableIndicator = (indicator: string): StrategyExecutionResult => ({
    ...baseResult,
    amountAUD: 0,
    shouldBuy: false,
    degraded: true,
    reason: marketData.degradedReason
      ? `${indicator} is unavailable - skipping instead of buying without it. ${marketData.degradedReason}`
      : `${indicator} is unavailable - skipping instead of buying without it.`,
  });

  switch (strategyType) {
    case "dca": {
      const amountAUD = configuredAmount(config.amountAUD);
      if (amountAUD === null) {
        return unsetAmount;
      }

      const dcaConfig: DCAConfig = {
        amountAUD,
        frequency: config.frequency ?? DEFAULT_FREQUENCY,
      };
      const result = calculateDCAAmount(dcaConfig);
      return {
        ...baseResult,
        amountAUD: result.amountAUD,
        reason: result.reason,
      };
    }

    case "value_averaging": {
      const targetGrowthAUD = configuredAmount(config.targetGrowthAUD);
      if (targetGrowthAUD === null) {
        return unsetAmount;
      }

      if (!portfolioContext) {
        return {
          ...baseResult,
          amountAUD: targetGrowthAUD,
          shouldBuy: true,
          reason: "No portfolio context available. Using target growth as purchase amount.",
        };
      }

      const vaConfig: ValueAveragingConfig = {
        targetGrowthAUD,
        frequency: config.frequency ?? DEFAULT_FREQUENCY,
      };

      const periods = calculatePeriodsSinceStart(
        portfolioContext.startDate,
        vaConfig.frequency
      );
      const targetValue = calculateTargetPortfolioValue(
        portfolioContext.totalInvestedAUD,
        vaConfig.targetGrowthAUD,
        periods
      );
      const currentValue = portfolioContext.currentBTCBalance * marketData.price;

      const result = calculateValueAveraging(vaConfig, currentValue, targetValue);
      return {
        ...baseResult,
        amountAUD: result.amountAUD,
        shouldBuy: result.shouldBuy,
        reason: result.reason,
      };
    }

    case "moving_average": {
      const baseAmountAUD = configuredAmount(config.baseAmountAUD);
      if (baseAmountAUD === null) {
        return unsetAmount;
      }

      if (marketData.ma200 === null) {
        return unavailableIndicator("200-day moving average");
      }

      const maConfig: MovingAverageConfig = {
        baseAmountAUD,
        multiplierBelow200MA: configuredMultiplier(config.multiplierBelow200MA),
      };
      const result = calculateMovingAverageStrategy(
        maConfig,
        marketData.price,
        marketData.ma200
      );
      return {
        ...baseResult,
        amountAUD: result.amountAUD,
        reason: result.reason,
      };
    }

    case "rsi": {
      const baseAmountAUD = configuredAmount(config.baseAmountAUD);
      if (baseAmountAUD === null) {
        return unsetAmount;
      }

      if (marketData.rsi14 === null) {
        return unavailableIndicator("RSI");
      }

      const rsiConfig: RSIConfig = {
        baseAmountAUD,
        rsiThresholds: {
          below30: configuredMultiplier(config.rsiThresholds?.below30),
          below40: configuredMultiplier(config.rsiThresholds?.below40),
          below50: configuredMultiplier(config.rsiThresholds?.below50),
        },
      };
      const result = calculateRSIStrategy(rsiConfig, marketData.rsi14);
      return {
        ...baseResult,
        amountAUD: result.amountAUD,
        reason: result.reason,
      };
    }

    case "drawdown": {
      const baseAmountAUD = configuredAmount(config.baseAmountAUD);
      if (baseAmountAUD === null) {
        return unsetAmount;
      }

      if ((marketData.athAUD ?? null) === null) {
        return unavailableIndicator("All-time high");
      }

      const drawdownConfig: DrawdownConfig = {
        baseAmountAUD,
        drawdownTiers: {
          down15: configuredMultiplier(config.drawdownTiers?.down15),
          down30: configuredMultiplier(config.drawdownTiers?.down30),
          down50: configuredMultiplier(config.drawdownTiers?.down50),
          down70: configuredMultiplier(config.drawdownTiers?.down70),
        },
      };
      const result = calculateDrawdownStrategy(
        drawdownConfig,
        marketData.price,
        marketData.athAUD ?? null
      );
      return {
        ...baseResult,
        amountAUD: result.amountAUD,
        reason: result.reason,
      };
    }

    case "volatility": {
      const baseAmountAUD = configuredAmount(config.baseAmountAUD);
      if (baseAmountAUD === null) {
        return unsetAmount;
      }

      if ((marketData.vol30 ?? null) === null) {
        return unavailableIndicator("30-day volatility");
      }

      const volConfig: VolatilityConfig = {
        baseAmountAUD,
        volTiers: {
          above60: configuredMultiplier(config.volTiers?.above60),
          above80: configuredMultiplier(config.volTiers?.above80),
        },
      };
      const result = calculateVolatilityStrategy(
        volConfig,
        marketData.vol30 ?? null
      );
      return {
        ...baseResult,
        amountAUD: result.amountAUD,
        reason: result.reason,
      };
    }

    default:
      throw new Error(`Unknown strategy type: ${strategyType}`);
  }
}

export function executeStrategy(
  strategyType: StrategyType,
  config: StrategyConfig,
  marketData: MarketData,
  portfolioContext?: PortfolioContext
): StrategyExecutionResult {
  const result = computeStrategy(strategyType, config, marketData, portfolioContext);

  if (!result.shouldBuy) {
    return result;
  }

  if (!Number.isFinite(result.amountAUD) || result.amountAUD <= 0) {
    return {
      ...result,
      amountAUD: 0,
      shouldBuy: false,
      reason: `Configured purchase amount is $0.00 AUD - nothing to buy. (${result.reason})`,
    };
  }

  return result;
}

export function combineStrategies(
  strategies: { type: StrategyType; config: StrategyConfig; weight: number }[],
  marketData: MarketData,
  portfolioContext?: PortfolioContext
): StrategyExecutionResult {
  const results = strategies.map((s) => ({
    result: executeStrategy(s.type, s.config, marketData, portfolioContext),
    weight: s.weight,
  }));

  const totalWeight = strategies.reduce((sum, s) => sum + s.weight, 0);
  const weightedAmount = results.reduce(
    (sum, { result, weight }) => sum + result.amountAUD * (weight / totalWeight),
    0
  );

  const reasons = results.map(
    ({ result, weight }) =>
      `[${result.strategyType} ${((weight / totalWeight) * 100).toFixed(0)}%] ${result.reason}`
  );

  return {
    strategyType: "dca",
    amountAUD: weightedAmount,
    shouldBuy: weightedAmount > 0,
    reason: reasons.join("\n"),
    marketData: {
      price: marketData.price,
      ma200: marketData.ma200,
      rsi14: marketData.rsi14,
      vol30: marketData.vol30 ?? null,
      drawdownPercent: marketData.drawdownPercent ?? null,
    },
  };
}

export type { DCAConfig } from "./dca";
export type { ValueAveragingConfig } from "./value-averaging";
export type { MovingAverageConfig } from "./moving-average";
export type { RSIConfig } from "./rsi";
export type { DrawdownConfig } from "./drawdown";
export type { VolatilityConfig } from "./volatility";
export { getDefaultRSIThresholds } from "./rsi";
export { getDefaultDrawdownTiers } from "./drawdown";
export { getDefaultVolTiers } from "./volatility";
