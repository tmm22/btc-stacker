export interface DrawdownConfig {
  baseAmountAUD: number;
  drawdownTiers: {
    down15: number;
    down30: number;
    down50: number;
    down70: number;
  };
}

export interface DrawdownResult {
  amountAUD: number;
  reason: string;
  multiplierApplied: number;
  drawdownPercent: number | null;
}

export function calculateDrawdownStrategy(
  config: DrawdownConfig,
  currentPrice: number,
  athAUD: number | null
): DrawdownResult {
  if (athAUD === null || athAUD <= 0) {
    return {
      amountAUD: config.baseAmountAUD,
      multiplierApplied: 1,
      drawdownPercent: null,
      reason: `All-time high not available. Using base amount: $${config.baseAmountAUD.toFixed(2)} AUD`,
    };
  }

  const drawdownPercent = (1 - currentPrice / athAUD) * 100;

  let multiplier: number;

  if (drawdownPercent >= 70) {
    multiplier = config.drawdownTiers.down70;
  } else if (drawdownPercent >= 50) {
    multiplier = config.drawdownTiers.down50;
  } else if (drawdownPercent >= 30) {
    multiplier = config.drawdownTiers.down30;
  } else if (drawdownPercent >= 15) {
    multiplier = config.drawdownTiers.down15;
  } else {
    multiplier = 1;
  }

  const amountAUD = config.baseAmountAUD * multiplier;

  if (multiplier === 1) {
    return {
      amountAUD,
      multiplierApplied: 1,
      drawdownPercent,
      reason: `Price ($${currentPrice.toFixed(0)}) is ${Math.max(drawdownPercent, 0).toFixed(1)}% below all-time high ($${athAUD.toFixed(0)}). Buying base amount: $${amountAUD.toFixed(2)} AUD`,
    };
  }

  return {
    amountAUD,
    multiplierApplied: multiplier,
    drawdownPercent,
    reason: `Price ($${currentPrice.toFixed(0)}) is ${drawdownPercent.toFixed(1)}% BELOW all-time high ($${athAUD.toFixed(0)}). Buying $${amountAUD.toFixed(2)} AUD (${multiplier}x multiplier)`,
  };
}

export function getDefaultDrawdownTiers(): DrawdownConfig["drawdownTiers"] {
  return {
    down15: 1.5,
    down30: 2,
    down50: 3,
    down70: 4,
  };
}
