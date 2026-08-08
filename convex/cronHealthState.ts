export interface CronResultSummary {
  jobsProcessed: number;
  failedJobs: number;
  budgetExhausted: boolean;
  responseMalformed: boolean;
  executorSucceeded: boolean;
}

export function summarizeCronResult(result: unknown): CronResultSummary {
  const value =
    typeof result === "object" && result !== null
      ? (result as Record<string, unknown>)
      : {};
  const executionResults = Array.isArray(value.results) ? value.results : [];
  const entriesValid = executionResults.every(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { success?: unknown }).success === "boolean"
  );
  const failedJobs = executionResults.filter(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      (entry as { success?: unknown }).success === false
  ).length;
  const jobsProcessedValid =
    typeof value.jobsProcessed === "number" &&
    Number.isFinite(value.jobsProcessed) &&
    Number.isInteger(value.jobsProcessed) &&
    value.jobsProcessed >= 0;
  const jobsProcessed = jobsProcessedValid ? (value.jobsProcessed as number) : 0;
  const resultsValid =
    jobsProcessed === 0
      ? value.results === undefined ||
        (Array.isArray(value.results) && executionResults.length === 0)
      : Array.isArray(value.results) && executionResults.length === jobsProcessed;
  const budgetValid =
    value.budgetExhausted === undefined ||
    typeof value.budgetExhausted === "boolean";
  const budgetExhausted = value.budgetExhausted === true;
  const responseMalformed =
    value.success !== true ||
    !jobsProcessedValid ||
    !resultsValid ||
    !entriesValid ||
    !budgetValid;

  return {
    jobsProcessed,
    failedJobs,
    budgetExhausted,
    responseMalformed,
    executorSucceeded:
      !responseMalformed && failedJobs === 0 && !budgetExhausted,
  };
}

export function isOlderHeartbeat(
  incomingTriggeredAt: number,
  currentTriggeredAt: number
): boolean {
  return incomingTriggeredAt < currentTriggeredAt;
}
