# Incident response and key-revocation runbook

This runbook is for security or reliability incidents in BTC Stacker. It does not authorize a
real order, a schedule mutation, a valid-secret cron probe, or a rollback across the Phase 3
adoption boundary. Protecting funds takes priority over completing a scheduled buy.

Use [WORKOS-AUTH-RECOVERY.md](./WORKOS-AUTH-RECOVERY.md) for a lost or compromised WorkOS factor.
Use this runbook when Bitaroo credentials, application secrets, tenant isolation, the scheduler, or
an order outcome may be affected.

## Non-negotiable rules

- BTC Stacker is buy-only. Never add, test, or invoke a sell or withdrawal path.
- Never retry an order after a timeout, dropped connection, 5xx response, or any other ambiguous
  outcome. Bitaroo does not accept a client idempotency key. Reconcile from the exchange instead.
- Never run `/api/cron` with a valid `CRON_SECRET`, `claimDue`, or a production execution mutation
  as a health check. A read-only schedule query and unauthenticated `401` probe are safe checks.
- Never put a secret, ciphertext, token, cookie, MFA seed, order body, account number, or raw vendor
  error body in a ticket, chat, shell history, screenshot, commit, or log.
- Never revoke an old credential during a routine rotation until its replacement has been stored,
  read back, decrypted locally, and validated with a read-only request. During a credible active
  compromise, revoke the affected Bitaroo key immediately and accept missed buys.
- Never recreate or replay a claimed scheduled run. A missing local history row is safer than a
  duplicate real purchase.

## Declare and contain

Open a sanitized incident record with an incident ID, UTC start time, reporter, affected component,
known credential identifiers, observed symptoms, and decisions. Record identifiers and outcomes,
not secret values.

Classify the incident:

| Severity | Examples | First containment |
|---|---|---|
| SEV-1 | Suspected Bitaroo key theft, unintended or duplicate order, withdrawal risk, cross-tenant credential access, or any executor/credential tenant-isolation uncertainty | Revoke an exposed exchange key; pause Convex before the next tick when scheduled execution could use the wrong tenant; preserve evidence; do not replay anything |
| SEV-2 | WorkOS or application-secret compromise, human-route tenant isolation failure with the executor proven unaffected, unauthorized configuration access | Lock human access, revoke affected sessions or credentials, and keep every trading/configuration write closed |
| SEV-3 | Failed read, delayed cron, audit-delivery failure, or monitoring fault with no evidence of unauthorized access or order dispatch | Preserve state and investigate with read-only checks |

For every severity:

1. Record the last known-good deployment and current production aliases without changing them.
2. Capture a read-only snapshot of `strategies`, `scheduledJobs`, purchases, credential metadata,
   and the credential-use audit ledger where available. Never capture ciphertext or secrets.
3. Preserve every scheduled-job field exactly: `_id`, `userId`, `strategyId`, `cronExpression`,
   `enabled`, `nextRun`, `lastRun`, `lastAttemptKey`, `lastAttemptFinalizedAt`, `lastError`,
   `lastErrorAt`, `rearmCount`, and `lastRearmAt`. Preserve purchase `attemptKey` and order IDs
   separately. Do not normalize timestamps or edit the snapshot.
4. Identify whether an order request may have been dispatched. If the answer is yes or unknown,
   the outcome is ambiguous and must be reconciled from Bitaroo orders/trades without resubmission.
5. Keep the five credential/order/strategy/manual-purchase write controls locked unless the active
   production phase explicitly and safely supports the authenticated replacement.

There is no generic “retry,” “re-run,” or “catch up” operation in this runbook.

## Bitaroo credential compromise or routine rotation

Bitaroo publishes a single bearer credential formatted as `KeyID.secret`; the secret is displayed
only when created. Its public API documents order and activated withdrawal endpoints, but does not
publish a scope-introspection or rate-limit contract. Treat every Bitaroo key as capable of the
maximum account permissions until the signed-in UI and Bitaroo support establish otherwise.

### Credible active compromise

1. Revoke the affected key in the signed-in Bitaroo account immediately. Do not wait for a
   replacement and do not expose the key while identifying it.
