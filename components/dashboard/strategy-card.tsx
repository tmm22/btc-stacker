"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatAUD, formatDate } from "@/lib/utils";
import {
  Zap,
  Settings2,
  TrendingDown,
  Activity,
  ArrowDownToLine,
  Waves,
} from "lucide-react";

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

interface StrategySchedule {
  cronExpression?: string | null;
  nextRun?: number | null;
  lastRun?: number | null;
  lastError?: string | null;
  lastErrorAt?: number | null;
}

interface StrategyCardProps {
  type: StrategyType;
  config: StrategyConfig;
  onConfigChange: (config: StrategyConfig) => void;
  onExecute: () => void;
  isExecuting?: boolean;
  locked?: boolean;
  schedule?: StrategySchedule | null;
  marketData?: {
    price: number;
    ma200: number | null;
    rsi14: number | null;
    drawdownPercent?: number | null;
    vol30?: number | null;
  };
}

const strategyInfo = {
  dca: {
    name: "Dollar Cost Averaging",
    description: "Buy a fixed amount at regular intervals",
    icon: Zap,
    color: "text-blue-500",
  },
  value_averaging: {
    name: "Value Averaging",
    description: "Adjust purchases to meet target portfolio growth",
    icon: Settings2,
    color: "text-purple-500",
  },
  moving_average: {
    name: "200-Day Moving Average",
    description: "Buy more when price is below the 200-day MA",
    icon: TrendingDown,
    color: "text-green-500",
  },
  rsi: {
    name: "RSI Strategy",
    description: "Increase purchases when RSI indicates oversold",
    icon: Activity,
    color: "text-orange-500",
  },
  drawdown: {
    name: "Drawdown Buying",
    description: "Buy more the further Bitcoin is below its all-time high",
    icon: ArrowDownToLine,
    color: "text-red-500",
  },
  volatility: {
    name: "Volatility Scaling",
    description: "Buy more when the market is unusually turbulent",
    icon: Waves,
    color: "text-cyan-500",
  },
};

type TierGroup = "rsiThresholds" | "drawdownTiers" | "volTiers";
type NumericField =
  | "amountAUD"
  | "targetGrowthAUD"
  | "baseAmountAUD"
  | "multiplierBelow200MA";

const amountFieldByType: Record<StrategyType, NumericField> = {
  dca: "amountAUD",
  value_averaging: "targetGrowthAUD",
  moving_average: "baseAmountAUD",
  rsi: "baseAmountAUD",
  drawdown: "baseAmountAUD",
  volatility: "baseAmountAUD",
};

