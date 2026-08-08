import { NextRequest, NextResponse } from "next/server";
import {
  createBitarooClient,
  BitarooApiError,
  TAKER_FEE_RATE,
  BALANCE_SAFETY_MARGIN,
} from "@/lib/bitaroo";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { reconcileOrder } from "@/lib/order-reconciliation";
import {
  rotateCiphertextIfNeeded,
  rotateCredentialCiphertextIfNeeded,
} from "@/lib/crypto";
import { fetchMarketDataWithAth } from "@/lib/ath";
import { executeStrategy, StrategyType, StrategyConfig } from "@/lib/strategies";

const DEFAULT_SLIPPAGE_PERCENT = 1;
const EXECUTION_BUDGET_MS = 45000;
const FAILURE_REARM_DELAY_MS = 15 * 60 * 1000;
const CREDENTIAL_ROTATION_TIMEOUT_MS = 2000;

export const maxDuration = 60;

interface DueJob {
  attemptKey: string;
  job: {
    _id: string;
    userId: string;
    strategyId: string;
    cronExpression: string;
    enabled: boolean;
    nextRun: number;
    lastRun?: number;
  };
  user: {
    _id: string;
    tradingEnabled?: boolean;
    credentialId?: string;
    credentialSource?: "legacy" | "exchangeCredentials";
    encryptedApiKey?: string;
    encryptedApiSecret?: string;
    verifiedAt?: number;
  } | null;
  strategy: {
    _id: string;
    userId: string;
    type: StrategyType;
    enabled: boolean;
    config: StrategyConfig;
    lastRun?: number;
  } | null;
}

type PurchaseStatus = "pending" | "filled" | "partial" | "cancelled" | "failed";

interface ExecutionResult {
  jobId: string;
  success: boolean;
  executed: boolean;
  // Only set on failures that provably happened before the order POST was sent and
  // that a retry could plausibly resolve. See the re-arm rules below.
  rearmable?: boolean;
  orderId?: number;
  amountAUD?: number;
  price?: number;
  btcReceived?: number;
  status?: PurchaseStatus;
  error?: string;
  reason?: string;
}

interface PurchasePayload {
  amountAUD: number;
  price: number;
  btcReceived: number;
  orderId: string;
  status: PurchaseStatus;
}

interface RecordExecutionPayload {
  attemptKey: string;
  jobId: string;
  finalize?: boolean;
  failure?: { error: string };
  rearmAt?: number;
  purchase?: PurchasePayload;
}

async function claimDueJobs(
  convexUrl: string,
  cronSecret: string,
  limit: number
): Promise<DueJob[]> {
  const response = await fetch(`${convexUrl}/cron/claim-due`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ limit }),
  });

  if (!response.ok) {
    throw new Error(`Failed to claim due jobs: ${response.status}`);
  }

  const data = await response.json();
  return data.jobs || [];
}

async function recordExecution(
  convexUrl: string,
  cronSecret: string,
  payload: RecordExecutionPayload
): Promise<boolean> {
  // Reporting is idempotent under (jobId, attemptKey), unlike exchange order
  // placement. A bounded retry here narrows the window in which a placed order
  // is missing from history without ever re-sending the Bitaroo order.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`${convexUrl}/cron/record-execution`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cronSecret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (response.ok) return true;

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === 3) {
        console.error("Failed to record execution:", response.status);
        return false;
      }
    } catch (error) {
      if (attempt === 3) {
        console.error(
          "Failed to record execution:",
          error instanceof Error ? error.message : "Unknown error"
        );
        return false;
      }
    }
  }

  return false;
}

async function compareAndSwapLegacyRotation(
  convexUrl: string,
  cronSecret: string,
  payload: {
    id: string;
    expectedEncryptedApiKey: string;
    expectedEncryptedApiSecret: string;
    encryptedApiKey: string;
    encryptedApiSecret: string;
  },
  signal: AbortSignal
): Promise<void> {
  const response = await fetch(`${convexUrl}/keys/rotate-legacy`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });

  // A stale save (409) or completed adoption (404) is an expected CAS loss.
  if (!response.ok && response.status !== 409 && response.status !== 404) {
    console.error("Failed to rotate stored keys:", response.status);
  }
}