2. Review Bitaroo orders, trades, withdrawals, balances, login/security activity, and key metadata.
   Record IDs, timestamps, statuses, and sanitized outcomes only.
3. Notify Bitaroo through its official support channel of unauthorized use or a security breach,
   as its Terms of Service instruct users to do. Ask Bitaroo to confirm whether withdrawals were
   activated for the key and whether any unrecognized request was accepted.
4. Treat every timeout, connection loss, or 5xx near the incident as an ambiguous order outcome.
   Reconcile; never send the order again.
5. Expect scheduled buys to fail while no valid key is installed. Do not manually catch them up.
6. Do not install or activate a replacement into the live legacy executor while the current
   post-write verification blocker below remains. If a future reviewed verifier permits recovery,
   pause Convex before the credential write and keep it paused until stored read-back/decryption,
   read-only exchange validation and schedule comparison all pass.

### Planned replacement

1. Capture the six-row production schedule baseline and confirm which exact stored key ID is in use
   without printing either part of the key.
2. Create a replacement in **Account > API Keys** while the old key remains active. Require a
   trade-only, withdrawal-disabled key; if the UI cannot enforce that, stop and keep the second-user
   gate closed.
3. The current pre-Phase 3 legacy path is blocked before writing: first implement and review the
   value-free post-write verifier described below. When it exists, choose a quiet window, prove no
   executor is in flight, pause Convex, and supply the replacement only through environment input to
   `bun run credentials:install-legacy -- --apply` with the documented acknowledgement. After
   adoption, use a separately reviewed replacement path; the existing tenant staging script refuses
   an already verified credential. Never put `ROTATION_BITAROO_*` values in command arguments or
   shell history.
4. The installer must make only a read-only balance request and persist both encrypted parts. The
   tenant staging installer reads the record back and verifies decryption, but it deliberately
   refuses to replace an already verified credential. The pre-Phase 3 legacy installer currently
   receives only Convex's success/user ID acknowledgement; it does **not** prove read-back or that
   production can decrypt the persisted value. A real order is never a credential test.
5. **Current blocker:** do not revoke the old key after the legacy installer alone. First implement
   and independently review a value-free post-write verification path (for example, a protected
   export verifier that compares the stored ciphertext to the exact replacement and validates
   decryption without printing either). Keep Convex paused after the write. Only after that path
   proves the stored key ID, decryption, a read-only request and the unchanged all-field schedule may
   the old key be revoked and Convex resumed outside `:17` with time to re-pause.
6. Repeat a read-only balance request using the persisted replacement after revocation. Keep the
   old key's identifier and revocation time in the incident record, never its secret.
7. Retain the `legacy` encryption alias until a later real scheduled cycle has used persisted `k2`
   ciphertext successfully and the roadmap's adoption/rollback window has closed.

If any persistence or read-back check fails, keep the old key active, remove or quarantine the
unverified replacement record through a separately reviewed procedure, and investigate. Do not
revoke based on a claimed rotation alone.

## `CRON_SECRET` compromise

`CRON_SECRET` is a shared trust boundary: Convex uses it when calling Next, and Next uses it for
Convex HTTP actions. Because it authorizes mutable Convex routes, a credible compromise requires
immediate containment even though pausing can strand an in-flight report. Treat any such in-flight
order as ambiguous and reconcile it; never replay it.

### Credible active compromise

1. Pause the Convex production deployment immediately. Convex documents that new calls error and
   crons are skipped while paused. Record the pause time and accept that an in-flight exchange order
   may lose its report; inspect and reconcile Bitaroo orders/trades before resuming.
2. Rotate the production Convex `CRON_SECRET` first while paused. This invalidates the compromised
   value against every Convex HTTP action, including requests from an old Vercel deployment.
3. Store the same replacement as a Sensitive Vercel Production variable and forward-deploy a
   reviewed production revision with the current encryption ring. Environment changes do not alter
   old Vercel deployments.
4. While Convex remains paused, verify the new Vercel deployment identity, health `200`,
   unauthenticated cron `401`, locked writes and sanitized logs. Inspect all Bitaroo order/trade
   activity since the last known-good point. Do not claim that an app-to-Convex schedule read has
   passed: Convex rejects new function calls while paused.
