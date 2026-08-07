"use client";

import { useState, useEffect, useRef } from "react";
import { StrategyCard } from "@/components/dashboard/strategy-card";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";

type StrategyType =
  | "dca"
  | "value_averaging"
  | "moving_average"
  | "rsi"
  | "drawdown"
  | "volatility";

interface StrategyConfig {
  enabled: boolean;
  amountAUD?: number;
  frequency?: string;
  targetGrowthAUD?: number;
  baseAmountAUD?: number;
  multiplierBelow200MA?: number;
  rsiThresholds?: {
    below30: number;
    below40: number;
    below50: number;
  };
  drawdownTiers?: {
    down15: number;
    down30: number;
    down50: number;
    down70: number;
  };
  volTiers?: {
    above60: number;
    above80: number;
  };
}

interface MarketData {
  price: number;
  ma200: number | null;
  rsi14: number | null;
  vol30: number | null;
  athAUD: number | null;
  drawdownPercent: number | null;
}

const strategyTypes: StrategyType[] = [
  "dca",
  "value_averaging",
  "moving_average",
  "rsi",
  "drawdown",
  "volatility",
];

const defaultConfigs: Record<StrategyType, StrategyConfig> = {
  dca: {
    enabled: true,
    amountAUD: 100,
    frequency: "weekly",
  },
  value_averaging: {
    enabled: false,
    targetGrowthAUD: 100,
    frequency: "weekly",
  },
  moving_average: {
    enabled: false,
    baseAmountAUD: 100,
    multiplierBelow200MA: 2,
  },
  rsi: {
    enabled: false,
    baseAmountAUD: 100,
    rsiThresholds: {
      below30: 2,
      below40: 1.5,
      below50: 1.2,
    },
  },
  drawdown: {
    enabled: false,
    baseAmountAUD: 100,
    drawdownTiers: {
      down15: 1.5,
      down30: 2,
      down50: 3,
      down70: 4,
    },
  },
  volatility: {
    enabled: false,
    baseAmountAUD: 100,
    volTiers: {
      above60: 1.5,
      above80: 2,
    },
  },
};

