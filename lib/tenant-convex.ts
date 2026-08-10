import "server-only";

import { ConvexHttpClient } from "convex/browser";
import { getConvexClientUrl } from "@/lib/convex-http";

export type RequestFetch = (
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1]
) => ReturnType<typeof globalThis.fetch>;

/**
 * Build a new authenticated Convex client for one server request.
 *
 * ConvexHttpClient is stateful because it retains authentication. Never cache,
 * memoize, or export a shared instance of this client.
 */
export function createTenantConvexClient(
  accessToken: string,
  requestFetch?: RequestFetch
): ConvexHttpClient {
  if (!accessToken.trim()) {
    throw new Error("A WorkOS access token is required");
  }

  const convexUrl = getConvexClientUrl();
  if (!convexUrl) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL is not configured");
  }

  const fetchImpl = requestFetch ?? globalThis.fetch;
  const noStoreFetch = ((input, init) =>
    fetchImpl(input, { ...init, cache: "no-store" })) as typeof globalThis.fetch;

  return new ConvexHttpClient(convexUrl, {
    auth: accessToken,
    logger: false,
    fetch: noStoreFetch,
  });
}
