export type PurchaseStatus =
  | "pending"
  | "filled"
  | "partial"
  | "cancelled"
  | "failed";

// Reports can arrive more than once because the executor records immediately
// after order placement, then refines the row after reconciliation. Only allow
// transitions that add certainty; terminal outcomes cannot be overwritten by a
// late or contradictory report.
export function canRefinePurchaseStatus(
  current: PurchaseStatus,
  incoming: PurchaseStatus
): boolean {
  if (current === incoming) return true;
  if (current === "pending") return true;
  return current === "partial" && incoming === "filled";
}

export function isSameExchangeOrder(
  recordedOrderId: string,
  incomingOrderId: string
): boolean {
  return recordedOrderId === incomingOrderId;
}

export function canRearmAttempt(
  hasRecordedPurchase: boolean,
  includesPurchase: boolean
): boolean {
  return !hasRecordedPurchase && !includesPurchase;
}

export function shouldFinalizeAttempt(
  explicitlyFinalized: boolean,
  includesPurchase: boolean
): boolean {
  return explicitlyFinalized || !includesPurchase;
}
