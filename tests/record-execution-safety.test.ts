import { describe, expect, test } from "bun:test";
import { resolve } from "path";
import {
  canRearmAttempt,
  canRefinePurchaseStatus,
  isSameExchangeOrder,
  shouldFinalizeAttempt,
} from "@/convex/executionReporting";

const projectRoot = resolve(import.meta.dir, "..");

async function read(relativePath: string): Promise<string> {
  return await Bun.file(resolve(projectRoot, relativePath)).text();
}

describe("execution reporting safety", () => {
  test("the atomic mutation validates the current claim and derives ownership", async () => {
    const source = await read("convex/scheduledJobs.ts");
    const mutation = source.slice(source.indexOf("export const recordExecution"));

    expect(mutation).toContain("job.lastAttemptKey !== args.attemptKey");
    expect(mutation).toContain("strategy.userId !== job.userId");
    expect(mutation).toContain("userId: job.userId");
    expect(mutation).toContain("strategyId: job.strategyId");
    expect(mutation).toContain('reason: "attempt_owner_mismatch"');
  });

  test("the HTTP action performs one mutation for the whole report", async () => {
    const source = await read("convex/http.ts");
    const start = source.indexOf('path: "/cron/record-execution"');
    const end = source.indexOf('path: "/ath"', start);
    const route = source.slice(start, end);

    expect(route).toContain("internal.scheduledJobs.recordExecution");
    expect(route).not.toContain("internal.purchases.create");
    expect(route).not.toContain("internal.strategies.updateLastRunInternal");
    expect(route).not.toContain("internal.scheduledJobs.recordOutcome");
  });

  test("the Next executor no longer sends caller-controlled tenant IDs", async () => {
    const source = await read("app/api/cron/route.ts");
    const start = source.indexOf("interface PurchasePayload");
    const end = source.indexOf("interface RecordExecutionPayload", start);
    const purchasePayload = source.slice(start, end);

    expect(purchasePayload).not.toContain("userId");
    expect(purchasePayload).not.toContain("strategyId");
    expect(purchasePayload).not.toContain("strategyType");
    expect(source).toContain("jobId: string");
  });

  test("purchase refinement is monotonic", () => {
    expect(canRefinePurchaseStatus("pending", "partial")).toBe(true);
    expect(canRefinePurchaseStatus("pending", "filled")).toBe(true);
    expect(canRefinePurchaseStatus("partial", "filled")).toBe(true);
    expect(canRefinePurchaseStatus("filled", "pending")).toBe(false);
    expect(canRefinePurchaseStatus("filled", "partial")).toBe(false);
    expect(canRefinePurchaseStatus("cancelled", "filled")).toBe(false);
    expect(canRefinePurchaseStatus("failed", "pending")).toBe(false);
  });

  test("one attempt cannot switch exchange order identity", () => {
    expect(isSameExchangeOrder("123", "123")).toBe(true);
    expect(isSameExchangeOrder("123", "456")).toBe(false);
  });

  test("a recorded order can never be re-armed", () => {
    expect(canRearmAttempt(false, false)).toBe(true);
    expect(canRearmAttempt(true, false)).toBe(false);
    expect(canRearmAttempt(false, true)).toBe(false);
  });

  test("final reports and no-purchase outcomes finalize attempts", () => {
    expect(shouldFinalizeAttempt(false, true)).toBe(false);
    expect(shouldFinalizeAttempt(true, true)).toBe(true);
    expect(shouldFinalizeAttempt(false, false)).toBe(true);
  });

  test("the executor explicitly finalizes its second report", async () => {
    const source = await read("app/api/cron/route.ts");
    expect(source).toContain("finalize: true");
    expect(source).toContain("Placed order could not be recorded");
  });

  test("reporting retries are scoped away from order placement", async () => {
    const source = await read("app/api/cron/route.ts");
    const reportStart = source.indexOf("async function recordExecution");
    const orderStart = source.indexOf("async function executeJob", reportStart);
    const reporting = source.slice(reportStart, orderStart);

    expect(reporting).toContain("attempt <= 3");
    expect(reporting).toContain("/cron/record-execution");
    expect(reporting).not.toContain("buyWithAUD");
  });
});
