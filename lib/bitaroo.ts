import { z } from "zod";

const BITAROO_API_BASE = "https://api.bitaroo.com.au/v1";
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;

// Bitaroo charges the taker fee on top of the order value, so the AUD balance an
// order needs is amountAUD * (1 + TAKER_FEE_RATE + BALANCE_SAFETY_MARGIN). The margin
// absorbs price movement between the balance check and the fill.
export const TAKER_FEE_RATE = 0.0019;
export const BALANCE_SAFETY_MARGIN = 0.005;

const BalanceSchema = z.object({
  assetSymbol: z.string(),
  available: z.string(),
  locked: z.string(),
  balance: z.string(),
});

const BalancesResponseSchema = z.array(BalanceSchema);

const OrderbookLevelSchema = z.object({
  price: z.string(),
  amount: z.string(),
});

const OrderbookSchema = z.object({
  buy: z.array(OrderbookLevelSchema),
  sell: z.array(OrderbookLevelSchema),
});

const OrderSchema = z.object({
  orderId: z.union([z.number(), z.string()]).transform((val) => Number(val)),
  orderType: z.enum(["market", "limit"]),
  side: z.enum(["buy", "sell"]),
  price: z.string(),
  amount: z.string(),
  filled: z.string(),
  cancelled: z.boolean().optional(),
  status: z.string(),
  timestamp: z.number().optional(),
});

const OrdersResponseSchema = z.array(OrderSchema);

const OrderLookupResponseSchema = z.union([OrderSchema, z.array(OrderSchema)]);

const TradeSchema = z.object({
  tradeId: z.number(),
  orderId: z.union([z.number(), z.string()]).transform((val) => Number(val)),
  price: z.string(),
  amount: z.string(),
  fee: z.string(),
  side: z.enum(["buy", "sell"]),
  timestamp: z.number(),
});

const TradesResponseSchema = z.array(TradeSchema);

const CreateOrderResponseSchema = z.object({
  orderId: z.union([z.number(), z.string()]).transform((val) => Number(val)),
});

const CancelOrderResponseSchema = z.object({
  success: z.boolean(),
});

export type BitarooBalance = z.infer<typeof BalanceSchema>;
export type BitarooOrderbook = z.infer<typeof OrderbookSchema>;
export type BitarooOrder = z.infer<typeof OrderSchema>;
export type BitarooTrade = z.infer<typeof TradeSchema>;
export type CreateOrderResponse = z.infer<typeof CreateOrderResponseSchema>;

export interface OrderFill {
  btcFilled: number;
  audSpent: number;
  averagePrice: number;
}

export interface CreateOrderParams {
  orderType: "market" | "limit";
  side: "buy";
  amount: string;
  price?: string;
  tif?: "gtc" | "ioc" | "fok" | "moc";
}

