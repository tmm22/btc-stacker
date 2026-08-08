"use client";

// Rendered by the authenticated server page wrapper in page.tsx.

import { useState, useEffect, useRef } from "react";
import { StrategyCard } from "@/components/dashboard/strategy-card";
import { Button } from "@/components/ui/button";
import { formatAUD } from "@/lib/utils";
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

interface MarketData {
  price: number;
  ma200: number | null;
  rsi14: number | null;
  vol30: number | null;
  athAUD: number | null;
  drawdownPercent: number | null;
}

interface StrategySchedule {
  cronExpression: string | null;
  nextRun: number | null;
  lastRun: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
}

interface ServerStrategy {
  type: StrategyType;
  enabled: boolean;
  config?: Partial<StrategyConfig> | null;
  cronExpression?: string | null;
  nextRun?: number | null;
  lastRun?: number | null;
  lastError?: string | null;
  lastErrorAt?: number | null;
}

// A read that failed is not evidence that the server has nothing stored. The two are
// kept apart so only a genuine empty result can authorise pushing this device's copy.
type ServerRead =
  | { ok: true; strategies: ServerStrategy[] }
  | { ok: false; reason: "no-api-key" | "unavailable" };

interface RejectedStrategy {
  type: string;
  message: string;
}

const NO_API_KEY_MESSAGE =
  "Strategies are saved on this device only. Configure your API key in Settings so they can be scheduled and executed automatically.";

const SERVER_UNAVAILABLE_MESSAGE =
  "Could not read the configuration stored on the server. The values below are this device's copy, they have not been confirmed, and nothing has been sent.";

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

const strategyLabels: Record<StrategyType, string> = {
  dca: "DCA",
  value_averaging: "Value Averaging",
  moving_average: "200MA",
  rsi: "RSI",
  drawdown: "Drawdown",
  volatility: "Volatility",
};

// A saved configuration is shown exactly as it was stored. Filling defaults back in
// for keys the user cleared would display an amount the scheduler will never spend;
// defaults apply only to a strategy that has never been configured.
function normalizeSavedConfig(
  type: StrategyType,
  saved?: Partial<StrategyConfig> | null
): StrategyConfig {
  if (!saved) {
    return defaultConfigs[type];
  }

  return { ...saved, enabled: saved.enabled ?? defaultConfigs[type].enabled };
}

function loadLocalConfigs(): Record<StrategyType, StrategyConfig> | null {
  const saved = localStorage.getItem("strategyConfigs");
  if (!saved) {
    return null;
  }

  try {
    const parsed = JSON.parse(saved) as Partial<Record<StrategyType, StrategyConfig>>;
    return strategyTypes.reduce(
      (acc, type) => {
        acc[type] = normalizeSavedConfig(type, parsed?.[type]);
        return acc;
      },
      {} as Record<StrategyType, StrategyConfig>
    );
  } catch {
    return null;
  }
}

function amountText(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `${formatAUD(value)} AUD`
    : "no amount";
}

