import "server-only";

import { api } from "@/convex/_generated/api";
import {
  convexUrlsReferToSameDeployment,
  getConvexClientUrl,
  getConvexHttpActionsUrl,
} from "@/lib/convex-http";
import { decryptCredential } from "@/lib/crypto";
import {
  createTenantConvexClient,
  type RequestFetch,
} from "@/lib/tenant-convex";

interface CredentialLocator {
  userId: string;
  credentialId: string | null;
  credentialVerified: boolean;
}

interface StoredCredential {
  _id: string;
  userId: string;
  encryptedApiKey: string;
  encryptedApiSecret: string;
  verifiedAt: number;
}

function isStoredCredential(value: unknown): value is StoredCredential {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate._id === "string" &&
    typeof candidate.userId === "string" &&
    typeof candidate.encryptedApiKey === "string" &&
    candidate.encryptedApiKey.startsWith("v2:") &&
    typeof candidate.encryptedApiSecret === "string" &&
    candidate.encryptedApiSecret.startsWith("v2:") &&
    typeof candidate.verifiedAt === "number" &&
    Number.isFinite(candidate.verifiedAt)
  );
}

/**
 * Resolve one authenticated tenant's Bitaroo credential entirely on the server.
 * No caller supplies a tenant/document ID, and no ciphertext is returned through
 * a public Convex function or logged by this module.
 */
export async function resolveTenantBitarooApiKey(
  accessToken: string,
  requestFetch: RequestFetch = globalThis.fetch
): Promise<string> {
  const convexClientUrl = getConvexClientUrl();
  const convexActionsUrl = getConvexHttpActionsUrl();
  const cronSecret = process.env.CRON_SECRET;
  if (!convexClientUrl || !convexActionsUrl || !cronSecret) {
    throw new Error("Tenant credential storage is not configured");
  }
  if (!convexUrlsReferToSameDeployment(convexClientUrl, convexActionsUrl)) {
    throw new Error("Convex client and actions URLs target different deployments");
  }

  const convex = createTenantConvexClient(accessToken, requestFetch);
  const locator: CredentialLocator = await convex.query(
    api.tenantQueries.getCredentialLocator,
    {}
  );
  if (!locator.credentialId || locator.credentialVerified !== true) {
    throw new Error("Verified tenant credentials are unavailable");
  }

  const response = await requestFetch(`${convexActionsUrl}/credentials/get`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ userId: locator.userId }),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Tenant credential read failed with status ${response.status}`);
  }

  const payload = (await response.json()) as { credential?: unknown };
  if (!isStoredCredential(payload.credential)) {
    throw new Error("Tenant credential response is invalid");
  }

  const credential = payload.credential;
  if (
    credential.userId !== locator.userId ||
    credential._id !== locator.credentialId
  ) {
    throw new Error("Tenant credential ownership mismatch");
  }

  const keyId = decryptCredential(credential.encryptedApiKey, {
    userId: locator.userId,
    credentialId: locator.credentialId,
    purpose: "bitaroo_api_key",
  });
  const secret = decryptCredential(credential.encryptedApiSecret, {
    userId: locator.userId,
    credentialId: locator.credentialId,
    purpose: "bitaroo_api_secret",
  });

  if (!keyId || !secret) {
    throw new Error("Tenant credential plaintext is invalid");
  }
  return `${keyId}.${secret}`;
}