export class BitarooApiError extends Error {
  constructor(
    message: string,
    public statusCode?: number,
    public isRetryable: boolean = false
  ) {
    super(message);
    this.name = "BitarooApiError";
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503 || status === 502 || status === 504;
}

function sanitizeErrorMessage(status: number, rawMessage: string): string {
  if (status === 401 || rawMessage.includes("wrong-token")) {
    return "Invalid API credentials";
  }
  if (status === 403) {
    return "API key lacks required permissions";
  }
  if (status === 429) {
    return "Rate limit exceeded";
  }
  if (status >= 500) {
    return "Bitaroo service temporarily unavailable";
  }
  if (status === 400) {
    return "Invalid request parameters";
  }
  return "API request failed";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryAfterMs(response: Response): number | null {
  const retryAfter = response.headers.get("Retry-After");
  if (!retryAfter) return null;

  const seconds = parseInt(retryAfter, 10);
  if (!isNaN(seconds)) {
    return seconds * 1000;
  }

  const date = Date.parse(retryAfter);
  if (!isNaN(date)) {
    return Math.max(0, date - Date.now());
  }

  return null;
}

class BitarooClient {
  private apiKey: string;
  private timeoutMs: number;

  constructor(apiKey: string, timeoutMs: number = DEFAULT_TIMEOUT_MS) {
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {},
    schema: z.ZodType<T>,
    requestOptions: { idempotent?: boolean } = {}
  ): Promise<T> {
    const url = `${BITAROO_API_BASE}${endpoint}`;
    let lastError: Error | null = null;
    const hasBody = options.method === "POST" || options.method === "PUT" || options.method === "PATCH";
    // Bitaroo accepts no client order id, so a re-sent write can execute twice. For
    // non-idempotent requests only 429 may be retried: a rate-limited request was
    // provably never executed. Ambiguous outcomes (5xx, timeout, dropped connection)
    // must surface as errors rather than be re-sent.
    const idempotent = requestOptions.idempotent !== false;
    const maxAttempts = MAX_RETRIES;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const headers: HeadersInit = {
          Authorization: `Bearer ${this.apiKey}`,
          ...options.headers,
        };
        if (hasBody) {
          (headers as Record<string, string>)["Content-Type"] = "application/json";
        }

        const response = await fetch(url, {
          ...options,
          signal: controller.signal,
          headers,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const rawError = await response.text();
          const isRetryable = idempotent
            ? isRetryableStatus(response.status)
            : response.status === 429;

          if (isRetryable && attempt < maxAttempts - 1) {
            const retryAfterMs = getRetryAfterMs(response);
            const delayMs =
              retryAfterMs ?? INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt);
            await sleep(delayMs);
            continue;
          }

          throw new BitarooApiError(
            sanitizeErrorMessage(response.status, rawError),
            response.status,
            isRetryable
          );
        }

        const data = await response.json();
        const parsed = schema.safeParse(data);

        if (!parsed.success) {
          console.error(
            "Bitaroo API response validation failed:",
            parsed.error.issues
          );
          throw new BitarooApiError(
            "Invalid response format from Bitaroo API",
            undefined,
            false
          );
        }

        return parsed.data;
      } catch (error) {
        clearTimeout(timeoutId);

        if (error instanceof BitarooApiError) {
          throw error;
        }

        if (error instanceof Error && error.name === "AbortError") {
          lastError = new BitarooApiError(
            "Request timed out",
            undefined,
            true
          );
          if (idempotent && attempt < maxAttempts - 1) {
            await sleep(INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt));
            continue;
          }
          throw lastError;
        }

        const isNetworkError =
          error instanceof TypeError ||
          (error instanceof Error &&
            (error.name === "TypeError" ||
              error.message.includes("ECONNREFUSED") ||
              error.message.includes("ENOTFOUND") ||
              error.message.includes("network")));

        if (isNetworkError) {
          lastError = new BitarooApiError(
            "Network connection failed",
            undefined,
            true
          );
          if (idempotent && attempt < maxAttempts - 1) {
            await sleep(INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt));
            continue;
          }
          throw lastError;
        }

        throw error;
      }
    }

    throw lastError ?? new BitarooApiError("Request failed after retries");
  }

  async getBalances(): Promise<BitarooBalance[]> {
    return this.request("/balances", {}, BalancesResponseSchema);
  }

  async getBalance(asset: "AUD" | "BTC"): Promise<BitarooBalance | null> {
    const balances = await this.getBalances();
    return (
      balances.find(
        (b) => b.assetSymbol.toLowerCase() === asset.toLowerCase()
      ) || null
    );
  }

  async getOrderbook(): Promise<BitarooOrderbook> {
    return this.request("/market/order-book", {}, OrderbookSchema);
  }

  async getCurrentPrice(): Promise<{ bid: string; ask: string; mid: string }> {
    const orderbook = await this.getOrderbook();

    const bestBid = orderbook.buy.length > 0 ? orderbook.buy[0].price : "0";
    const bestAsk = orderbook.sell.length > 0 ? orderbook.sell[0].price : "0";

    const bidNum = parseFloat(bestBid);
    const askNum = parseFloat(bestAsk);
    const midNum =
      isFinite(bidNum) && isFinite(askNum) && bidNum > 0 && askNum > 0
        ? (bidNum + askNum) / 2
        : 0;

    return {
      bid: bestBid,
      ask: bestAsk,
      mid: midNum.toFixed(2),
    };
  }

  async createOrder(params: CreateOrderParams): Promise<CreateOrderResponse> {
    // Runtime guard as well as the buy-only TypeScript surface. This protects
    // against untyped callers and future refactors accidentally exposing a sell.
    if ((params as { side?: unknown }).side !== "buy") {
      throw new BitarooApiError("Sell orders are prohibited by this application");
    }

    return this.request(
      "/orders",
      {
        method: "POST",
        body: JSON.stringify(params),
      },
      CreateOrderResponseSchema,
      { idempotent: false }
    );
  }

  async createBuyOrder(
    amountBTC: string,
    price?: string
  ): Promise<CreateOrderResponse> {
    const params: CreateOrderParams = {
      orderType: price ? "limit" : "market",
      side: "buy",
      amount: amountBTC,
    };

    if (price) {
      params.price = price;
      params.tif = "gtc";
    }

    return this.createOrder(params);
  }

  async buyWithAUD(
    amountAUD: string,
    slippagePercent: number = 1
  ): Promise<CreateOrderResponse> {
    const { ask } = await this.getCurrentPrice();
    const askNum = parseFloat(ask);
    const amountNum = parseFloat(amountAUD);

    if (!isFinite(askNum) || askNum <= 0) {
      throw new BitarooApiError("Invalid market price data", undefined, false);
    }

    if (!isFinite(amountNum) || amountNum <= 0) {
      throw new BitarooApiError("Invalid order amount", undefined, false);
    }

    const priceWithSlippage = askNum * (1 + slippagePercent / 100);
    const btcAmount = amountNum / priceWithSlippage;

    return this.createOrder({
      orderType: "limit",
      side: "buy",
      amount: btcAmount.toFixed(8),
      price: priceWithSlippage.toFixed(2),
      tif: "ioc",
    });
  }

  async getOrders(options?: {
    activeOnly?: boolean;
    historyOnly?: boolean;
  }): Promise<BitarooOrder[]> {
    const params = new URLSearchParams();
    if (options?.activeOnly) params.set("activeOnly", "true");
    if (options?.historyOnly) params.set("historyOnly", "true");

    const query = params.toString();
    const endpoint = query ? `/orders?${query}` : "/orders";

    return this.request(endpoint, {}, OrdersResponseSchema);
  }

  private async findOrder(
    endpoint: string,
    orderId: number
  ): Promise<BitarooOrder | null> {
    const data = await this.request(endpoint, {}, OrderLookupResponseSchema);
    const orders = Array.isArray(data) ? data : [data];
    return orders.find((o) => o.orderId === orderId) ?? null;
  }

  async getOrder(orderId: number): Promise<BitarooOrder> {
    const active = await this.findOrder(`/orders?orderId=${orderId}`, orderId);

    if (active) {
      return active;
    }

    const historical = await this.findOrder(
      `/orders?orderId=${orderId}&historyOnly=true`,
      orderId
    );

    if (!historical) {
      throw new BitarooApiError("Order not found", undefined, false);
    }

    return historical;
  }

  async getOrderFill(orderId: number): Promise<OrderFill | null> {
    const trades = await this.getTrades(orderId);

    let btcFilled = 0;
    let audSpent = 0;

    for (const trade of trades) {
      if (trade.orderId !== orderId) {
        continue;
      }

      const amount = parseFloat(trade.amount);
      const price = parseFloat(trade.price);

      if (!isFinite(amount) || !isFinite(price) || amount <= 0 || price <= 0) {
        continue;
      }

      btcFilled += amount;
      audSpent += amount * price;
    }

    if (btcFilled <= 0) {
      return null;
    }

    return { btcFilled, audSpent, averagePrice: audSpent / btcFilled };
  }

  async cancelOrder(orderId: number): Promise<{ success: boolean }> {
    return this.request(
      `/orders/${orderId}`,
      { method: "DELETE" },
      CancelOrderResponseSchema
    );
  }

  async getTrades(orderId?: number): Promise<BitarooTrade[]> {
    const endpoint = orderId !== undefined ? `/trades?orderId=${orderId}` : "/trades";
    return this.request(endpoint, {}, TradesResponseSchema);
  }

  async testConnection(): Promise<boolean> {
    await this.getBalances();
    return true;
  }
}

export function createBitarooClient(
  apiKey: string,
  timeoutMs?: number
): BitarooClient {
  return new BitarooClient(apiKey, timeoutMs);
}

export type { BitarooClient };
