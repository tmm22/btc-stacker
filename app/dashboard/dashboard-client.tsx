"use client";

// Rendered by the authenticated server page wrapper in page.tsx.

import { useState, useEffect } from "react";
import { StatsGrid } from "@/components/dashboard/balance-card";
import { PurchaseHistory } from "@/components/dashboard/purchase-history";
import { QuickBuy } from "@/components/dashboard/quick-buy";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Activity, TrendingUp, TrendingDown } from "lucide-react";

interface MarketData {
  price: number;
  ma200: number | null;
  rsi14: number | null;
}

interface Balances {
  aud: { available: number; total: number };
  btc: { available: number; total: number };
}

interface Purchase {
  id: string;
  strategyType: string;
  amountAUD: number;
  price: number;
  btcReceived: number;
  status: "pending" | "filled" | "partial" | "cancelled" | "failed";
  createdAt: number;
}

function toNumber(value: unknown, fallback = 0): number {
  const parsed = parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : fallback;
}

async function authFetch(
  url: string,
  init: RequestInit = {}
): Promise<Response | null> {
  const encryptedKey = localStorage.getItem("encryptedApiKey");
  if (!encryptedKey) {
    return null;
  }

  const res = await fetch(url, {
    ...init,
    headers: { ...init.headers, "X-Encrypted-Api-Key": encryptedKey },
  });

  const rotated = res.headers.get("X-Encrypted-Api-Key-Rotated");
  if (rotated) {
    localStorage.setItem("encryptedApiKey", rotated);
  }

  return res;
}

export default function DashboardPage() {
  const [marketData, setMarketData] = useState<MarketData | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [purchases, setPurchases] = useState<Purchase[]>([]);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setIsLoading(true);
    const failures: string[] = [];
    let purchaseNotice: string | null = null;

    try {
      const marketRes = await authFetch("/api/bitaroo/market");
      if (marketRes?.ok) {
        const data = await marketRes.json();
        setMarketData(data);
      } else if (marketRes) {
        failures.push("market data");
      }
    } catch (err) {
      console.error("Failed to fetch market data:", err);
      failures.push("market data");
    }

    try {
      const balanceRes = await authFetch("/api/bitaroo/balance");
      if (balanceRes?.ok) {
        const data = await balanceRes.json();
        setBalances({
          aud: {
            available: toNumber(data.aud?.available),
            total: toNumber(data.aud?.total),
          },
          btc: {
            available: toNumber(data.btc?.available),
            total: toNumber(data.btc?.total),
          },
        });
      } else if (balanceRes) {
        failures.push("balances");
      }
    } catch (err) {
      console.error("Failed to fetch balances:", err);
      failures.push("balances");
    }

    try {
      const purchasesRes = await authFetch("/api/purchases");
      if (purchasesRes?.ok) {
        const data = await purchasesRes.json();
        setPurchases(Array.isArray(data.purchases) ? data.purchases : []);
      } else if (purchasesRes?.status === 404) {
        const result = await purchasesRes.json().catch(() => null);
        setPurchases([]);
        purchaseNotice =
          result?.error || "No purchase history yet. Save your API key in Settings first.";
      } else if (purchasesRes) {
        failures.push("purchase history");
      }
    } catch (err) {
      console.error("Failed to fetch purchases:", err);
      failures.push("purchase history");
    }

    setError(failures.length > 0 ? `Failed to load ${failures.join(", ")}` : null);
    setNotice(purchaseNotice);
    setIsLoading(false);
  };

  const handleQuickBuy = async (amountAUD: number) => {
    const encryptedKey = localStorage.getItem("encryptedApiKey");
    if (!encryptedKey) {
      setError("Please configure your API key in Settings first");
      return;
    }

    try {
      const res = await authFetch("/api/bitaroo/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountAUD }),
      });

      if (!res || !res.ok) {
        throw new Error("Order failed");
      }

      const result = await res.json();

      const price = typeof result.price === "number" ? result.price : marketData?.price || 0;
      const btcReceived =
        typeof result.btcReceived === "number"
          ? result.btcReceived
          : amountAUD / (marketData?.price || 1);
      const status: Purchase["status"] = result.status ?? "pending";
      const spentAUD =
        typeof result.price === "number" && typeof result.btcReceived === "number"
          ? result.price * result.btcReceived
          : amountAUD;

      const newPurchase: Purchase = {
        id: result.orderId.toString(),
        strategyType: "manual",
        amountAUD: spentAUD,
        price,
        btcReceived,
        status,
        createdAt: Date.now(),
      };

      setPurchases((prev) => [newPurchase, ...prev]);

      let recordFailed = false;

      try {
        const recordRes = await authFetch("/api/purchases", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            strategyType: "manual",
            amountAUD: spentAUD,
            price,
            btcReceived,
            orderId: result.orderId.toString(),
            status,
          }),
        });

        if (recordRes && !recordRes.ok) {
          console.error("Failed to record purchase:", recordRes.status);
          recordFailed = true;
        }
      } catch (err) {
        console.error("Failed to record purchase:", err);
        recordFailed = true;
      }

      await fetchData();

      if (recordFailed) {
        setError("Order placed, but saving it to purchase history failed");
      }
    } catch (err) {
      console.error("Buy failed:", err);
      setError("Failed to place order");
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-white">Dashboard</h1>
        <p className="text-gray-400">Monitor your Bitcoin accumulation</p>
      </div>

      {error && (
        <div className="rounded-lg bg-red-900/50 border border-red-800 p-4 text-red-200">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg bg-gray-900 border border-gray-800 p-4 text-gray-300">
          {notice}
        </div>
      )}

      <StatsGrid
        audBalance={balances?.aud.available || 0}
        btcBalance={balances?.btc.total || 0}
        btcPrice={marketData?.price || 0}
        totalInvested={purchases
          .filter((p) => p.status === "filled")
          .reduce((sum, p) => sum + p.amountAUD, 0)}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <PurchaseHistory purchases={purchases} limit={5} />
        </div>
        <div className="space-y-6">
          {marketData && (
            <QuickBuy
              currentPrice={marketData.price}
              availableAUD={balances?.aud.available || 0}
              onBuy={handleQuickBuy}
            />
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-5 w-5 text-orange-500" />
                Market Indicators
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {marketData?.ma200 && (
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">200-Day MA</span>
                  <div className="flex items-center gap-2">
                    <span className="text-white">
                      ${marketData.ma200.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </span>
                    {marketData.price < marketData.ma200 ? (
                      <TrendingDown className="h-4 w-4 text-green-500" />
                    ) : (
                      <TrendingUp className="h-4 w-4 text-gray-500" />
                    )}
                  </div>
                </div>
              )}
              {marketData?.rsi14 && (
                <div className="flex items-center justify-between">
                  <span className="text-gray-400">RSI (14)</span>
                  <span
                    className={
                      marketData.rsi14 < 30
                        ? "text-green-500"
                        : marketData.rsi14 > 70
                        ? "text-red-500"
                        : "text-white"
                    }
                  >
                    {marketData.rsi14.toFixed(1)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Current Price</span>
                <span className="text-orange-500 font-medium">
                  ${marketData?.price.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
