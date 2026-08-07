import { fetchMarketData, MarketData } from "./market-data";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";

const MAX_ATH_INCREASE_RATIO = 1.5;
const ATH_CACHE_TTL_MS = 60000;

type StoredAthRead = { ok: true; athAUD: number | null } | { ok: false };

let athCache: { athAUD: number; timestamp: number } | null = null;

export function clearAthCache(): void {
  athCache = null;
}

function readCachedAth(): number | null {
  if (!athCache) {
    return null;
  }

  if (Date.now() - athCache.timestamp > ATH_CACHE_TTL_MS) {
    athCache = null;
    return null;
  }

  return athCache.athAUD;
}

function writeCachedAth(athAUD: number): void {
  athCache = { athAUD, timestamp: Date.now() };
}

async function fetchStoredAth(
  convexUrl: string,
  cronSecret: string
): Promise<StoredAthRead> {
  try {
    const response = await fetch(`${convexUrl}/ath`, {
      headers: {
        Authorization: `Bearer ${cronSecret}`,
      },
    });

    if (!response.ok) {
      console.error("Failed to fetch ATH from Convex:", response.status);
      return { ok: false };
    }

    const data = await response.json();
    const athAUD = data?.athAUD;

    if (typeof athAUD !== "number" || !Number.isFinite(athAUD) || athAUD <= 0) {
      return { ok: true, athAUD: null };
    }

    return { ok: true, athAUD };
  } catch (error) {
    console.error(
      "Failed to fetch ATH from Convex:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return { ok: false };
  }
}

async function storeAth(
  convexUrl: string,
  cronSecret: string,
  athAUD: number,
  force: boolean
): Promise<void> {
  try {
    const response = await fetch(`${convexUrl}/ath`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ athAUD, force }),
    });

    if (!response.ok) {
      console.error("Failed to store ATH to Convex:", response.status);
    }
  } catch (error) {
    console.error(
      "Failed to store ATH to Convex:",
      error instanceof Error ? error.message : "Unknown error"
    );
  }
}

function getDrawdownPercent(
  price: number,
  athAUD: number | null
): number | null {
  if (athAUD === null || athAUD <= 0) {
    return null;
  }
  return Math.max(0, (1 - price / athAUD) * 100);
}

function getSeedAth(): number | null {
  const raw = process.env.ATH_SEED_AUD;

  if (!raw) {
    return null;
  }

  const parsed = Number(raw);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.error("Ignoring invalid ATH_SEED_AUD value:", raw);
    return null;
  }

  return parsed;
}

function boundAthCandidate(storedAth: number | null, marketHigh: number): number {
  if (storedAth === null) {
    return marketHigh;
  }

  if (marketHigh <= storedAth) {
    return storedAth;
  }

  const maxCandidate = storedAth * MAX_ATH_INCREASE_RATIO;

  if (marketHigh > maxCandidate) {
    console.error(
      `Clamping ATH candidate ${marketHigh} to ${maxCandidate} against stored ${storedAth}`
    );
    return maxCandidate;
  }

  return marketHigh;
}

function withAth(marketData: MarketData, athAUD: number): MarketData {
  return {
    ...marketData,
    athAUD,
    drawdownPercent: getDrawdownPercent(marketData.price, athAUD),
  };
}

export interface AthOptions {
  readOnly?: boolean;
}

export async function fetchMarketDataWithAth(
  apiKey?: string,
  options: AthOptions = {}
): Promise<MarketData> {
  const marketData = await fetchMarketData(apiKey);

  const seedAth = getSeedAth();
  const marketHigh = Math.max(marketData.high365 ?? 0, marketData.price);
  const localHigh = Math.max(marketHigh, seedAth ?? 0);
  const convexUrl = getConvexHttpActionsUrl();
  const cronSecret = process.env.CRON_SECRET;

  if (!convexUrl || !cronSecret) {
    return withAth(marketData, localHigh);
  }

  const cachedAth = options.readOnly ? readCachedAth() : null;
  const read: StoredAthRead =
    cachedAth === null
      ? await fetchStoredAth(convexUrl, cronSecret)
      : { ok: true, athAUD: cachedAth };

  if (!read.ok) {
    return withAth(marketData, localHigh);
  }

  const storedAth = read.athAUD;
  const bounded = boundAthCandidate(storedAth, marketHigh);
  const candidate = Math.max(bounded, seedAth ?? 0);
  const force = seedAth !== null && storedAth !== null && seedAth > bounded;

  if (!options.readOnly && candidate > (storedAth ?? 0)) {
    await storeAth(convexUrl, cronSecret, candidate, force);
  }

  writeCachedAth(candidate);

  return withAth(marketData, candidate);
}
