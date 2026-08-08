import { describe, expect, test } from "bun:test";
import {
  isOlderHeartbeat,
  summarizeCronResult,
} from "@/convex/cronHealthState";

describe("cron heartbeat state", () => {
  test("separates HTTP success from failed executor jobs", () => {
    expect(
      summarizeCronResult({
        success: true,
        jobsProcessed: 2,
        budgetExhausted: false,
        results: [{ success: true }, { success: false }],
      })
    ).toEqual({
      jobsProcessed: 2,
      failedJobs: 1,
      budgetExhausted: false,
      responseMalformed: false,
      executorSucceeded: false,
    });
  });

  test("treats budget exhaustion as unhealthy without inventing a failed job", () => {
    expect(
      summarizeCronResult({
        success: true,
        jobsProcessed: 1,
        budgetExhausted: true,
        results: [{ success: true }],
      })
    ).toEqual({
      jobsProcessed: 1,
      failedJobs: 0,
      budgetExhausted: true,
      responseMalformed: false,
      executorSucceeded: false,
    });
  });

  test("fails closed on malformed executor responses", () => {
    expect(
      summarizeCronResult({
        success: true,
        jobsProcessed: "2",
        results: [{ success: true }],
      })
    )
      .toEqual({
        jobsProcessed: 0,
        failedJobs: 0,
        budgetExhausted: false,
        responseMalformed: true,
        executorSucceeded: false,
      });

    expect(summarizeCronResult({ success: true, jobsProcessed: 1 })).toMatchObject({
      responseMalformed: true,
      executorSucceeded: false,
    });
    expect(
      summarizeCronResult({ success: true, jobsProcessed: 0, results: "bad" })
    ).toMatchObject({
      responseMalformed: true,
      executorSucceeded: false,
    });
  });

  test("recognizes valid healthy responses", () => {
    expect(
      summarizeCronResult({
        success: true,
        jobsProcessed: 1,
        budgetExhausted: false,
        results: [{ success: true }],
      })
    ).toEqual({
      jobsProcessed: 1,
      failedJobs: 0,
      budgetExhausted: false,
      responseMalformed: false,
      executorSucceeded: true,
    });
  });

  test("older overlapping invocations cannot overwrite newer health", () => {
    expect(isOlderHeartbeat(99, 100)).toBe(true);
    expect(isOlderHeartbeat(100, 100)).toBe(false);
    expect(isOlderHeartbeat(101, 100)).toBe(false);
  });
});