async function compareAndSwapCredentialRotation(
  convexUrl: string,
  cronSecret: string,
  payload: {
    id: string;
    userId: string;
    expectedEncryptedApiKey: string;
    expectedEncryptedApiSecret: string;
    encryptedApiKey: string;
    encryptedApiSecret: string;
  },
  signal: AbortSignal
): Promise<void> {
  const response = await fetch(`${convexUrl}/credentials/rotate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });

  // A 409 is an expected compare-and-swap loss to a newer credential save.
  // Never retry it and never expose either ciphertext in logs.
  if (!response.ok && response.status !== 409) {
    console.error("Failed to rotate stored tenant credentials:", response.status);
  }
}

export async function runBestEffortCredentialRotation(
  rotation: (signal: AbortSignal) => Promise<void>,
  timeoutMs = CREDENTIAL_ROTATION_TIMEOUT_MS
): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    await rotation(controller.signal);
  } catch {
    // Key rotation is housekeeping after a credential has already authenticated.
    // It must never invalidate plaintext, consume a claimed slot, or gate an order.
    console.error("Credential rotation deferred");
  } finally {
    clearTimeout(timeout);
  }
}

async function executeJob(
  job: DueJob,
  fullApiKey: string | null,
  recordPurchase: (purchase: PurchasePayload) => Promise<void>
): Promise<ExecutionResult> {
  const { job: jobData, user, strategy } = job;

  if (!user || !strategy || !fullApiKey || user.tradingEnabled === false) {
    // Credentials that cannot be decrypted do not heal on a retry; only a new key does.
    return {
      jobId: jobData._id,
      success: false,
      executed: false,
      rearmable: false,
      error:
        user?.tradingEnabled === false
          ? "Trading is disabled for this user"
          : "Missing user, strategy, or credential data",
    };
  }

  if (!strategy.enabled) {
    return {
      jobId: jobData._id,
      success: true,
      executed: false,
      reason: "Strategy is disabled",
    };
  }

  // Flipped immediately before buyWithAUD. Everything from that point on is ambiguous:
  // a thrown error may still have left an order on the exchange, so the attempt must
  // never be retried. Only failures raised while this is false may be re-armed.
  let orderAttempted = false;

  try {
    const client = createBitarooClient(fullApiKey);
    const marketData = await fetchMarketDataWithAth(fullApiKey);

    const result = executeStrategy(
      strategy.type,
      strategy.config,
      marketData
    );

    if (!result.shouldBuy) {
      // A strategy that could not read its indicator has not run, it has been skipped.
      // Reporting it as a failure both records the reason on the job and re-arms it, so
      // a market-data outage costs a delay rather than the whole scheduled slot.
      if (result.degraded) {
        return {
          jobId: jobData._id,
          success: false,
          executed: false,
          rearmable: true,
          error: result.reason,
        };
      }

      return {
        jobId: jobData._id,
        success: true,
        executed: false,
        reason: result.reason,
      };
    }

    const balances = await client.getBalances();
    const audBalance = balances.find(
      (b) => b.assetSymbol.toLowerCase() === "aud"
    );
    const availableAUD = parseFloat(audBalance?.available || "0");

    const requiredAUD =
      result.amountAUD * (1 + TAKER_FEE_RATE + BALANCE_SAFETY_MARGIN);

    if (availableAUD < requiredAUD) {
      const shortfall = requiredAUD - availableAUD;
      // Only a deposit fixes this, so retrying every few minutes would just burn the
      // cron budget until the next scheduled slot.
      return {
        jobId: jobData._id,
        success: false,
        executed: false,
        rearmable: false,
        error: `Insufficient balance. Available: $${availableAUD.toFixed(2)}, Required: $${requiredAUD.toFixed(2)} (order plus exchange fee), Shortfall: $${shortfall.toFixed(2)}`,
      };
    }

    orderAttempted = true;
    const order = await client.buyWithAUD(
      String(result.amountAUD),
      DEFAULT_SLIPPAGE_PERCENT
    );

    const priceWithSlippage = marketData.price * (1 + DEFAULT_SLIPPAGE_PERCENT / 100);

    let amountAUD = result.amountAUD;
    let price = priceWithSlippage;
    let btcReceived = result.amountAUD / priceWithSlippage;
    let status: PurchaseStatus = "pending";

    // Reconciliation costs several more Bitaroo calls inside a 60s function budget.
    // Record the order first so an overrun can never leave spent money unrecorded.
    await recordPurchase({
      amountAUD,
      price,
      btcReceived,
      orderId: String(order.orderId),
      status,
    });

    try {
      const reconciled = await reconcileOrder(client, order.orderId);
      status = reconciled.status;

      if (reconciled.btcReceived > 0) {
        amountAUD = reconciled.amountAUD;
        price = reconciled.price;
        btcReceived = reconciled.btcReceived;
      } else if (status === "cancelled") {
        amountAUD = 0;
        btcReceived = 0;
      }
    } catch (error) {
      console.error(
        "Failed to look up placed order:",
        error instanceof Error ? error.message : "Unknown error"
      );
    }

    return {
      jobId: jobData._id,
      success: true,
      executed: true,
      orderId: order.orderId,
      amountAUD,
      price,
      btcReceived,
      status,
    };
  } catch (error) {
    const message = error instanceof BitarooApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : "Unknown error";

    return {
      jobId: jobData._id,
      success: false,
      executed: false,
      rearmable: !orderAttempted,
      error: message,
    };
  }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error("CRON_SECRET environment variable is not configured");
    return NextResponse.json(
      { error: "Server configuration error" },
      { status: 500 }
    );
  }

  const authHeader = request.headers.get("Authorization");

  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  const convexUrl = getConvexHttpActionsUrl();

  if (!convexUrl) {
    console.error("CONVEX_URL environment variable is not configured");
    return NextResponse.json(
      { error: "Server configuration error" },
      { status: 500 }
    );
  }

  try {
    const results: ExecutionResult[] = [];
    const startedAt = Date.now();
    let budgetExhausted = false;

    // Claim one job at a time. Claiming advances nextRun before the order is placed,
    // so anything claimed but not executed is skipped until its next scheduled run.
    // Claiming singly bounds that loss to the job actually in flight.
    for (;;) {
      if (Date.now() - startedAt > EXECUTION_BUDGET_MS) {
        budgetExhausted = true;
        console.error("Execution budget exhausted; remaining due jobs deferred to the next tick");
        break;
      }

      const batch = await claimDueJobs(convexUrl, cronSecret, 1);
      const dueJob = batch[0];

      if (!dueJob) {
        break;
      }

      let fullApiKey: string | null = null;
      let pendingCredentialRotation:
        | ((signal: AbortSignal) => Promise<void>)
        | null = null;

      if (
        dueJob.user?.credentialSource === "exchangeCredentials" &&
        dueJob.user.credentialId &&
        dueJob.user.encryptedApiKey !== undefined &&
        dueJob.user.encryptedApiSecret !== undefined &&
        dueJob.user.verifiedAt !== undefined &&
        dueJob.user.tradingEnabled === true
      ) {
        try {
          const expectedEncryptedApiKey = dueJob.user.encryptedApiKey;
          const expectedEncryptedApiSecret = dueJob.user.encryptedApiSecret;
          const keyIdRotated = rotateCredentialCiphertextIfNeeded(
            expectedEncryptedApiKey,
            {
              userId: dueJob.user._id,
              credentialId: dueJob.user.credentialId,
              purpose: "bitaroo_api_key",
            }
          );
          const secretRotated = rotateCredentialCiphertextIfNeeded(
            expectedEncryptedApiSecret,
            {
              userId: dueJob.user._id,
              credentialId: dueJob.user.credentialId,
              purpose: "bitaroo_api_secret",
            }
          );
          fullApiKey = `${keyIdRotated.plaintext}.${secretRotated.plaintext}`;
          if (keyIdRotated.rotatedCiphertext || secretRotated.rotatedCiphertext) {
            const rotationPayload = {
              id: dueJob.user.credentialId,
              userId: dueJob.user._id,
              expectedEncryptedApiKey,
              expectedEncryptedApiSecret,
              encryptedApiKey:
                keyIdRotated.rotatedCiphertext ?? expectedEncryptedApiKey,
              encryptedApiSecret:
                secretRotated.rotatedCiphertext ?? expectedEncryptedApiSecret,
            };
            pendingCredentialRotation = (signal) =>
              compareAndSwapCredentialRotation(
                convexUrl,
                cronSecret,
                rotationPayload,
                signal
              );
          }
        } catch (error) {
          console.error(
            "Failed to decrypt stored API credentials:",
            error instanceof Error ? error.message : "Unknown error"
          );
          fullApiKey = null;
        }
      } else if (
        dueJob.user?.credentialSource === "legacy" &&
        dueJob.user.encryptedApiKey !== undefined &&
        dueJob.user.encryptedApiSecret !== undefined
      ) {
        try {
          const keyIdRotated = rotateCiphertextIfNeeded(
            dueJob.user.encryptedApiKey
          );
          const secretRotated = rotateCiphertextIfNeeded(
            dueJob.user.encryptedApiSecret
          );
          fullApiKey = `${keyIdRotated.plaintext}.${secretRotated.plaintext}`;
          if (keyIdRotated.rotatedCiphertext || secretRotated.rotatedCiphertext) {
            const rotationPayload = {
              id: dueJob.user._id,
              expectedEncryptedApiKey: dueJob.user.encryptedApiKey,
              expectedEncryptedApiSecret: dueJob.user.encryptedApiSecret,
              encryptedApiKey:
                keyIdRotated.rotatedCiphertext ?? dueJob.user.encryptedApiKey,
              encryptedApiSecret:
                secretRotated.rotatedCiphertext ??
                dueJob.user.encryptedApiSecret,
            };
            pendingCredentialRotation = (signal) =>
              compareAndSwapLegacyRotation(
                convexUrl,
                cronSecret,
                rotationPayload,
                signal
              );
          }
        } catch (error) {
          console.error(
            "Failed to decrypt stored API credentials:",
            error instanceof Error ? error.message : "Unknown error"
          );
          fullApiKey = null;
        }
      }

      const recordPurchase = async (purchase: PurchasePayload): Promise<void> => {
        const recorded = await recordExecution(convexUrl, cronSecret, {
          attemptKey: dueJob.attemptKey,
          jobId: dueJob.job._id,
          purchase,
        });

        if (!recorded) {
          // orderAttempted is already true, so executeJob will surface this as a
          // non-rearmable failure. The final report can then finalize any pending
          // row that one of the idempotent attempts may have committed.
          throw new Error("Placed order could not be recorded");
        }
      };

      const result = await executeJob(dueJob, fullApiKey, recordPurchase);
      results.push(result);

      const payload: RecordExecutionPayload = {
        attemptKey: dueJob.attemptKey,
        jobId: dueJob.job._id,
        finalize: true,
      };

      // Same attemptKey as the pre-reconciliation record, so this refines that attempt
      // rather than creating a second purchase row.
      if (dueJob.strategy && dueJob.user && result.executed && result.orderId !== undefined) {
        payload.purchase = {
          amountAUD: result.amountAUD!,
          price: result.price!,
          btcReceived: result.btcReceived!,
          orderId: String(result.orderId),
          status: result.status ?? "pending",
        };
      }

      if (!result.success) {
        payload.failure = { error: result.error ?? "Unknown error" };

        // claimDue advanced nextRun before the order was attempted, so a transient
        // failure would otherwise skip the entire slot. Only executeJob knows whether
        // the failure happened before the order POST was sent - a missing orderId does
        // not prove it, because a timeout or dropped connection can leave an accepted
        // order behind. Convex caps how many times a job re-arms in a row.
        if (result.rearmable) {
          payload.rearmAt = Date.now() + FAILURE_REARM_DELAY_MS;
        }
      }

      let recorded = false;
      try {
        recorded = await recordExecution(convexUrl, cronSecret, payload);
      } catch (error) {
        console.error(
          "Failed to record execution:",
          error instanceof Error ? error.message : "Unknown error"
        );
      }

      if (!recorded) {
        result.success = false;
        result.error = result.error ?? "Failed to record execution";
      }

      // Rotation runs only after the claimed attempt has executed and its final
      // outcome has been reported. A timeout or network failure cannot skip a buy.
      if (pendingCredentialRotation) {
        await runBestEffortCredentialRotation(pendingCredentialRotation);
      }
    }

    if (results.length === 0) {
      return NextResponse.json({
        success: true,
        message: "No due jobs to execute",
        timestamp: Date.now(),
        jobsProcessed: 0,
      });
    }

    return NextResponse.json({
      success: true,
      timestamp: Date.now(),
      jobsProcessed: results.length,
      budgetExhausted,
      results,
    });
  } catch (error) {
    console.error(
      "Cron execution error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      { error: "Cron execution failed" },
      { status: 500 }
    );
  }
}
