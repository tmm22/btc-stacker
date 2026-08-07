import { BitarooClient } from "./bitaroo";

export type ReconciledStatus = "pending" | "filled" | "partial" | "cancelled";

export interface ReconciledOrder {
  amountAUD: number;
  price: number;
  btcReceived: number;
  status: ReconciledStatus;
}

export async function reconcileOrder(
  client: BitarooClient,
  orderId: number
): Promise<ReconciledOrder> {
  const order = await client.getOrder(orderId);

  const filled = parseFloat(order.filled);
  const limitPrice = parseFloat(order.price);

  let btcReceived = Number.isFinite(filled) && filled > 0 ? filled : 0;
  let price = Number.isFinite(limitPrice) && limitPrice > 0 ? limitPrice : 0;
  let amountAUD = price * btcReceived;

  try {
    const fill = await client.getOrderFill(orderId);
    if (fill) {
      btcReceived = fill.btcFilled;
      price = fill.averagePrice;
      amountAUD = fill.audSpent;
    }
  } catch (error) {
    console.error(
      "Failed to load trades for order:",
      error instanceof Error ? error.message : "Unknown error"
    );
  }

  const orderAmount = parseFloat(order.amount);
  let status: ReconciledStatus;

  if (order.cancelled) {
    status = btcReceived > 0 ? "partial" : "cancelled";
  } else if (order.status === "open") {
    status = "pending";
  } else if (btcReceived > 0) {
    status =
      Number.isFinite(orderAmount) && orderAmount > 0 && btcReceived < orderAmount * 0.999
        ? "partial"
        : "filled";
  } else {
    status = "cancelled";
  }

  return { amountAUD, price, btcReceived, status };
}
