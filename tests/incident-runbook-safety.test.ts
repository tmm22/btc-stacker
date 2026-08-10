import { describe, expect, test } from "bun:test";
import { resolve } from "path";

const runbookPath = resolve(
  import.meta.dir,
  "../docs/INCIDENT-RESPONSE-AND-KEY-REVOCATION.md"
);
const bitarooReviewPath = resolve(
  import.meta.dir,
  "../docs/BITAROO-ACCESS-AND-TERMS-REVIEW.md"
);
const legalRequirementsPath = resolve(
  import.meta.dir,
  "../docs/TERMS-PRIVACY-AND-RISK-REQUIREMENTS.md"
);
const workosRecoveryPath = resolve(
  import.meta.dir,
  "../docs/WORKOS-AUTH-RECOVERY.md"
);
const readmePath = resolve(import.meta.dir, "../README.md");

function normalizeMarkdown(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

describe("incident-response documentation preserves financial safety", () => {
  test("prohibits dangerous production probes and ambiguous order retries", async () => {
    const runbook = normalizeMarkdown(await Bun.file(runbookPath).text());

    expect(runbook).toContain("Never run `/api/cron` with a valid `CRON_SECRET`");
    expect(runbook).toContain("Never retry an order after a timeout");
    expect(runbook).toContain("Reconcile from the exchange instead");
    expect(runbook).toContain("Never recreate or replay a claimed scheduled run");
    expect(runbook).toContain("There is no generic “retry,” “re-run,” or “catch up” operation");
    expect(runbook).toContain("The installer must make only a read-only balance request");
    expect(runbook).toContain("legacy installer currently receives only Convex's success/user ID acknowledgement");
    expect(runbook).toContain("Current blocker:");
    expect(runbook).toContain("do not revoke the old key after the legacy installer alone");
    expect(runbook).toContain("value-free post-write verification path");
    expect(runbook).toContain("pause Convex before the credential write");
    expect(runbook).toContain("Keep Convex paused after the write");
    expect(runbook).toContain("A real order is never a credential test");
  });

  test("keeps credential rotation ordered and secrets out of retained output", async () => {
    const runbook = normalizeMarkdown(await Bun.file(runbookPath).text());
    const store = runbook.indexOf("persist both encrypted parts");
    const verify = runbook.indexOf("value-free post-write verification path");
    const revoke = runbook.indexOf("may the old key be revoked");

    expect(store).toBeGreaterThan(-1);
    expect(verify).toBeGreaterThan(store);
    expect(revoke).toBeGreaterThan(verify);
    expect(runbook).toContain("Never put a secret, ciphertext, token, cookie, MFA seed");
    expect(runbook).toContain("Never overwrite the only decrypt key");
    expect(runbook).toContain("Vercel environment changes apply only to a new deployment");
    expect(runbook).toContain("Pause the Convex production deployment immediately");
    expect(runbook).toContain("Rotate the production Convex `CRON_SECRET` first while paused");
    expect(runbook).toContain("confirm no executor is in flight");
    expect(runbook).toContain("During suspected compromise, never restore the compromised value");
    const resume = runbook.indexOf("Resume Convex only after a second-person review");
    const authenticatedRead = runbook.indexOf("Immediately call authenticated `GET /api/strategies/config`");
    const repause = runbook.indexOf("re-pause Convex before `:17`");
    expect(resume).toBeGreaterThan(-1);
    expect(authenticatedRead).toBeGreaterThan(resume);
    expect(repause).toBeGreaterThan(authenticatedRead);
  });

  test("preserves the scheduler, money-path, tenant, and rollback boundaries", async () => {
    const runbook = normalizeMarkdown(await Bun.file(runbookPath).text());

    expect(runbook).toContain("BTC Stacker is buy-only");
    expect(runbook).toContain("Preserve exactly one scheduler");
    expect(runbook).toContain("Never add a Vercel cron or interval cron");
    expect(runbook).toContain("Phase 3 adoption is forward-fix-only");
    expect(runbook).toContain("Do not use Vercel Instant Rollback");
    expect(runbook).toContain("prove **all six** Safety Invariants");
    expect(runbook).toContain("Never fall back to `getFirst()`");
    expect(runbook).toContain("Audit delivery is best effort and must not control trading");
    expect(runbook).toContain("`rearmAt` may move it earlier only");
    expect(runbook).toContain("`lastAttemptKey`, `lastAttemptFinalizedAt`");
    expect(runbook).toContain("read-only all-field `scheduledJobs:list` query");
    expect(runbook).toContain("escalate to SEV-1 and pause Convex immediately");
    expect(runbook).toContain("record N/A plus that evidence");
  });
});

describe("Bitaroo evidence review keeps unresolved gates closed", () => {
  test("does not mistake missing scope and retry documentation for safety", async () => {
    const review = normalizeMarkdown(await Bun.file(bitarooReviewPath).text());

    expect(review).toContain("These absences are unknowns, not assurances");
    expect(review).toContain("do not invite a second person or accept their key");
    expect(review).toContain("does not prove which key is stored");
    expect(review).toContain("Do not infer an answer from silence");
    expect(review).toContain("The roadmap checkbox remains open");
  });

  test("requires withdrawal-disabled access and a read-only replacement check", async () => {
    const review = normalizeMarkdown(await Bun.file(bitarooReviewPath).text());

    expect(review).toContain("withdrawals disabled");
    expect(review).toContain("never test with an order");
    expect(review).toContain("Revoke the old key only after");
    expect(review).toContain("an idempotency key/client order ID");
    expect(review).toContain("not sufficient evidence for revocation on its own");
  });
});

describe("authentication and public documentation do not overclaim safety", () => {
  test("WorkOS recovery avoids an undocumented app-user lifecycle", async () => {
    const recovery = normalizeMarkdown(await Bun.file(workosRecoveryPath).text());

    expect(recovery).toContain("does not document a deactivate/reactivate control");
    expect(recovery).toContain("Do not substitute user deletion");
    expect(recovery).toContain("Paginate through every active session");
    expect(recovery).toContain("re-list until no active session remains");
    expect(recovery).toContain("five-minute maximum token lifetime");
    expect(recovery).toContain("creating an additional production key");
    expect(recovery).toContain("revoking or expiring the old key");
    expect(recovery).toContain("Repeat authentication-only verification after old-key retirement");
    expect(recovery).toContain("does not revoke WorkOS sessions");
    expect(recovery).not.toContain("Deactivate that user");
    expect(recovery).not.toContain("Reactivate the same exact user");
    expect(recovery).not.toContain("before deactivating the affected");
  });

  test("README reflects authenticated production and server-side custody", async () => {
    const readme = normalizeMarkdown(await Bun.file(readmePath).text());

    expect(readme).toContain("authenticated single-owner production");
    expect(readme).toContain("encrypted at rest");
    expect(readme).toContain("a leaked Bitaroo key could still be used outside the app");
    expect(readme).not.toContain("stored locally");
    expect(readme).not.toContain("your Bitcoin stays safe");
    expect(readme).not.toContain("proven, backtested strategies");
    expect(readme).not.toContain("There is currently no authentication");
    expect(readme).not.toContain("Keys are stored in your browser, never on external servers");
    expect(readme).toContain("POST/DELETE are migration-locked with 405");
    expect(readme).toContain("This software can place real Bitcoin buy orders");
    expect(readme).toContain("General credential connection is intentionally unsupported");
    expect(readme).not.toContain("operator-only credential installation procedure");
    for (const name of [
      "WORKOS_CLIENT_ID",
      "WORKOS_API_KEY",
      "WORKOS_COOKIE_PASSWORD",
      "WORKOS_COOKIE_SAMESITE=strict",
      "NEXT_PUBLIC_WORKOS_REDIRECT_URI",
      "WORKOS_ALLOWED_USER_IDS",
    ]) {
      expect(readme).toContain(name);
    }
  });
});

describe("legal handoff keeps regulatory and consent gates open", () => {
  test("requires counsel and vendor decisions instead of claiming compliance", async () => {
    const requirements = normalizeMarkdown(await Bun.file(legalRequirementsPath).text());

    expect(requirements).toContain("This gate remains open");
    expect(requirements).toContain("Written Bitaroo permission");
    expect(requirements).toContain("Written AUSTRAC/financial-services opinion");
    expect(requirements).toContain("Privacy Act / APPs / NDB");
    expect(requirements).toContain("Contract terms cannot remove statutory consumer rights");
    expect(requirements).toContain("not a substitute for the underlying analysis");
    expect(requirements).toContain("no-production tabletop");
  });

  test("requires explicit versioned real-money and credential consent", async () => {
    const requirements = normalizeMarkdown(await Bun.file(legalRequirementsPath).text());

    expect(requirements).toContain("real-money buy authority");
    expect(requirements).toContain("ambiguous outcomes are reconciled and never retried");
    expect(requirements).toContain("Consent must be versioned and timestamped");
    expect(requirements).toContain("keep public signup disabled");
    expect(requirements).toContain("`tradingEnabled: false`");
  });
});