function multiplierText(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value}x` : "1x (not set)";
}

function describeConfig(type: StrategyType, config: StrategyConfig): string {
  switch (type) {
    case "dca":
      return `${amountText(config.amountAUD)} ${config.frequency ?? "no frequency"}`;
    case "value_averaging":
      return `${amountText(config.targetGrowthAUD)} target growth ${config.frequency ?? "no frequency"}`;
    case "moving_average":
      return `${amountText(config.baseAmountAUD)} base, ${multiplierText(config.multiplierBelow200MA)} below 200MA`;
    case "rsi":
      return `${amountText(config.baseAmountAUD)} base, RSI ${multiplierText(config.rsiThresholds?.below30)}/${multiplierText(config.rsiThresholds?.below40)}/${multiplierText(config.rsiThresholds?.below50)}`;
    case "drawdown":
      return `${amountText(config.baseAmountAUD)} base, tiers ${multiplierText(config.drawdownTiers?.down15)}/${multiplierText(config.drawdownTiers?.down30)}/${multiplierText(config.drawdownTiers?.down50)}/${multiplierText(config.drawdownTiers?.down70)}`;
    case "volatility":
      return `${amountText(config.baseAmountAUD)} base, vol tiers ${multiplierText(config.volTiers?.above60)}/${multiplierText(config.volTiers?.above80)}`;
  }
}

function describeSynced(
  configs: Record<StrategyType, StrategyConfig>,
  types: StrategyType[]
): string {
  const enabled = types.filter((type) => configs[type]?.enabled);

  if (enabled.length === 0) {
    return types.length === strategyTypes.length
      ? "All strategies are disabled - nothing is scheduled"
      : `${types.map((type) => strategyLabels[type]).join(", ")} disabled - nothing is scheduled for them`;
  }

  return `Scheduled - ${enabled
    .map((type) => `${strategyLabels[type]}: ${describeConfig(type, configs[type])}`)
    .join(" | ")}`;
}

function describeRejected(rejected: RejectedStrategy[]): string {
  return `Not saved on the server - ${rejected
    .map((entry) => {
      const label = strategyLabels[entry.type as StrategyType] ?? entry.type;
      return `${label}: ${entry.message}`;
    })
    .join(" | ")}`;
}

export default function StrategiesPage() {
  const [configs, setConfigs] = useState<Record<StrategyType, StrategyConfig>>(defaultConfigs);
  const [marketData, setMarketData] = useState<MarketData | null>(null);
  const [executing, setExecuting] = useState<StrategyType | null>(null);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [schedules, setSchedules] = useState<Partial<Record<StrategyType, StrategySchedule>>>({});
  const [isLoadingServerConfig, setIsLoadingServerConfig] = useState(true);
  const [serverUnavailable, setServerUnavailable] = useState(false);
  // Only the strategies whose displayed configuration provably came from (or was
  // accepted by) the server. Everything else is this device's copy and is labelled so.
  const [serverBacked, setServerBacked] = useState<StrategyType[]>([]);
  const configsRef = useRef<Record<StrategyType, StrategyConfig>>(defaultConfigs);
  // Types the user has touched this session. Hydration leaves these alone and corrects
  // every other card, instead of abandoning hydration for all six after one click.
  const editedTypes = useRef<Set<StrategyType>>(new Set());
  const pendingSyncTypes = useRef<Set<StrategyType>>(new Set());

  const commitConfigs = (next: Record<StrategyType, StrategyConfig>) => {
    configsRef.current = next;
    setConfigs(next);
  };

  const markServerBacked = (types: StrategyType[]) => {
    if (types.length === 0) {
      return;
    }

    setServerBacked((prev) => {
      const next = new Set(prev);
      for (const type of types) {
        next.add(type);
      }
      return strategyTypes.filter((type) => next.has(type));
    });
  };

  useEffect(() => {
    const local = loadLocalConfigs();
    const initial = local ?? defaultConfigs;

    if (local) {
      commitConfigs(local);
    }

    fetchMarketData();

    const hydrate = async () => {
      const read = await fetchServerStrategies();
      setIsLoadingServerConfig(false);

      if (!read.ok) {
        setServerUnavailable(read.reason === "unavailable");

        if (read.reason === "unavailable") {
          setMessage({ type: "error", text: SERVER_UNAVAILABLE_MESSAGE });
        } else if (local && !localStorage.getItem("strategiesSyncedAt")) {
          setMessage({ type: "error", text: NO_API_KEY_MESSAGE });
        }

        return;
      }

      if (read.strategies.length > 0) {
        applyServerStrategies(read.strategies);
        return;
      }

      // Reached only on a 200 that really did contain no strategies, so backfilling
      // this device's copy cannot overwrite a configuration the server already holds.
      if (local && !localStorage.getItem("strategiesSyncedAt")) {
        syncStrategies(initial, { types: strategyTypes });
      }
    };

    hydrate();
    // Initial hydration is deliberately mount-only. Re-running it after local edits
    // could replace a newer raw money draft with an older server snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchServerStrategies = async (): Promise<ServerRead> => {
    const encryptedKey = localStorage.getItem("encryptedApiKey");
    if (!encryptedKey) {
      return { ok: false, reason: "no-api-key" };
    }

    try {
      const res = await fetch("/api/strategies/config", {
        headers: { "X-Encrypted-Api-Key": encryptedKey },
      });

      const rotated = res.headers.get("X-Encrypted-Api-Key-Rotated");
      if (rotated) {
        localStorage.setItem("encryptedApiKey", rotated);
      }

      if (!res.ok) {
        console.error("Failed to load strategies from server:", res.status);
        return { ok: false, reason: "unavailable" };
      }

      const data = await res.json().catch(() => null);

      if (!Array.isArray(data?.strategies)) {
        console.error("Unexpected strategies response from server");
        return { ok: false, reason: "unavailable" };
      }

      return { ok: true, strategies: data.strategies as ServerStrategy[] };
    } catch (err) {
      console.error("Failed to load strategies from server:", err);
      return { ok: false, reason: "unavailable" };
    }
  };

  const applyServerStrategies = (serverStrategies: ServerStrategy[]) => {
    const nextSchedules: Partial<Record<StrategyType, StrategySchedule>> = {};
    const nextConfigs = { ...configsRef.current };
    const hydrated: StrategyType[] = [];

    for (const strategy of serverStrategies) {
      if (!strategyTypes.includes(strategy.type)) {
        continue;
      }

      nextSchedules[strategy.type] = {
        cronExpression: strategy.cronExpression ?? null,
        nextRun: strategy.nextRun ?? null,
        lastRun: strategy.lastRun ?? null,
        lastError: strategy.lastError ?? null,
        lastErrorAt: strategy.lastErrorAt ?? null,
      };

      if (editedTypes.current.has(strategy.type)) {
        continue;
      }

      nextConfigs[strategy.type] = normalizeSavedConfig(strategy.type, {
        ...strategy.config,
        enabled: strategy.enabled,
      });
      hydrated.push(strategy.type);
    }

    setSchedules(nextSchedules);
    setServerUnavailable(false);
    commitConfigs(nextConfigs);
    localStorage.setItem("strategyConfigs", JSON.stringify(nextConfigs));
    markServerBacked(hydrated);
  };

  const refreshSchedules = async () => {
    const read = await fetchServerStrategies();
    if (!read.ok) {
      return;
    }

    setSchedules(
      read.strategies.reduce(
        (acc, strategy) => {
          if (strategyTypes.includes(strategy.type)) {
            acc[strategy.type] = {
              cronExpression: strategy.cronExpression ?? null,
              nextRun: strategy.nextRun ?? null,
              lastRun: strategy.lastRun ?? null,
              lastError: strategy.lastError ?? null,
              lastErrorAt: strategy.lastErrorAt ?? null,
            };
          }
          return acc;
        },
        {} as Partial<Record<StrategyType, StrategySchedule>>
      )
    );
  };

  const syncStrategies = async (
    next: Record<StrategyType, StrategyConfig>,
    options: { types: StrategyType[]; announceSuccess?: boolean }
  ) => {
    const types = strategyTypes.filter((type) => options.types.includes(type));
    if (types.length === 0) {
      return;
    }

    const encryptedKey = localStorage.getItem("encryptedApiKey");
    if (!encryptedKey) {
      setMessage({ type: "error", text: NO_API_KEY_MESSAGE });
      return;
    }

    const sent = types.reduce(
      (acc, type) => {
        acc[type] = next[type] ?? defaultConfigs[type];
        return acc;
      },
      {} as Record<StrategyType, StrategyConfig>
    );

    try {
      const res = await fetch("/api/strategies/sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Encrypted-Api-Key": encryptedKey,
        },
        body: JSON.stringify({
          strategies: types.map((type) => ({
            type,
            enabled: sent[type].enabled,
            config: sent[type],
          })),
        }),
      });

      const rotated = res.headers.get("X-Encrypted-Api-Key-Rotated");
      if (rotated) {
        localStorage.setItem("encryptedApiKey", rotated);
      }

      const result = await res.json().catch(() => null);
      const rejected: RejectedStrategy[] = Array.isArray(result?.invalid)
        ? (result.invalid as RejectedStrategy[])
        : [];

      if (!res.ok) {
        throw new Error(
          rejected.length > 0
            ? describeRejected(rejected)
            : result?.error || "Failed to sync strategies"
        );
      }

      localStorage.setItem("strategiesSyncedAt", String(Date.now()));

      const rejectedTypes = new Set(rejected.map((entry) => entry.type));

      // A type edited again while this request was in flight is not what the server
      // now holds, so it does not get to claim server provenance.
      markServerBacked(
        types.filter(
          (type) => !rejectedTypes.has(type) && !pendingSyncTypes.current.has(type)
        )
      );
      setServerUnavailable(false);

      if (rejected.length > 0) {
        setMessage({ type: "error", text: describeRejected(rejected) });
      } else if (options.announceSuccess) {
        setMessage({ type: "success", text: describeSynced(sent, types) });
      }

      await refreshSchedules();
    } catch (err) {
      for (const type of types) {
        pendingSyncTypes.current.add(type);
      }
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to sync strategies",
      });
    }
  };

  useEffect(() => {
    if (editedTypes.current.size === 0) {
      return;
    }

    localStorage.setItem("strategyConfigs", JSON.stringify(configs));

    // Edits made while the server read is still in flight are held back rather than
    // sent: syncing here would push this device's copy of the five strategies the user
    // never touched, silently overwriting whatever the server has for them.
    if (isLoadingServerConfig) {
      return;
    }

    const types = strategyTypes.filter((type) => pendingSyncTypes.current.has(type));
    if (types.length === 0) {
      return;
    }

    const timer = setTimeout(() => {
      pendingSyncTypes.current = new Set();
      syncStrategies(configs, { types });
    }, 800);

    return () => clearTimeout(timer);
    // syncStrategies is intentionally excluded: it is recreated during renders,
    // while this debounce is governed only by the edited config and hydration gate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configs, isLoadingServerConfig]);

  const fetchMarketData = async () => {
    const encryptedKey = localStorage.getItem("encryptedApiKey");
    if (!encryptedKey) {
      return;
    }

    try {
      const res = await fetch("/api/bitaroo/market", {
        headers: { "X-Encrypted-Api-Key": encryptedKey },
      });

      const rotated = res.headers.get("X-Encrypted-Api-Key-Rotated");
      if (rotated) {
        localStorage.setItem("encryptedApiKey", rotated);
      }

      if (res.ok) {
        const data = await res.json();
        setMarketData(data);
      }
    } catch (err) {
      console.error("Failed to fetch market data:", err);
    }
  };

  const handleConfigChange = (type: StrategyType, config: StrategyConfig) => {
    editedTypes.current.add(type);
    pendingSyncTypes.current.add(type);
    setServerBacked((prev) => prev.filter((backed) => backed !== type));
    commitConfigs({ ...configsRef.current, [type]: config });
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
          <p className="mt-2 text-sm text-yellow-300">
            Schedule edits and manual execution are locked during the authenticated owner
            migration. The existing server schedule continues unchanged.
          </p>
          <p className="text-xs text-gray-500">
            {isLoadingServerConfig
              ? "Loading the schedule stored on the server..."
              : serverBacked.length === strategyTypes.length
              ? "Showing the configuration stored on the server"
              : serverBacked.length > 0
              ? `Showing the configuration stored on the server for ${serverBacked
                  .map((type) => strategyLabels[type])
                  .join(", ")} - the rest is this device's saved configuration and has not been confirmed`
              : serverUnavailable
              ? "Could not read the server - showing this device's saved configuration, unconfirmed"
              : "Showing this device's saved configuration - it has not been confirmed against the server"}
          </p>
        </div>
        <Button
          onClick={() =>
            syncStrategies(configs, { types: strategyTypes, announceSuccess: true })
          }
          variant="outline"
          disabled
        >
          <RefreshCw className="h-4 w-4 mr-2" />
          Schedule changes locked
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
            locked
            schedule={schedules[type]}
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
