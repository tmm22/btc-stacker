import { describe, test, expect } from "bun:test";
import { resolveRearmNextRun, resolveRearmAttempt } from "../convex/scheduledJobs";

const NOW = 1_700_000_000_000;
const NEXT_RUN = NOW + 60 * 60 * 1000;

describe("resolveRearmNextRun", () => {
  test("moves nextRun earlier when the rearm is in the future and before nextRun", () => {
    expect(resolveRearmNextRun(NEXT_RUN, NOW + 5 * 60 * 1000, NOW)).toBe(NOW + 5 * 60 * 1000);
  });

  test("never moves nextRun later", () => {
    expect(resolveRearmNextRun(NEXT_RUN, NEXT_RUN + 1, NOW)).toBeNull();
  });

  test("ignores a rearm equal to the current nextRun", () => {
    expect(resolveRearmNextRun(NEXT_RUN, NEXT_RUN, NOW)).toBeNull();
  });

  test("ignores a rearm in the past or at now", () => {
    expect(resolveRearmNextRun(NEXT_RUN, NOW - 1, NOW)).toBeNull();
    expect(resolveRearmNextRun(NEXT_RUN, NOW, NOW)).toBeNull();
  });

  test("ignores non-finite rearm values", () => {
    expect(resolveRearmNextRun(NEXT_RUN, Number.NaN, NOW)).toBeNull();
    expect(resolveRearmNextRun(NEXT_RUN, Number.POSITIVE_INFINITY, NOW)).toBeNull();
    expect(resolveRearmNextRun(NEXT_RUN, Number.NEGATIVE_INFINITY, NOW)).toBeNull();
  });

  test("rearms an already-overdue job only when that pulls the run earlier", () => {
    const overdue = NOW - 1000;
    expect(resolveRearmNextRun(overdue, NOW + 1000, NOW)).toBeNull();
  });
});

describe("resolveRearmAttempt", () => {
  const REARM_AT = NOW + 15 * 60 * 1000;

  test("counts a first re-arm", () => {
    expect(resolveRearmAttempt({ nextRun: NEXT_RUN }, REARM_AT, NOW)).toEqual({
      nextRun: REARM_AT,
      rearmCount: 1,
    });
  });

  test("stops re-arming once the chain hits the cap", () => {
    const job = { nextRun: NEXT_RUN, rearmCount: 3, lastRearmAt: NOW - 60_000 };
    expect(resolveRearmAttempt(job, REARM_AT, NOW)).toBeNull();
  });

  test("starts a new chain once the previous one has gone quiet", () => {
    const job = {
      nextRun: NEXT_RUN,
      rearmCount: 3,
      lastRearmAt: NOW - 7 * 60 * 60 * 1000,
    };
    expect(resolveRearmAttempt(job, REARM_AT, NOW)).toEqual({
      nextRun: REARM_AT,
      rearmCount: 1,
    });
  });

  test("still refuses to move nextRun later", () => {
    const job = { nextRun: NEXT_RUN, rearmCount: 0, lastRearmAt: NOW - 1000 };
    expect(resolveRearmAttempt(job, NEXT_RUN + 1000, NOW)).toBeNull();
  });
});
