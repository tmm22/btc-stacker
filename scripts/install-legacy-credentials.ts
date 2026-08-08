import { createBitarooClient } from "@/lib/bitaroo";
import { getConvexHttpActionsUrl } from "@/lib/convex-http";
import { encrypt } from "@/lib/crypto";

function requireSecret(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

async function main(): Promise<void> {
  if (!process.argv.includes("--apply")) {
    throw new Error(
      "Refusing to write. Re-run with --apply after reviewing MULTI-TENANT-PLAN.md §4.1."
    );
  }

  if (process.env.ACKNOWLEDGE_SINGLE_USER_LEGACY_UPSERT !== "yes") {
    throw new Error(
      "ACKNOWLEDGE_SINGLE_USER_LEGACY_UPSERT=yes is required for this pre-migration tool"
    );
  }

  const apiKeyId = requireSecret("ROTATION_BITAROO_API_KEY_ID");
  const apiSecret = requireSecret("ROTATION_BITAROO_API_SECRET");
  const cronSecret = requireSecret("CRON_SECRET");
  const convexUrl = getConvexHttpActionsUrl();

  if (!convexUrl) {
    throw new Error("CONVEX_URL is required");
  }

  // This is a read-only balance request. It verifies the replacement credential
  // before the old Bitaroo key is revoked; it never invokes an order endpoint.
  const valid = await createBitarooClient(`${apiKeyId}.${apiSecret}`).testConnection();
  if (!valid) {
    throw new Error("Replacement Bitaroo credential validation failed");
  }

  const response = await fetch(`${convexUrl}/keys/upsert`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      encryptedApiKey: encrypt(apiKeyId),
      encryptedApiSecret: encrypt(apiSecret),
    }),
  });

  if (!response.ok) {
    throw new Error(`Convex rejected the credential update with status ${response.status}`);
  }

  console.log(
    "Replacement credentials validated and persisted. No credential or ciphertext was printed."
  );
}

main().catch((error) => {
  console.error(
    "Legacy credential installation failed:",
    error instanceof Error ? error.message : "Unknown error"
  );
  process.exitCode = 1;
});
