export interface VolatilityConfig {
  baseAmountAUD: number;
  volTiers: {
    above60: number;
    above80: number;
  };
}

export interface VolatilityResult {
  amountAUD: number;
  reason: string;
  multiplierApplied: number;
  currentVol: number | null;
}

export function calculateVolatilityStrategy(
  config: VolatilityConfig,
  vol30: number | null
): VolatilityResult {
  if (vol30 === null) {
    return {
      amountAUD: config.baseAmountAUD,
      multiplierApplied: 1,
      currentVol: null,
      reason: `Volatility not available. Using base amount: $${config.baseAmountAUD.toFixed(2)} AUD`,
    };
  }

  let multiplier: number;

  if (vol30 >= 0.8) {
    multiplier = config.volTiers.above80;
  } else if (vol30 >= 0.6) {
    multiplier = config.volTiers.above60;
  } else {
    multiplier = 1;
  }

  const amountAUD = config.baseAmountAUD * multiplier;
  const volPercent = vol30 * 100;

  if (multiplier === 1) {
    return {
      amountAUD,
      multiplierApplied: 1,
      currentVol: vol30,
      reason: `30-day annualized volatility is ${volPercent.toFixed(0)}% (CALM). Buying base amount: $${amountAUD.toFixed(2)} AUD`,
    };
  }

  return {
    amountAUD,
    multiplierApplied: multiplier,
    currentVol: vol30,
    reason: `30-day annualized volatility is ${volPercent.toFixed(0)}% (TURBULENT). Buying $${amountAUD.toFixed(2)} AUD (${multiplier}x multiplier)`,
  };
}

export function getDefaultVolTiers(): VolatilityConfig["volTiers"] {
  return {
    above60: 1.5,
    above80: 2,
  };
}