5. Resume Convex only after a second-person review, outside the hourly `:17` window and with enough
   time to re-pause before the next `:17`. Immediately call authenticated
   `GET /api/strategies/config`; this safely proves Vercel's replacement secret can read Convex but
   returns only the route's sanitized schedule subset. Separately run the roadmap's read-only
   all-field `scheduledJobs:list` query for the exact legacy/tenant user and compare every field to
   the saved baseline. If either read fails, any field differs unexpectedly, or reconciliation is
   incomplete, re-pause Convex before `:17` and continue the incident. Skipped cron ticks are
   containment, not cancellation, and due work may be claimed on a later scheduler tick. Never
   manually catch up a missed slot.

### Planned rotation

1. Choose a reviewed quiet window outside `:17`, capture the schedule/heartbeat baseline and current
   deployment identifiers, and confirm no executor is in flight. An order accepted just before a
   secret mismatch could otherwise lose its final report.
2. Generate the replacement locally without printing it and store it in the approved secret store.
3. Set the production Convex value first, then set the matching Sensitive Vercel Production value
   without placing it on a retained command line. Vercel environment changes apply only to a new
   deployment, so forward-deploy the already-reviewed production revision with current secrets.
4. Until both sides are synchronized, treat the executor as unavailable. Do not compensate with a
   direct cron call, claim, or manual order.
5. Verify health `200`, an unauthenticated cron request `401`, and all locked write probes `405`.
   Call authenticated `GET /api/strategies/config` to prove Vercel can authenticate to Convex, then
   separately use the read-only all-field `scheduledJobs:list` query for exact schedule comparison.
   Inspect sanitized trigger logs; do not use a valid-secret cron request as acceptance.
6. Because those HTTP probes cannot prove the two secret values match, record both provider change
   receipts and that both updates came from the same approved secret-store item. Confirm the next
   naturally scheduled `:17` trigger from sanitized logs and its expected schedule transition; do
   not manufacture an execution for testing.
7. For a non-security planned rotation only, if synchronization fails before any executor starts,
   restore communication using the securely retained prior value on both sides or complete the
   forward rotation on both sides. During suspected compromise, never restore the compromised value.
   Never leave two accepted values and never guess which side has which value.

Do not improvise by deleting `APP_URL`, restoring a database backup, or leaving the deployment
paused without reconciling due and in-flight work. The active-compromise procedure intentionally
changes one side first while paused to invalidate the stolen value; the routine procedure uses a
short, reviewed mismatch window with no executor in flight.

## Encryption-key compromise or rotation

1. Never overwrite the only decrypt key. Add a new key ID to `ENCRYPTION_KEYS`, make it the
   `ENCRYPTION_PRIMARY_KEY_ID`, and retain every ID still referenced by stored ciphertext.
2. Validate the exact ring offline against a protected production export without printing plaintext
   or ciphertext. Confirm old ciphertext decrypts, rotates to the new ID, and decrypts again.
3. Stage the sensitive Vercel Production variables and redeploy the already-reviewed revision.
   Old Vercel deployments retain old environment values; do not route production traffic back to a
   deployment whose ring cannot decrypt the current records.
4. Rotation is best-effort housekeeping after final execution reporting. It must never gate an
   order, reporting, rearming, or the execution outcome.
5. Remove a legacy key ID only after all relevant ciphertext has been independently verified under
   the new ID, a successful credential cycle has completed, and the rollback window has closed.

If plaintext key material may have been exposed, assume every ciphertext decryptable by that key is
also exposed. Rotate the protected vendor credentials, not just the encryption wrapper.

## WorkOS or session compromise

Follow [WORKOS-AUTH-RECOVERY.md](./WORKOS-AUTH-RECOVERY.md). Do not disable MFA, enable public
signup, create a replacement owner, or weaken the exact stable-ID allowlist. Rotate the WorkOS API
key and application cookie password only for their documented compromise cases, revoke affected
sessions, redeploy, and repeat authenticated acceptance without recording token material.

## Deployment, tenant-isolation, or scheduler regression

- Preserve exactly one scheduler: Convex hourly at minute 17. Never add a Vercel cron or interval
  cron as a workaround.