export default function StrategiesPage() {
  const [configs, setConfigs] = useState<Record<StrategyType, StrategyConfig>>(defaultConfigs);
  const [marketData, setMarketData] = useState<MarketData | null>(null);
  const [executing, setExecuting] = useState<StrategyType | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const hasEdited = useRef(false);

  useEffect(() => {
    const saved = localStorage.getItem("strategyConfigs");
    let initial = defaultConfigs;

    if (saved) {
      try {
        const parsed = JSON.parse(saved) as Partial<Record<StrategyType, StrategyConfig>>;
        initial = strategyTypes.reduce(
          (acc, type) => {
            const savedConfig = parsed?.[type];
            const merged: StrategyConfig = { ...defaultConfigs[type], ...savedConfig };
            if (merged.rsiThresholds) {
              merged.rsiThresholds = {
                ...(defaultConfigs[type].rsiThresholds ?? defaultConfigs.rsi.rsiThresholds!),
                ...savedConfig?.rsiThresholds,
              };
            }
            if (merged.drawdownTiers) {
              merged.drawdownTiers = {
                ...(defaultConfigs[type].drawdownTiers ??
                  defaultConfigs.drawdown.drawdownTiers!),
                ...savedConfig?.drawdownTiers,
              };
            }
            if (merged.volTiers) {
              merged.volTiers = {
                ...(defaultConfigs[type].volTiers ?? defaultConfigs.volatility.volTiers!),
                ...savedConfig?.volTiers,
              };
            }
            acc[type] = merged;
            return acc;
          },
          {} as Record<StrategyType, StrategyConfig>
        );
        setConfigs(initial);
      } catch {
        // Use defaults
      }
    }

    if (saved && !localStorage.getItem("strategiesSyncedAt")) {
      syncStrategies(initial);
    }

    fetchMarketData();
  }, []);

  const syncStrategies = async (
    next: Record<StrategyType, StrategyConfig>,
    announceSuccess = false
  ) => {
    const encryptedKey = localStorage.getItem("encryptedApiKey");
    if (!encryptedKey) {
      setMessage({
        type: "error",
        text: "Strategies are saved on this device only. Configure your API key in Settings so they can be scheduled and executed automatically.",
      });
      return;
    }

    setIsSyncing(true);

    try {
      const res = await fetch("/api/strategies/sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Encrypted-Api-Key": encryptedKey,
        },
        body: JSON.stringify({
          strategies: strategyTypes.map((type) => {
            const config = next[type] ?? defaultConfigs[type];
            return { type, enabled: config.enabled, config };
          }),
        }),
      });

      const rotated = res.headers.get("X-Encrypted-Api-Key-Rotated");
      if (rotated) {
        localStorage.setItem("encryptedApiKey", rotated);
      }

      if (!res.ok) {
        const result = await res.json().catch(() => null);
        throw new Error(result?.error || "Failed to sync strategies");
      }

      localStorage.setItem("strategiesSyncedAt", String(Date.now()));

      if (announceSuccess) {
        setMessage({ type: "success", text: "Strategies synced and scheduled" });
      }
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to sync strategies",
      });
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    if (!hasEdited.current) {
      return;
    }

    localStorage.setItem("strategyConfigs", JSON.stringify(configs));

    const timer = setTimeout(() => {
      syncStrategies(configs);
    }, 800);

    return () => clearTimeout(timer);
  }, [configs]);

  const fetchMarketData = async () => {
    try {
      const res = await fetch("/api/bitaroo/market");
      if (res.ok) {
        const data = await res.json();
        setMarketData(data);
      }
    } catch (err) {
      console.error("Failed to fetch market data:", err);
    }
  };

  const handleConfigChange = (type: StrategyType, config: StrategyConfig) => {
    hasEdited.current = true;
    setConfigs((prev) => ({
      ...prev,
      [type]: config,
    }));
  };

  const handleExecute = async (type: StrategyType) => {
    const encryptedKey = localStorage.getItem("encryptedApiKey");
    if (!encryptedKey) {
      setMessage({ type: "error", text: "Please configure your API key in Settings first" });
      return;
    }

    setExecuting(type);
    setMessage(null);

    try {
      const res = await fetch("/api/strategies/execute", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Encrypted-Api-Key": encryptedKey,
        },
        body: JSON.stringify({
          strategyType: type,
          config: configs[type],
          dryRun: false,
        }),
      });

      const rotated = res.headers.get("X-Encrypted-Api-Key-Rotated");
      if (rotated) {
        localStorage.setItem("encryptedApiKey", rotated);
      }

      const result = await res.json();

      if (!res.ok) {
        throw new Error(result.error || "Execution failed");
      }

      if (result.executed) {
        setMessage({
          type: "success",
          text: `Successfully bought $${result.result.amountAUD.toFixed(2)} AUD worth of Bitcoin!`,
        });
      } else {
        setMessage({
          type: "success",
          text: result.message || "Strategy evaluated - no purchase needed",
        });
      }
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Execution failed",
      });
    } finally {
      setExecuting(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-white">Accumulation Strategies</h1>
          <p className="text-gray-400">
            Configure and execute proven Bitcoin buying strategies
          </p>
        </div>
        <Button
          onClick={() => syncStrategies(configs, true)}
          variant="outline"
          disabled={isSyncing}
        >
          <RefreshCw className="h-4 w-4 mr-2" />
          {isSyncing ? "Syncing..." : "Sync Schedule"}
        </Button>
      </div>

      {message && (
        <div
          className={`rounded-lg p-4 ${
            message.type === "success"
              ? "bg-green-900/50 border border-green-800 text-green-200"
              : "bg-red-900/50 border border-red-800 text-red-200"
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        {strategyTypes.map((type) => (
          <StrategyCard
            key={type}
            type={type}
            config={configs[type]}
            onConfigChange={(config) => handleConfigChange(type, config)}
            onExecute={() => handleExecute(type)}
            isExecuting={executing === type}
            marketData={marketData || undefined}
          />
        ))}
      </div>

      <div className="rounded-lg border border-gray-800 bg-gray-900 p-6">
        <h2 className="text-lg font-semibold text-white mb-4">Strategy Guide</h2>
        <div className="grid gap-4 md:grid-cols-2 text-sm">
          <div>
            <h3 className="font-medium text-orange-500">Dollar Cost Averaging (DCA)</h3>
            <p className="text-gray-400">
              The simplest and most consistent approach. Buy a fixed amount regularly,
              regardless of price. Reduces timing risk and emotional decisions.
            </p>
          </div>
          <div>
            <h3 className="font-medium text-purple-500">Value Averaging</h3>
            <p className="text-gray-400">
              Adjusts purchase amounts to meet portfolio growth targets. Buys more when
              prices drop, less when prices rise. Can outperform DCA in volatile markets.
            </p>
          </div>
          <div>
            <h3 className="font-medium text-green-500">200-Day Moving Average</h3>
            <p className="text-gray-400">
              Increases purchases when Bitcoin trades below its 200-day moving average.
              Historically, buying below the 200MA has been profitable long-term.
            </p>
          </div>
          <div>
            <h3 className="font-medium text-orange-500">RSI Strategy</h3>
            <p className="text-gray-400">
              Uses the Relative Strength Index to identify oversold conditions.
              Buys more aggressively when RSI indicates the market is oversold.
            </p>
          </div>
          <div>
            <h3 className="font-medium text-red-500">Drawdown Buying</h3>
            <p className="text-gray-400">
              Scales purchases up the further Bitcoin trades below its cycle peak.
              The most robust performer across backtests, with the largest buys
              reserved for the deepest drawdowns.
            </p>
          </div>
          <div>
            <h3 className="font-medium text-cyan-500">Volatility Scaling</h3>
            <p className="text-gray-400">
              Buys more when 30-day realized volatility runs hot. Modest on its own,
              it is a complementary signal designed to be combined with the other
              strategies.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