function parseNumericInput(raw: string): number | undefined {
  if (raw.trim() === "") {
    return undefined;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toInputValue(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

// An unset multiplier is executed as 1x, so the card must not imply it is amplifying.
function multiplierLabel(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value}x` : "1x (not set)";
}

export function StrategyCard({
  type,
  config,
  onConfigChange,
  onExecute,
  isExecuting,
  locked = false,
  schedule,
  marketData,
}: StrategyCardProps) {
  const info = strategyInfo[type];
  const Icon = info.icon;

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const emittedConfig = useRef<StrategyConfig | null>(null);

  useEffect(() => {
    if (config === emittedConfig.current) {
      return;
    }

    // An external hydration replaces stale raw drafts after the current render.
    // User-originated changes keep their draft so cleared/partial money inputs do
    // not snap back to a numeric value while they are being edited.
    const timer = setTimeout(() => setDrafts({}), 0);
    return () => clearTimeout(timer);
  }, [config]);

  const emit = (next: StrategyConfig) => {
    emittedConfig.current = next;
    onConfigChange(next);
  };

  const handleChange = (key: string, value: number | string | boolean | object) => {
    emit({ ...config, [key]: value });
  };

  const handleNumberChange = (key: NumericField, raw: string) => {
    setDrafts((prev) => ({ ...prev, [key]: raw }));
    emit({ ...config, [key]: parseNumericInput(raw) });
  };

  const handleTierChange = (group: TierGroup, key: string, raw: string) => {
    setDrafts((prev) => ({ ...prev, [`${group}.${key}`]: raw }));
    const current = (config[group] ?? {}) as Record<string, number | undefined>;
    const nextGroup = { ...current, [key]: parseNumericInput(raw) };
    emit({ ...config, [group]: nextGroup } as StrategyConfig);
  };

  const numberValue = (key: NumericField): string =>
    drafts[key] ?? toInputValue(config[key]);

  const tierValue = (group: TierGroup, key: string): string => {
    const current = (config[group] ?? {}) as Record<string, number | undefined>;
    return drafts[`${group}.${key}`] ?? toInputValue(current[key]);
  };

  const effectiveAmount = config[amountFieldByType[type]];
  const hasSpendableAmount =
    typeof effectiveAmount === "number" && Number.isFinite(effectiveAmount) && effectiveAmount > 0;

  return (
    <fieldset disabled={locked} className="min-w-0 border-0 p-0">
    <Card className={!config.enabled ? "opacity-60" : ""}>
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div className="flex items-center gap-3">
          <div className={`rounded-lg bg-gray-800 p-2 ${info.color}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-lg">{info.name}</CardTitle>
            <p className="text-sm text-gray-400">{info.description}</p>
          </div>
        </div>
        <Switch
          checked={config.enabled}
          onCheckedChange={(checked) => handleChange("enabled", checked)}
          disabled={locked}
        />
      </CardHeader>
      <CardContent className="space-y-4">
        {locked && (
          <div className="rounded-lg border border-yellow-800/50 bg-yellow-900/30 p-3 text-sm text-yellow-200">
            Editing and manual execution are locked during the authenticated owner migration.
            The displayed server schedule is unchanged.
          </div>
        )}
        {type === "dca" && (
          <>
            <div className="space-y-2">
              <Label>Amount (AUD)</Label>
              <Input
                type="number"
                value={numberValue("amountAUD")}
                onChange={(e) => handleNumberChange("amountAUD", e.target.value)}
                min={10}
                step={10}
              />
            </div>
            <div className="space-y-2">
              <Label>Frequency</Label>
              <select
                value={config.frequency ?? ""}
                onChange={(e) => handleChange("frequency", e.target.value)}
                className="w-full h-10 rounded-md border border-gray-700 bg-gray-800 px-3 text-sm text-gray-100"
              >
                {!config.frequency && <option value="">Not set</option>}
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          </>
        )}

        {type === "value_averaging" && (
          <>
            <div className="space-y-2">
              <Label>Target Growth per Period (AUD)</Label>
              <Input
                type="number"
                value={numberValue("targetGrowthAUD")}
                onChange={(e) => handleNumberChange("targetGrowthAUD", e.target.value)}
                min={10}
                step={10}
              />
            </div>
            <div className="space-y-2">
              <Label>Frequency</Label>
              <select
                value={config.frequency ?? ""}
                onChange={(e) => handleChange("frequency", e.target.value)}
                className="w-full h-10 rounded-md border border-gray-700 bg-gray-800 px-3 text-sm text-gray-100"
              >
                {!config.frequency && <option value="">Not set</option>}
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
          </>
        )}

        {type === "moving_average" && (
          <>
            <div className="space-y-2">
              <Label>Base Amount (AUD)</Label>
              <Input
                type="number"
                value={numberValue("baseAmountAUD")}
                onChange={(e) => handleNumberChange("baseAmountAUD", e.target.value)}
                min={10}
                step={10}
              />
            </div>
            <div className="space-y-2">
              <Label>Multiplier When Below 200MA</Label>
              <Input
                type="number"
                value={numberValue("multiplierBelow200MA")}
                onChange={(e) =>
                  handleNumberChange("multiplierBelow200MA", e.target.value)
                }
                min={1}
                max={5}
                step={0.5}
              />
            </div>
            {marketData?.ma200 && (
              <div className="rounded-lg bg-gray-800 p-3 text-sm">
                <p className="text-gray-400">Current Status</p>
                <p className="text-white">
                  Price: {formatAUD(marketData.price)} | 200MA:{" "}
                  {formatAUD(marketData.ma200)}
                </p>
                <p
                  className={
                    marketData.price < marketData.ma200
                      ? "text-green-500"
                      : "text-gray-400"
                  }
                >
                  {marketData.price < marketData.ma200
                    ? `${((1 - marketData.price / marketData.ma200) * 100).toFixed(1)}% below MA - ${multiplierLabel(config.multiplierBelow200MA)} multiplier active!`
                    : "Above MA - Using base amount"}
                </p>
              </div>
            )}
          </>
        )}

        {type === "rsi" && (
          <>
            <div className="space-y-2">
              <Label>Base Amount (AUD)</Label>
              <Input
                type="number"
                value={numberValue("baseAmountAUD")}
                onChange={(e) => handleNumberChange("baseAmountAUD", e.target.value)}
                min={10}
                step={10}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">RSI {"<"} 30</Label>
                <Input
                  type="number"
                  value={tierValue("rsiThresholds", "below30")}
                  onChange={(e) =>
                    handleTierChange("rsiThresholds", "below30", e.target.value)
                  }
                  min={1}
                  max={5}
                  step={0.1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">RSI {"<"} 40</Label>
                <Input
                  type="number"
                  value={tierValue("rsiThresholds", "below40")}
                  onChange={(e) =>
                    handleTierChange("rsiThresholds", "below40", e.target.value)
                  }
                  min={1}
                  max={5}
                  step={0.1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">RSI {"<"} 50</Label>
                <Input
                  type="number"
                  value={tierValue("rsiThresholds", "below50")}
                  onChange={(e) =>
                    handleTierChange("rsiThresholds", "below50", e.target.value)
                  }
                  min={1}
                  max={5}
                  step={0.1}
                />
              </div>
            </div>
            {marketData?.rsi14 && (
              <div className="rounded-lg bg-gray-800 p-3 text-sm">
                <p className="text-gray-400">Current RSI: {marketData.rsi14.toFixed(1)}</p>
                <p
                  className={
                    marketData.rsi14 < 30
                      ? "text-green-500"
                      : marketData.rsi14 < 40
                      ? "text-yellow-500"
                      : "text-gray-400"
                  }
                >
                  {marketData.rsi14 < 30
                    ? "Extreme Oversold - Max multiplier!"
                    : marketData.rsi14 < 40
                    ? "Oversold - Elevated buying"
                    : marketData.rsi14 < 50
                    ? "Mild oversold"
                    : "Neutral conditions"}
                </p>
              </div>
            )}
          </>
        )}

        {type === "drawdown" && (
          <>
            <div className="space-y-2">
              <Label>Base Amount (AUD)</Label>
              <Input
                type="number"
                value={numberValue("baseAmountAUD")}
                onChange={(e) => handleNumberChange("baseAmountAUD", e.target.value)}
                min={10}
                step={10}
              />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">{"≥"}15%</Label>
                <Input
                  type="number"
                  value={tierValue("drawdownTiers", "down15")}
                  onChange={(e) =>
                    handleTierChange("drawdownTiers", "down15", e.target.value)
                  }
                  min={1}
                  max={6}
                  step={0.1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{"≥"}30%</Label>
                <Input
                  type="number"
                  value={tierValue("drawdownTiers", "down30")}
                  onChange={(e) =>
                    handleTierChange("drawdownTiers", "down30", e.target.value)
                  }
                  min={1}
                  max={6}
                  step={0.1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{"≥"}50%</Label>
                <Input
                  type="number"
                  value={tierValue("drawdownTiers", "down50")}
                  onChange={(e) =>
                    handleTierChange("drawdownTiers", "down50", e.target.value)
                  }
                  min={1}
                  max={6}
                  step={0.1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{"≥"}70%</Label>
                <Input
                  type="number"
                  value={tierValue("drawdownTiers", "down70")}
                  onChange={(e) =>
                    handleTierChange("drawdownTiers", "down70", e.target.value)
                  }
                  min={1}
                  max={6}
                  step={0.1}
                />
              </div>
            </div>
            {typeof marketData?.drawdownPercent === "number" && (
              <div className="rounded-lg bg-gray-800 p-3 text-sm">
                <p className="text-gray-400">
                  {marketData.drawdownPercent.toFixed(1)}% below all-time high
                </p>
                <p
                  className={
                    marketData.drawdownPercent >= 50
                      ? "text-green-500"
                      : marketData.drawdownPercent >= 15
                      ? "text-yellow-500"
                      : "text-gray-400"
                  }
                >
                  {marketData.drawdownPercent >= 70
                    ? `Deep capitulation - ${multiplierLabel(config.drawdownTiers?.down70)} multiplier active!`
                    : marketData.drawdownPercent >= 50
                    ? `Major drawdown - ${multiplierLabel(config.drawdownTiers?.down50)} multiplier active`
                    : marketData.drawdownPercent >= 30
                    ? `Correction - ${multiplierLabel(config.drawdownTiers?.down30)} multiplier active`
                    : marketData.drawdownPercent >= 15
                    ? `Mild dip - ${multiplierLabel(config.drawdownTiers?.down15)} multiplier active`
                    : "Near all-time high - Using base amount"}
                </p>
              </div>
            )}
            <p className="text-xs text-gray-500">
              The all-time high is tracked from the last 365 days of price history
              unless seeded with the true historical high via ATH_SEED_AUD.
            </p>
          </>
        )}

        {type === "volatility" && (
          <>
            <div className="space-y-2">
              <Label>Base Amount (AUD)</Label>
              <Input
                type="number"
                value={numberValue("baseAmountAUD")}
                onChange={(e) => handleNumberChange("baseAmountAUD", e.target.value)}
                min={10}
                step={10}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Vol {"≥"} 60%</Label>
                <Input
                  type="number"
                  value={tierValue("volTiers", "above60")}
                  onChange={(e) =>
                    handleTierChange("volTiers", "above60", e.target.value)
                  }
                  min={1}
                  max={6}
                  step={0.1}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Vol {"≥"} 80%</Label>
                <Input
                  type="number"
                  value={tierValue("volTiers", "above80")}
                  onChange={(e) =>
                    handleTierChange("volTiers", "above80", e.target.value)
                  }
                  min={1}
                  max={6}
                  step={0.1}
                />
              </div>
            </div>
            {typeof marketData?.vol30 === "number" && (
              <div className="rounded-lg bg-gray-800 p-3 text-sm">
                <p className="text-gray-400">
                  30-day volatility: {(marketData.vol30 * 100).toFixed(0)}%
                </p>
                <p
                  className={
                    marketData.vol30 >= 0.8
                      ? "text-green-500"
                      : marketData.vol30 >= 0.6
                      ? "text-yellow-500"
                      : "text-gray-400"
                  }
                >
                  {marketData.vol30 >= 0.8
                    ? `High turbulence - ${multiplierLabel(config.volTiers?.above80)} multiplier active!`
                    : marketData.vol30 >= 0.6
                    ? `Elevated turbulence - ${multiplierLabel(config.volTiers?.above60)} multiplier active`
                    : "Calm market - Using base amount"}
                </p>
              </div>
            )}
          </>
        )}

        {config.enabled && !hasSpendableAmount && (
          <p className="text-sm text-amber-500">
            This strategy is enabled but its amount is{" "}
            {typeof effectiveAmount === "number" && Number.isFinite(effectiveAmount)
              ? formatAUD(effectiveAmount)
              : "not set"}{" "}
            - it will never buy.
          </p>
        )}

        {schedule && (
          <div className="space-y-1 rounded-lg border border-gray-800 bg-gray-800/50 p-3 text-xs">
            <p className="text-gray-400">
              Scheduled: {schedule.cronExpression ?? "not scheduled"}
            </p>
            <p className="text-gray-400">
              Next run: {schedule.nextRun ? formatDate(schedule.nextRun) : "—"}
            </p>
            <p className="text-gray-400">
              Last run: {schedule.lastRun ? formatDate(schedule.lastRun) : "never"}
            </p>
            {schedule.lastError && (
              <p className="text-red-400">
                Last error
                {schedule.lastErrorAt ? ` (${formatDate(schedule.lastErrorAt)})` : ""}:{" "}
                {schedule.lastError}
              </p>
            )}
          </div>
        )}

        <Button
          onClick={onExecute}
          disabled={locked || !config.enabled || isExecuting}
          className="w-full"
        >
          {isExecuting ? "Executing..." : "Execute Now"}
        </Button>
      </CardContent>
    </Card>
    </fieldset>
  );
}