- Prefer a forward deployment of a known-good commit with the **current** secrets and encryption
  ring. Do not use Vercel Instant Rollback: it restores an old immutable environment and repository
  history contains releases that used a Vercel scheduler or lacked current claim safety.
- Before Phase 3, the roadmap's “Next first, Convex second” rollback order means reviewed forward
  deployments of compatible known-good code, not aliasing an old Vercel deployment. Before any
  exceptional rollback, allowlist the exact reviewed commit/deployment and prove **all six** Safety
  Invariants before aliasing or resuming: no ambiguous order retry; transactional claim-before-side-
  effect/one-job execution; exactly one Convex scheduler and no Vercel cron; zero and unset mean no
  buy; fee-plus-margin balance validation; and no secret logging/exposure. Also prove buy-only,
  tenant isolation, current report/rearm semantics and that the target ring decrypts present
  ciphertext. Phase 3 adoption is forward-fix-only; never roll Convex or its data back past adopted
  rows.
- If tenant isolation is uncertain, keep human writes and exchange-backed reads unavailable. Never
  fall back to `getFirst()`, a browser bearer, or another tenant's credential.
- If the suspected isolation fault could affect scheduled credential resolution or execution,
  escalate to SEV-1 and pause Convex immediately before the next scheduler tick. Accept a skipped
  buy rather than risk a cross-tenant order. Keep Convex paused through evidence capture and the
  reviewed forward fix; use the resume/re-pause acceptance sequence above.
- Compare the complete schedule snapshot before and after a recovery. A schedule mismatch is an
  unresolved incident, even when application health is green.
- Audit delivery is best effort and must not control trading. Missing audit evidence is investigated
  separately; it is never a reason to retry an exchange request.

## Ambiguous order reconciliation

1. Record the local `attemptKey`, claimed schedule time, request start time, sanitized error class,
   and any returned order ID. Do not include request headers or the raw body.
2. Query Bitaroo orders and trades read-only over an appropriate time window. Match by returned
   order ID when one exists; otherwise correlate conservatively by time, side, amount, and price.
3. If a fill is found, record/refine the purchase through the existing idempotent reporting path
   using the original `attemptKey`. Do not place another order.
4. If no fill is found, retain the unresolved incident. Absence from a short history window is not
   proof that the exchange did not accept the order. Escalate to Bitaroo support.
5. Never move `nextRun` forward from a late report. `rearmAt` may move it earlier only for a failure
   proven to have happened before any order request was sent.

## Recovery acceptance and closure

Before declaring recovery:

- [ ] When credential or session exposure occurred, the affected item is revoked and its replacement
      is persisted-read-back/decrypt proven and read-only validated. When investigation proves no
      exposure or dispatch occurred, record N/A plus that evidence instead of inventing a revocation.
- [ ] No secret appeared in logs, tickets, screenshots, shell history, or source control.
- [ ] Bitaroo orders/trades and local purchases have been reconciled; ambiguity remains explicitly
      open rather than retried.
- [ ] Health is `200`; unauthenticated cron is `401`; locked writes are `405` where still expected.
- [ ] Root and Convex TypeScript, lint, the full Bun test suite, and `bun run build` pass for code
      changes. Documentation-only changes still run their focused safety tests and full suite.
- [ ] The production schedule matches the exact pre-incident baseline or every authorized delta is
      documented. No valid-secret cron or production claim was used for acceptance.
- [ ] A fresh independent reviewer checked all six financial Safety Invariants and tenant isolation.
- [ ] The incident record contains a timeline, root cause, impact, evidence gaps, recovery actions,
      owner, and follow-up due dates, but no sensitive values.

## Current official references

- [Bitaroo API documentation](https://api-docs.bitaroo.com.au/)
- [Bitaroo Terms of Service](https://www.bitaroo.com.au/terms-of-service/)
- [Vercel secret rotation](https://vercel.com/docs/environment-variables/rotating-secrets)
- [Vercel environment variables](https://vercel.com/docs/environment-variables)
- [Convex environment variables](https://docs.convex.dev/production/environment-variables)
- [WorkOS dashboard-team authentication](https://workos.com/docs/dashboard/authentication)
- [WorkOS members and roles](https://workos.com/docs/dashboard/members-and-roles)
