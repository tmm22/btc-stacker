import { createBitarooClient } from "@/lib/bitaroo";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { decryptCredential, encryptCredential } from "@/lib/crypto";

function requireSecret(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function convexRequest(
  convexUrl: string,
  cronSecret: string,
  path: string,
  body: Record<string, unknown>,
  acceptedStatuses: number[] = [200]
): Promise<Record<string, unknown>> {
  const response = await fetch(`${convexUrl}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!acceptedStatuses.includes(response.status)) {
    throw new Error(`Convex ${path} failed with status ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

async function main(): Promise<void> {
  if (!process.argv.includes("--apply")) {
    throw new Error(
      "Refusing to write. Re-run with --apply after reviewing MULTI-TENANT-PLAN.md §7."
    );
  }
  if (process.env.ACKNOWLEDGE_TENANT_CREDENTIAL_STAGING !== "yes") {
    throw new Error(
      "ACKNOWLEDGE_TENANT_CREDENTIAL_STAGING=yes is required"
    );
  }

  const userId = requireSecret("TARGET_CONVEX_USER_ID");
  const apiKeyId = requireSecret("ROTATION_BITAROO_API_KEY_ID");
  const apiSecret = requireSecret("ROTATION_BITAROO_API_SECRET");
  const cronSecret = requireSecret("CRON_SECRET");
  const convexUrl = getConvexHttpActionsUrl();
  if (!convexUrl) throw new Error("CONVEX_URL is required");

  // Read-only exchange request. No order endpoint is invoked by this script.
  if (!(await createBitarooClient(`${apiKeyId}.${apiSecret}`).testConnection())) {
    throw new Error("Replacement Bitaroo credential validation failed");
  }

  let credential = (
    await convexRequest(convexUrl, cronSecret, "/credentials/get", { userId })
  ).credential as
    | {
        _id: string;
        userId: string;
        encryptedApiKey: string;
        encryptedApiSecret: string;
        verifiedAt?: number;
      }
    | null;

  if (!credential) {
    const created = await convexRequest(
      convexUrl,
      cronSecret,
      "/credentials/create-pending",
      { userId }
    );
    const credentialId = created.credentialId;
    if (typeof credentialId !== "string") {
      throw new Error("Convex did not return a credential ID");
    }
    credential = {
      _id: credentialId,
      userId,
      encryptedApiKey: "pending",
      encryptedApiSecret: "pending",
    };
  }

  if (credential.userId !== userId) {
    throw new Error("Credential ownership mismatch");
  }
  if (credential.verifiedAt !== undefined) {
    throw new Error("Destination already has a verified credential");
  }

  const keyContext = {
    userId,
    credentialId: credential._id,
    purpose: "bitaroo_api_key" as const,
  };
  const secretContext = {
    userId,
    credentialId: credential._id,
    purpose: "bitaroo_api_secret" as const,
  };
  const encryptedApiKey = encryptCredential(apiKeyId, keyContext);
  const encryptedApiSecret = encryptCredential(apiSecret, secretContext);

  await convexRequest(convexUrl, cronSecret, "/credentials/rotate", {
    id: credential._id,
    userId,
    expectedEncryptedApiKey: credential.encryptedApiKey,
    expectedEncryptedApiSecret: credential.encryptedApiSecret,
    encryptedApiKey,
    encryptedApiSecret,
  });

  const reread = (
    await convexRequest(convexUrl, cronSecret, "/credentials/get", { userId })
  ).credential as typeof credential;
  if (
    !reread ||
    reread._id !== credential._id ||
    reread.encryptedApiKey !== encryptedApiKey ||
    reread.encryptedApiSecret !== encryptedApiSecret ||
    decryptCredential(reread.encryptedApiKey, keyContext) !== apiKeyId ||
    decryptCredential(reread.encryptedApiSecret, secretContext) !== apiSecret
  ) {
    throw new Error("Stored credential failed ciphertext read/decrypt verification");
  }

  await convexRequest(convexUrl, cronSecret, "/credentials/verify", {
    id: credential._id,
    userId,
    expectedEncryptedApiKey: encryptedApiKey,
    expectedEncryptedApiSecret: encryptedApiSecret,
  });

  console.log(
    "Tenant credentials validated, AAD-sealed, read-back verified, and marked verified. No secret or ciphertext was printed."
  );
}

main().catch((error) => {
  console.error(
    "Tenant credential staging failed:",
    error instanceof Error ? error.message : "Unknown error"
  );
  process.exitCode = 1;
});
