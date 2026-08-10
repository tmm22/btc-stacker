# Multi-Tenant & Security Roadmap

**Status:** The combined Phase 1 authentication and additive Phase 2 tenancy foundation are deployed
to Convex production and `btc-stacker.vercel.app` after independent review. Anonymous pages and
human APIs now fail closed; the write/manual-trade controls remain 405-locked. All six scheduled
jobs matched the baseline before Convex, after Convex and after Next deployment. The exact owner
remains inactive pending dashboard-team MFA and first sign-in.
WorkOS production AuthKit is active and configured; all Vercel/Convex auth variables and the exact
owner allowlist are installed, and unused WorkOS MCP access is disabled. Dashboard-team MFA and
recovery-procedure confirmation remain open. The encryption key ring is rotated and verified,
with the legacy decrypt key deliberately retained through the credential cycle and adoption.
Bitaroo replacement-key persistence and old-key revocation are not yet proven. Phase 3 adoption is
still held until 2 September. Additive authenticated read queries, inert trading-policy guards, an
additional manual-purchase lock, an unwired server-only tenant credential resolver and recent-auth
gates, a pure invite-only access policy, and an additive credential-use audit ledger with an
authenticated sanitized reader and write/exchange integration still unwired are implemented and
tested on `codex/phase4-tenant-apis`, but are not deployed. A reviewed incident/key-revocation
runbook, Bitaroo evidence record and counsel requirements register are also local-only; their
five-scenario no-production tabletop passed, while the external Bitaroo/legal gates remain open.
**Last updated:** 2026-08-09
**Owner decision on scope:** build multi-tenant, ship **invite-only**, never open public signup.

> **How to use this file.** Each phase is independently shippable and leaves the app in a safe state.
> Work top to bottom, tick the boxes, and update the Status line above. Section 3 records decisions
> that are already made — do not re-litigate them without new information. Section 10 is what stays
> risky no matter what, and is the reason the invite list is permanent rather than a launch phase.
>
> Read `agents.md` first. Its Safety Invariants are load-bearing on the money path and every phase
> below is written to preserve them.

> **Deployment record (2026-08-08):** after the environment gates and independent reviews passed,
> Convex schema/functions were deployed first and Next.js second. Rollback remains Next.js first,
> then Convex; the new Next executor omits tenant fields required by the old execution-report
> endpoint. Phase 3 has a separate forward-fix-only rule in §7.

### Mandatory episode review

Every implementation episode and every phase ends with an independent review before deployment:

1. Have a fresh reviewer inspect the complete diff against this plan and all six Safety Invariants.
2. Resolve every critical/high finding; do not defer a money-path or tenant-isolation finding.
3. Run focused tests, `bun test`, root TypeScript, Convex TypeScript, lint and `bun run build`.
4. Confirm the diff did not add sell/withdraw capability, a second scheduler, an order retry, a
   falsy money fallback, a fee-blind balance check, or secret logging.
5. For a production phase, compare the captured schedule fields before/after using read-only
   queries. Never use a valid-secret `/api/cron` call as a smoke test.

Record the review result in §11. A phase is not complete merely because its code was written.

---

## 1. Current state (verified 2026-08-08)

- Next.js 16.3 on Vercel (`btc-stacker.vercel.app`, Hobby) + Convex prod `hearty-warbler-142`. Bun.
- **One** production user: 6 `strategies` rows, 6 `scheduledJobs` rows, 1 `athState` row, and 4
  filled purchase rows (2 DCA, 2 manual) in the 2026-08-08 read-only backup. All four purchases
  predate the production lockdown deployment.
- Enabled schedule: **DCA $90 AUD monthly**, cron `0 9 1 * *`, next run **2026-09-01 09:00 UTC**
  (claimed at 09:17 by the hourly Convex cron). A read-only authenticated balance check on
  2026-08-08 found only **$0.05 AUD available**; a $90 buy needs about **$90.62** including the taker
  fee and safety margin. **The 1 September run will fail unless at least ~$90.57 AUD is deposited
  before then.** No balance-changing action was taken during this episode.
- The deployed application returns 405 for the five credential/order/strategy write methods. Health
  is 200, unauthenticated cron is 401, anonymous human APIs are 401, and pages redirect to AuthKit.
  The exact stable-ID allowlist fails closed for the one inactive production owner.
- Convex Phase 2 was additive. Read-only checks before and after both deployments confirmed all six
  schedule rows, including the September 1 `nextRun`, were unchanged.

### 1.1 The former open vulnerability (closed 2026-08-08)

Before Phase 0, `POST /api/settings` had **no authentication**, and every Convex HTTP route resolved the user as
`internal.users.getFirst()` — so a ciphertext is not bound to any account. Any internet caller
holding any working Bitaroo key can:

1. `action:"save"` → **overwrite the owner's stored credentials** (`/keys/upsert` patches the first
   row). The owner's 6 scheduled jobs then trade in the attacker's account.
2. Obtain a valid `encryptedFullApiKey`, then use it against every ciphertext-gated route to **read
   the owner's purchase history** and **rewrite the owner's strategies and `nextRun` values**.
3. `action:"test"` → a **liveness oracle for stolen credentials**, validated from the Vercel IP.

**Vercel Deployment Protection is NOT a fix.** On Hobby only *Standard Protection* exists and Vercel
documents that "your production domain remains publicly accessible". Password Protection is
Enterprise or a **$150/mo** Pro add-on. It would also 401 the Convex cron and stop all scheduled
buying. Do not reach for it.

---

## 2. Gates before inviting a second person

Non-technical, cheap, and genuinely blocking. No architecture substitutes for these.

- [ ] **Read Bitaroo's terms** on sharing API keys with a third-party service. If prohibited, stop —
      users would have no recourse against Bitaroo after an incident.
- [ ] **Confirm a trade-only, withdrawal-disabled key can be issued** in the Bitaroo UI. This could
      not be verified externally, and the app *cannot* verify key scope because there is no
      scopes/introspection endpoint. The order client now rejects sells at both the TypeScript and
      runtime boundaries, but that cannot stop a leaked key being used outside this app. If
      withdrawal cannot be disabled, do not accept anyone else's key.
- [ ] **Get a lawyer's view on AUSTRAC item 50A** (see §8). One conversation.
- [ ] **Email Bitaroo** about rate limits: measured ~180 requests/60s, undocumented, and it is
      unclear whether the bucket is per-IP or per-key. Vercel and Convex egress from shared IP
      ranges. Each job costs 6–7 requests. This one email de-risks more than most of the code below.

**2026-08-09 official-source recheck:** Bitaroo's published Terms cover its website and APIs but do
not expressly resolve third-party API-key custody. The public API documentation still describes one
bearer key, documents an activated withdrawal endpoint, and publishes no key-scope or rate-limit
contract. Those absences are not evidence that a key is withdrawal-disabled; the three gates above
therefore remain open pending the signed-in UI and written Bitaroo confirmation. The evidence,
signed-in checklist and exact support questions are maintained in
[`docs/BITAROO-ACCESS-AND-TERMS-REVIEW.md`](./docs/BITAROO-ACCESS-AND-TERMS-REVIEW.md).

---

## 3. Decisions locked in

### Chosen: WorkOS AuthKit (`@workos-inc/authkit-nextjs` 4.3.1)

MFA is non-negotiable for a session that can spend real AUD, and it is the only requirement the
market prices differently:

| Option | MFA at 1–100 users | Status | Verdict |
|---|---|---|---|
| **WorkOS AuthKit** | **Free** (to 1M MAU) | 4.3.1 GA, peer `next ^16` | **Chosen** |
| Clerk | **$25/mo** (Pro only) | 7.7.1 GA, better docs | Defensible if you'd rather pay than own ~20 lines |
| Convex Auth | **None at all** | 0.0.94, docs say "in beta" | Rejected |
| Better Auth + Convex | Free | adapter 0.12.5, pins `better-auth <1.7.0` vs `1.7.0-rc.4` shipping | Rejected — version treadmill on the auth layer |
| NextAuth v5 | None built in | `5.0.0-beta.32` for ~3 years | Rejected — hand-rolled JWT + TOTP |
| Auth0 | $35/mo | GA | Rejected on cost |

Clerk's usual edge (`ConvexProviderWithClerk` ships inside `convex`) **does not apply here** — the
app has zero browser→Convex connection today (no `ConvexReactClient` usage anywhere).

**Do not use `@convex-dev/workos`** — 0.0.3, ~35 lines, and it depends on the SPA SDK
(`authkit-react`), not `authkit-nextjs`.

### Explicitly rejected

- **Moving `ENCRYPTION_KEY` into Convex** and running the executor there. Tempting (it deletes the
  internet-reachable trade endpoint) but it collapses the two-vendor split: ciphertext and key would
  live in one system, so one Convex compromise yields plaintext credentials for every user.
- **Any per-job credential fetch after the claim.** Creates a window between "slot consumed" and
  "credentials available" whose failure is indistinguishable from a permanent decrypt failure —
  silently forfeiting the buy. Ship credentials **in** the claim response, as today.
- **Workpool on the order path.** Its features are retry (forbidden — `agents.md` invariant 1) and a
  parallelism cap already provided free by Convex's concurrency class.
- **`@convex-dev/crons`** (a cron row per strategy) — N schedulers by construction, violating
  invariant 3 and discarding claim-before-side-effect.
- **Per-user `athState`.** The BTC/AUD all-time high is a market fact. Per-user, two users compute
  different drawdowns for the same market, and CoinGecko calls multiply by user count. Keep the
  singleton and its ratchet. **Leave the plain ratcheting `POST /ath` reachable to the cron** —
  `lib/ath.ts` calls it on every run and only logs on failure.
- **"First sign-in claims the orphan row"** for migration. The repo and URL are public; whoever signs
  in first would inherit the owner's credentials and six live jobs. Use the CLI mutation in Phase 3.

---

## 4. Phase 0 — Close the hole. ~30 min. Does not touch the cron.

`app/api/cron/route.ts` imports none of these routes, so scheduled execution is unaffected.
Cost: UI key-saving, quick-buy and strategy editing stop working until Phase 2.

- [x] Return **405** from `POST /api/settings`, `POST` + `DELETE /api/bitaroo/orders`,
      `POST /api/strategies/sync`, `POST /api/strategies/execute`.
- [x] Make the `X-Encrypted-Api-Key` header **required** on `GET /api/bitaroo/market` (today it is
      optional, so that route is anonymous-callable).
- [x] Update both dashboard market callers to send the existing encrypted header and process a
      rotated response. Without this, the header change breaks all market cards.
- [x] **Do not** touch `/keys/upsert` — `app/api/cron/route.ts` uses it to write back rotated
      ciphertext.

### 4.1 Assume compromise — rotate everything

The endpoint served unauthenticated credential-overwrite from a public URL. Logs cannot tell you
whether it was used.

- [ ] Create the replacement **Bitaroo API key while the old key still works**, then use an
      owner-only local reseal/upsert command to validate and persist its split ciphertext. The
      guarded command is `bun run credentials:install-legacy -- --apply`; provide its
      `ROTATION_BITAROO_*` inputs and acknowledgement through the environment, never command-line
      arguments. Confirm Convex accepted the write before revoking the old key. The disabled
      settings route is no longer a way to install the replacement.
- [ ] Revoke the old **Bitaroo API key** only after the replacement is persisted.
- [x] Rotate `CRON_SECRET` on Vercel **and** `bunx convex env set --prod CRON_SECRET <new>`.
      Completed together on 2026-08-08, recorded in macOS Keychain, and verified by equality checks
      without printing the value. The reviewed hotfix was redeployed so its runtime picked up the
      new value; all five 405 probes, health 200 and unauthenticated cron 401 were rechecked.
- [x] Stage `ENCRYPTION_KEYS={"legacy":"<old>","k2":"<new>"}` and
      `ENCRYPTION_PRIMARY_KEY_ID=k2` in Vercel Production. On 2026-08-09, the existing local and
      Vercel keys were equality-checked without disclosure, both values were recorded separately in
      macOS Keychain through the native Security API, and the two production-only ring variables
      were added as sensitive values. Offline validation proved the protected production-backup
      credentials decrypt under the exact embedded `legacy` ID and rotate to `k2`, without printing
      ciphertext or plaintext. The exact existing production release was then redeployed with the
      corrected ring; the feature branch remains undeployed.
- [x] Activate the staged ring only with a reviewed deployment. On 2026-08-09 the exact existing
      production deployment was rebuilt and re-aliased with the corrected ring; no feature-branch
      or Convex code was deployed. Anonymous acceptance and the six-row read-only schedule diff
      passed. `rotateCiphertextIfNeeded()` will re-encrypt on the next credential read.
- [ ] Keep the `legacy` alias and `k2` through the September cycle and adoption. Drop `legacy` only
      after persisted `k2` ciphertext has been independently verified in a successful cycle; do not
      roll back to an environment snapshot that lacks the ring after rotation occurs.
- [ ] Accept that existing browser ciphertext becomes unusable when the old Bitaroo key and
      `legacy` are retired. Do not print or export a replacement browser bearer; keep user-facing
      exchange reads unavailable until server-side credentials ship.
- [ ] Diff `strategies` and `scheduledJobs` against what you believe you configured — those rows were
      anonymously writable.

### 4.2 Record the acceptance test for the whole migration

```bash
bunx convex export --prod --path ./backup-2026-08-08.zip
bunx convex run --prod users:getFirst '{}'                         # capture legacy userId
bunx convex run --prod scheduledJobs:list '{"userId":"<legacy>"}'  # capture all 6 nextRun values
```

The read-only 2026-08-08 snapshot was downloaded to
`/Users/deborahmangan/Desktop/Prototypes/dev/bk-backups/btc-stacker-prod-2026-08-08.zip` with mode
0600. It contains production data (including encrypted credential fields) and must not be committed
or shared.

- [x] Paste the 6 `nextRun` values here — Phase 3 must reproduce them byte-for-byte:
      ```
      jd70scpjabfxcqh8p4dp9mr88n8c0qgx  1786093200000  disabled  0 9 * * *
      jd721zdqx2mwpd7t2v5x6vfhd98c1jta  1786093200000  disabled  0 9 * * *
      jd76et9edeprvzpa3qkx4sybts8c0ekn  1786093200000  disabled  0 9 * * *
      jd7azxxy0myw9vd0gabcw3z51s8c1m13  1786093200000  disabled  0 9 * * *
      jd7bjzv6ch6jjf8jgw0jxc43618c1maf  1786352400000  disabled  0 9 * * 1
      jd7c17wf03r6j5s17h7gdamr6x8c0yjx  1788253200000  enabled   0 9 1 * *
      ```

---

## 5. Phase 1 — Auth. ~1 week. App becomes private, still single-user.

Safe to run before 1 September; does not touch the cron path.

> **External setup status (2026-08-08):** WorkOS production is active. The production application
> has the exact callback/home/sign-in/sign-out URLs, required application MFA, disabled signup,
> consent, SSO, passkeys, magic auth and impersonation, 5-minute access tokens, 4-hour maximum
> sessions, 10-minute inactivity, a 16-character/zxcvbn-4/compromised-password/history-5 policy,
> and JWT `aud` matching `client_01KZFY5DSC10CRW0C35V9KCSF4`. The sole production user
> `user_01KZG3M3H6FJ082ZQCVR8K5TRA` is inactive and exactly allowlisted. Dashboard-account MFA
> enrollment and the first real-token claim check remain.

- [x] `bun add @workos-inc/authkit-nextjs@4.3.1 @workos-inc/node@10.9.0`
- [x] Vercel env: `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` (≥32 chars),
      `NEXT_PUBLIC_WORKOS_REDIRECT_URI`, `WORKOS_COOKIE_SAMESITE=strict`, and an exact
      `WORKOS_ALLOWED_USER_IDS` allowlist. Keep the cookie host-only; configure short access-token,
      maximum-session and inactivity limits in WorkOS for this real-money UI. The cookie password
      API key and cookie password are stored in macOS Keychain. All six values are scoped to
      Vercel Production; the production API key is not present in Preview.
- [x] Set/verify the Vercel runtime is Node 22.x. AuthKit 4.3.1 requires Node ≥22.11; `package.json`
      now selects Vercel's 22.x line rather than relying on an older project default.
- [x] Convex env: `WORKOS_CLIENT_ID=client_01KZFY5DSC10CRW0C35V9KCSF4` on production
      deployment `hearty-warbler-142`.
- [x] Deployed: `proxy.ts` using the Next 16 `authkitProxy()` API; `app/callback/route.ts` using
      `handleAuth({ returnPathname: "/dashboard" })`; a documented sign-in **route handler** using
      `getSignInUrl()`; sign-out; and `lib/auth.ts`. Register callback, sign-in and sign-out URLs
      exactly in WorkOS. A login page alone is not a sign-in endpoint.
- [x] Deployed: add the current Convex/WorkOS `customJwt` config, not a generic OIDC provider: WorkOS exposes
      its JWKS at `/sso/jwks/<clientId>` rather than OIDC discovery. Start from Convex's documented
      two-provider compatibility config, inspect a real token locally without logging it, and retain
      only the matching issuer when safe. The legacy provider without `applicationID` is
      client-isolated because its exact issuer contains the client ID.
- [x] Deployed: call the auth helper **inside every user-facing route handler and every dashboard page**. API
      handlers return JSON 401/403; page wrappers may redirect. `proxy.ts` is defense in depth only.
      Explicit exceptions: callback/sign-in/sign-out, health, and `/api/cron` (which keeps bearer
      `CRON_SECRET` authentication). The proxy matcher excludes cron and health entirely so broken
      AuthKit configuration cannot interrupt scheduled execution; other APIs retain route-level
      checks and JSON/405 semantics.
- [ ] Application MFA is required; finish MFA enrollment on **your own WorkOS dashboard team
      account** — it is now a master key. SSO and passkeys are disabled.
- [x] Document the no-weaken recovery and first-login acceptance procedure in
      [`docs/WORKOS-AUTH-RECOVERY.md`](./docs/WORKOS-AUTH-RECOVERY.md).
- [x] Provision the owner, record the stable WorkOS user ID, set the application-side exact-ID
      allowlist, then disable Sign Up in the WorkOS environment **before** production login is live.
      Application-wide invitations are not email-bound, so invitations are not the allowlist. The
      sole owner remains inactive until the reviewed deployment is live.
- [x] Add billing information required to activate the WorkOS production environment even while
      usage remains inside the free tier.
- [ ] Confirm the undocumented MFA recovery procedure with WorkOS and update the
      [recovery runbook](./docs/WORKOS-AUTH-RECOVERY.md) before storing anyone else's credential.
      Keep this vendor-confirmation gate open until then.
- [x] Deployed: add a transport/executor heartbeat row written by `cronTrigger`, including
      failed-job and budget-exhaustion state. Older overlapping invocations cannot overwrite a newer
      heartbeat. This replaces reliance on transient `console.error` output.

---

## 6. Phase 2 — Additive tenancy foundation. ~1 week. Still single-user and UI-locked.

Additive schema only (new optional fields and empty tables always validate; a required field on an
existing row **fails the push**).

- [x] Deployed: schema adds an `exchangeCredentials` table; makes the legacy `users.encryptedApiKey` /
      `encryptedApiSecret` fields optional; add stable `workosUserId` (or token identifier), email
      and `tradingEnabled`; add identity/credential indexes, `strategies.by_user_and_type`,
      `purchases.by_user_and_attempt_key`, and optional `athState.market`. New users default to
      `tradingEnabled: false`; undefined is accepted only for the one legacy row during migration.
- [x] Keep credential saving, strategy writes and manual buying locked. They cannot be safely
      re-enabled until the WorkOS identity has been adopted; auth alone is not a mapping to legacy
      data.
- [x] Deployed: add an explicit-user credential read endpoint for the executor and a separate compare-and-swap
      rotation write. Do not change the old `/keys/upsert` contract until every overlapping deployed
      executor understands the new shape.
- [x] Deployed: teach `claimDue` to **dual-read**: prefer `exchangeCredentials`, fall back to the legacy
      `users` row. **This ordering is load-bearing** — if `job.userId` is re-pointed before this
      ships, the executor hits the `!fullApiKey` branch, returns `rearmable: false`, and **trading
      stops silently with no retry**. Fall back only when the new row is absent, never when it exists
      but is corrupt, incomplete, disabled or undecryptable.
- [x] Deployed: harden execution reporting now, before migration: require `jobId`; in one internal mutation
      load the job, verify `attemptKey === lastAttemptKey`, verify strategy ownership, derive tenant
      IDs, upsert the purchase and update job/strategy outcome. The HTTP body does not supply trusted
      `userId`/`strategyId` values. Finalized attempts cannot re-arm, an existing purchase blocks
      re-arm, order identity is immutable, and fill status refinement is monotonic.
- [x] Deployed: add AAD-bound v2 encryption using `userId`, credential ID and a distinct field purpose. Cron
      rotation uses compare-and-swap so an old ciphertext cannot overwrite a newly saved key.
- [ ] Keep the browser bearer-token model in place but functionally locked until the owner migration
      is complete. Its removal and UI re-enable happen together after adoption:
      - `lib/crypto.ts` — `decryptApiKeyHeader()` entirely, plus the 3-part brute-force loop that
        tries every ring key (it defeats key retirement).
      - All 8 request-side reads and 11 response-side sets of `X-Encrypted-Api-Key[-Rotated]`.
      - `app/api/settings/route.ts` — the whole `action:"test"` branch and the
        `encrypted*` fields from the `save` response.
      - Every `localStorage` credential site across the 4 dashboard pages.
- [x] Correct the false credential-storage claim in the staged settings UI.
- [x] Correct the same false claim on the landing page.
- [x] Deployed: ship the `next.config.ts` header fix and a CSP. Production omits
      development `unsafe-eval`/WebSocket allowances; HSTS is production-only.

---

## 7. Phase 3 — Stage and adopt the production user.

> **Hold until 2 September.** This is the only phase that touches the rows the 1 September buy
> depends on, and there is exactly one of that buy.

> **Snapshot rule:** §4.2 is the historical baseline, not the adoption input. The 1 September claim
> normally advances the enabled monthly job to October even when the balance check prevents a buy.
> After that execution is fully finalized, capture a fresh read-only snapshot, reconcile every
> permitted change against §4.2, and pass the fresh values to adoption. Adoption fails closed while
> any `lastAttemptKey` lacks `lastAttemptFinalizedAt`; its regression test exercises the real claim
> and report mutations before proving every post-claim field is preserved.

- [ ] Sign in once via WorkOS so `ensureForIdentity` inserts a **new, separate** `users` row.
- [ ] While jobs still point at the legacy row, use the implemented guarded `credentials:stage-tenant`
      command to stage an `exchangeCredentials` row for the new user,
      reseal both fields with v2 AAD on the Vercel side, and read/decrypt-verify it. Mark it verified
      only after that succeeds. This avoids deleting the only usable credential before resealing.
- [ ] Run the implemented and behavior-tested `convex/admin.ts:adoptLegacyUser` as an
      `internalMutation` from the CLI (zero network
      attack surface). It must, in one transaction: require the verified v2 credential; require an
      empty destination; verify every job belongs to one of the six strategies; re-point strategies,
      scheduled jobs and purchases; and delete the legacy row — **aborting** unless the strategy and
      job counts are exactly 6 and 6.
- [ ] The adoption mutation may patch **only `userId`** on a scheduled job. `nextRun`,
      `cronExpression`, `enabled`, `lastAttemptKey`, `lastAttemptFinalizedAt`, `lastRun`, error and
      re-arm fields must all remain byte-for-byte unchanged.
- [ ] Verify with a read-only `admin:preflight` query: 6 jobs on the new id, an
      `exchangeCredentials` row exists, and every schedule field matches the fresh immediately
      pre-adoption snapshot byte-for-byte.
- [ ] Treat Phase 3 as **forward-fix-only**. Take a fresh immediately-pre-adoption export, but never
      restore §4.2 wholesale: doing so after 1 September could restore that monthly job as due and
      cause a duplicate purchase. A rollback must preserve every current claim/attempt/schedule
      field and reverse only the tenant mapping; until a reverse migration is implemented and
      tested, do not roll back Convex past Phase 3.
- [ ] Exercise the live path with `dryRun: true`.
      **Do NOT** verify with `bunx convex run --prod cronTrigger:run '{}'` — it places real orders.

---

## 8. Phase 4+ — Tenant APIs, browser-bearer removal, then invites

- [ ] Delete `getFirst` and its four current call sites in `convex/http.ts`: strategy sync/config
      and purchase list/record. Re-run the inventory immediately before deletion.
- [ ] Move user-facing reads/writes to **public `ctx.auth`-guarded Convex functions**, called from
      route handlers via a fresh per-request `ConvexHttpClient` authenticated with the access token.
      Never share this stateful client between requests. Delete `/strategies/config`,
      `/strategies/sync`, `/purchases/list`, `/purchases/record` from `convex/http.ts`.
- [ ] Every public function checks `ctx.auth`, derives its user from the stable WorkOS subject, and
      separately verifies ownership of any supplied document ID. Authenticated is not authorized.
- [ ] Remove all browser ciphertext/header/localStorage behavior and only now re-enable authenticated
      credential saving, server-side exchange reads, strategy writes, dry-run and quick-buy.
- [ ] Current cleanup inventory: six request-header reads, six rotated-header writes, and 17
      `encryptedApiKey` localStorage operations. Also remove `strategyConfigs` and
      `strategiesSyncedAt` once Convex is authoritative. Do not remove the generic legacy
      `decrypt()` fallback until the legacy row and scheduled credential format are retired.
- [ ] Add an ESLint `no-restricted-imports` rule banning raw `query`/`mutation` imports so new public
      functions fail closed rather than shipping unguarded.
- [ ] Server-side abuse limits: min/max amount, max strategies per user, max frequency, and cap
      `slippagePercent` at 1–2% (today `/api/bitaroo/orders` allows up to 10). Cap the **final computed
      order**, not only the base amount, and derive cron expressions from allowlisted frequencies.
- [ ] Per-user audit log of every credential use.
- [ ] Documented incident-response and key-revocation plan, plus terms/disclaimer.
- [ ] Only then: invite person #2, after §2 gates are all ticked.

### 8.1 Rolling compatibility sequence

Phase 4 is at least three deployments, not a single cutover:

1. Deploy additive authenticated, explicit-tenant Convex functions while retaining legacy HTTP
   functions and the executor's legacy credential fallback.
2. After Phase 3 adoption, deploy Next routes that use a fresh per-request access token and
   server-side tenant credentials. Keep old callers compatible through the overlap/rollback window;
   credential and money/configuration writes remain locked.
3. After read-only acceptance and the rollback window, remove browser state, the four legacy human
   Convex HTTP routes and `getFirst`. Retire legacy executor/crypto compatibility only after a
   separately verified credential cycle.

Rollback before step 3 is Next first. After the old Convex routes are removed, restore compatible
Convex routes before rolling Next back.

### 8.2 Pre-September local tranche (not deployed)

- [x] Public read-only tenant queries structurally require WorkOS authentication and resolve the
      exact token subject through `users.by_workos_user_id.unique()`. Tests cover unauthenticated,
      unknown, duplicate and cross-tenant cases; no ciphertext is returned.
- [x] An internal sanitized identity inspection query reports only IDs, flags and counts for the
      authenticated acceptance procedure.
- [x] Pure, unwired policy code tests amount bounds, final computed-order caps, 1–2% slippage,
      allowlisted frequencies/server-derived cron expressions, strategy limits and preservation of
      unchanged or overdue schedules.
- [x] `POST /api/purchases` and Quick Buy are locally disabled so browser-bearer removal cannot
      expose an unscoped manual-history write or a misleading money control. Do not deploy this
      feature branch until the mandatory episode review below is recorded.
- [x] A fresh server-only `ConvexHttpClient` is created for each WorkOS access token; it is never
      shared between requests. A public authenticated credential locator returns only the exact
      tenant/credential IDs and verification flag, never ciphertext. The separate server-only
      resolver reads ciphertext through the existing `CRON_SECRET` channel, requires paired root
      HTTPS Convex deployment hosts, verifies both returned IDs, requires verified v2 fields and
      decrypts with locator-derived AAD. It is intentionally unwired from every route and from the
      executor until the Phase 3/§8.1 sequence permits it.
- [x] Server-only recent-authentication gates use AuthKit's signed `auth_time` with an inclusive
      five-minute window, return a no-store RFC 9470 `401` before any future sensitive action, and
      never carry/replay the original request. A separate authenticated GET accepts only three exact
      dashboard destinations and uses `maxAge: 0` to force active authentication. Generic tenant
      and stable exact-owner variants are separate so later multi-tenant authorization cannot
      weaken invitation administration. The gates remain unwired from credential, strategy and
      money routes until the post-adoption cutover.
- [x] A pure, runtime-unwired invite-access policy models only application-wide WorkOS invitations,
      requires exact owner approval backed by server-derived recent-auth evidence, binds acceptance
      to WorkOS `accepted_user_id` and the authenticated profile, and can provision only a new or
      provably empty tenant with `tradingEnabled: false`. Accepted, revoked and expired grants are
      terminal; delayed terminal observations reconcile from authoritative vendor timestamps, and
      expiry requires a matching vendor `expired` snapshot. Runtime, operational-script and root
      entry-point scans preserve the unwired boundary. Before adoption, vendor and authentication
      evidence must be fetched server-side, then all database uniqueness/empty-state checks,
      provisioning and the grant transition must run in one Convex OCC mutation with concurrent
      replay tests; the pure contract is not an atomicity substitute.
- [x] An additive credential-use audit table has an internal-only, bounded, OCC/idempotent batch
      writer and an authenticated, exact-tenant, bounded paginated reader that exposes only fixed
      source/operation/context metadata and timestamps. The writer and all Bitaroo/credential/
      execution integration remain unwired. The future observer must create a fresh `useId` for
      each low-level Authorization-bearing fetch dispatch attempt, including each read retry, while
      delivery retries reuse that event. This is best-effort operational evidence, not proof that
      Bitaroo received the request, and audit delivery must never control order retry, claim,
      reporting, rearm or execution outcome. Retention is **90 days from `recordedAt`**; before
      wiring, add a bounded internal/manual purge path using `by_recorded_at`, with no new scheduler
      and no dependency from trading behavior. The main Phase 4 audit checkbox remains open until
      fetch instrumentation, retention enforcement and their own episode review are complete.
- [x] A production incident-response and key-revocation runbook now separates active compromise
      from routine rotation; preserves buy-only, at-most-once execution, the single scheduler,
      tenant isolation and Phase 3's forward-fix boundary; and requires schedule snapshots,
      read-only credential validation and independent recovery acceptance. A companion Bitaroo
      evidence record documents current official facts, unresolved permission/scope/rate-limit
      questions, a signed-in metadata-only checklist and the exact written questions for support.
      A separate counsel requirements register covers AUSTRAC item 50A, Privacy/NDB, consumer law,
      data handling, consent and mandatory risk disclosures without presenting itself as operative
      legal text. The documents are locally safety-tested; the mandatory episode review and five-
      scenario no-production tabletop passed with no remaining P0–P3 finding. The main Phase 4
      incident/terms checkbox remains open until counsel approves user-facing documents and Bitaroo
      resolves the external gates. Legacy replacement-key persistence/revocation is also blocked
      until a separately reviewed value-free post-write verifier proves stored read-back/decryption.

**Also worth doing:** publish the repo as a documented self-host / one-click deploy. That is the
right answer for anyone outside the invite list — it moves key custody to them and drops them out of
the AUSTRAC/Privacy analysis entirely. But auth is a hard prerequisite; shipping it today would
multiply vulnerable deployments.

---

## 9. Cost

| | 1 user | 10 users | 100 users |
|---|---|---|---|
| WorkOS AuthKit (incl. MFA) | $0 | $0 | $0 (free to 1M MAU) |
| Convex | $0 | $0 | $0 (Starter) |
| Vercel | $0 (Hobby) | $0 (Hobby) | ~$20/mo (Pro) |
| **Total** | **$0** | **$0** | **~$20/mo** |

Two costs not on the table:

1. **Vercel Hobby is non-commercial personal use only.** Free-for-friends is fine; charging anything,
   or taking a donation, requires Pro regardless of load.
2. **The real ceiling at ~100 users is engineering, not money.** ~400 daily jobs at ~8s each is
   ~3,200s against ~4,320s/day of executor budget. It fails *silently as lateness*, not as an error.
   Fixing it means fanning out — a larger project than everything above.

---

## 10. Residual risk (no architecture removes these)

- **You can decrypt every user's exchange credentials.** Trades run while users sleep, so the server
  must hold trading authority. There is no proof to a user or a court that you didn't trade their
  funds. This is why the invite list is permanent.
- **You are the MFA recovery mechanism.** WorkOS documents the MFA toggle and TOTP enrolment but not
  backup/recovery codes, and notes the requirement does not apply to SSO users. If a friend loses
  their phone, recovery means you deleting their factor in a dashboard — bypassing MFA entirely and
  granting trading access to real money. Confirm whether password reset re-challenges the second
  factor, and write down the procedure you will actually follow.
- **AUSTRAC item 50A is unresolved and the window has closed.** New virtual-asset designated services
  took effect **31 March 2026**; item 50A covers "*making arrangements for*" the exchange of virtual
  assets, drafted to catch intermediaries who don't execute the exchange themselves. Registration
  deadline was **29 July 2026**. Registrable services generally may not be provided before approval
  (up to 90 days). If required it brings an AML/CTF program, KYC and reporting — and via OAIC
  guidance it strips the small-business privacy exemption, pulling you into the APPs and the NDB
  scheme. The statutory tort for serious invasions of privacy commenced 10 June 2025 and reaches
  individuals; there is no corporate veil unless you incorporate. *Not legal advice — get advice
  before the second user, not after.*
- **You cannot verify a user's key lacks withdrawal permission.** Say so plainly in the UI rather
  than implying you check. Even a genuinely buy-only key destroys value via bad fills.
- **Bitaroo's rate limit is measured, not promised** (~180/60s, unclear whether per-IP or per-key),
  and both Vercel and Convex egress from shared IP ranges.
- **`ENCRYPTION_KEY` and the machine secrets both live in Vercel env.** One Vercel compromise still
  yields plaintext for everyone. Mark `ENCRYPTION_KEY` a Vercel *sensitive* variable **last** (it is
  one-way and stops `vercel env pull` returning it — record it in a password manager first).
- **The shared 45s executor budget fails silently.** A slow tenant defers everyone behind them, and a
  job that overruns loses its buy with no error anywhere. Add the heartbeat.
- **Assume the current secrets are burned** until §4.1 is done.

---

## 11. Episode review log

### 2026-08-09 — Incident, Bitaroo and legal-readiness foundation (local only)

**Implementation:** added a production incident/key-revocation runbook, a current official-source
Bitaroo access/terms evidence record and support questionnaire, and a qualified-counsel requirements
register for AUSTRAC item 50A, Privacy/APP/NDB, Australian Consumer Law, financial-services scope,
credential consent, retention, incidents and user disclosures. The README now reflects deployed
authentication, locked write/manual paths, unsupported general credential onboarding, server-side
encrypted custody, required WorkOS/Convex configuration and the limits of the application buy-only
boundary. The WorkOS recovery runbook now separates dashboard-team access, AuthKit app sessions,
API keys and sealed cookies; removes an undocumented app-user deactivate/reactivate lifecycle;
accounts for the five-minute issued-JWT window; and requires explicit old-key retirement plus
post-retirement authentication acceptance. No runtime or money-path file changed.

**Mandatory independent review:** three delegated reviewers checked current official Bitaroo,
WorkOS, Vercel, Convex, OAIC, AUSTRAC and ACCC guidance; the complete diff; tenant isolation; and all
six financial Safety Invariants. Findings fixed before approval included an unsafe active
`CRON_SECRET` response, Instant Rollback to historically unsafe code/environments, incomplete
rollback invariant checks, a schedule read attempted while Convex was paused, incorrect attempt-
finalization field names, conflating sanitized config reads with all-field schedule evidence, a
legacy Bitaroo installer falsely treated as read-back proof, replacement activation before proof,
an undocumented WorkOS user lifecycle, dashboard/app session conflation, issued-JWT and cookie
semantics, incomplete WorkOS old-key retirement, stale README custody/auth/setup claims, and a
tenant-isolation containment path that did not stop imminent scheduled execution. Final reviewers
reported no remaining P0–P3 finding.

**No-production tabletop:** five hypothetical scenarios used placeholder timestamps/receipts only:
(A) Bitaroo key theft with an ambiguous order, (B) exposed `CRON_SECRET` before `:17`, (C) lost owner
MFA with a potentially stolen AuthKit session, (D) exposed WorkOS API key, and (E) suspected
executor tenant-isolation regression immediately before a scheduled tick. Each preserved no-retry,
claim/schedule evidence, one scheduler, buy-only and secret hygiene. Scenarios B/E paused Convex,
used reviewed forward deployment, resumed outside `:17`, separated authenticated config
connectivity from exact-user all-field `scheduledJobs:list`, and re-paused on any discrepancy.
Scenario A contained access but correctly left recovery blocked until the value-free persisted-
ciphertext verifier exists. Scenarios C/D honored the JWT-expiry window and separated app sessions,
dashboard sessions, API keys and cookies. All five reruns passed with no P0–P3 finding. No real
vendor, production, session, factor, deployment, secret, credential, schedule, cron, claim or order
action occurred.

**Verification:** focused incident/lockdown/order suites passed **26 tests / 138 assertions**. The
full verification result is recorded after the final diff below. Root and Convex TypeScript, ESLint,
the 23-route production build and `git diff --check` pass. No sell/withdraw capability, second
scheduler, ambiguous order retry, falsy money fallback, fee-blind balance check or secret logging
was added.

**Release decision:** approved as reviewed local operational/legal groundwork only. The feature
branch remains undeployed. Do not revoke the old Bitaroo key based on the current legacy installer;
do not invite a second person; and do not close the main Phase 4 incident/terms gate until the
post-write verifier, written Bitaroo permission/scope/rate-limit answers and counsel-approved
user-facing Terms, Privacy Policy and consent flow are complete.

### 2026-08-09 — Credential-use audit foundation (local, write/exchange-unwired)

**Implementation:** added an append-only `credentialUseAuditEvents` table with global delivery-key,
tenant/time and retention indexes; closed source, operation and context enums; an internal-only
batch mutation; and a public authenticated sanitized reader. A use is designed as one low-level
Bitaroo fetch dispatch attempt carrying Authorization, so a read retry receives a new UUID while
redelivery of the same audit event reuses it. The mutation validates batch/UUID/timestamp bounds,
the exact operation/context matrix, exact legacy-versus-tenant credential ownership, source
chronology and impossible/malformed persisted timestamps. Indexed read-before-insert makes exact
redelivery idempotent under Convex OCC; conflicting reuse aborts the transaction. Public pagination
derives the WorkOS tenant, caps rows/bytes and omits user, credential and delivery IDs plus all
credential, request, response, money, order, error and network metadata. Only this sanitized reader
is generated publicly; no exchange, credential, route, UI, cron, executor or script calls the
writer. A 90-day retention decision is recorded in §8.2, but purge implementation is a mandatory
pre-wiring gate.

**Mandatory independent review:** three delegated reviewers checked current Convex 1.43 pagination,
authentication and OCC behavior, the complete schema/generated/public/internal surface, privacy and
tenant isolation, malformed persisted state, cursor reuse, audit meaning and every financial Safety
Invariant. Findings fixed before approval included a cursor test that swallowed its own assertion;
the missing current order-cancellation taxonomy; unconstrained operation/context pairings;
backdating before a credential source existed; non-finite/zero persisted creation timestamps;
validator-level buy-only guard coverage; and wording that incorrectly called the authenticated
reader runtime-unwired. Final reviewers reported no remaining P0–P3 findings.

**Verification:** focused audit suites passed **15 tests / 239 assertions**; `bun test` passed
**352 tests / 0 failures / 1,448 assertions**; root TypeScript passed serially after the production
build, Convex TypeScript and ESLint passed, `bun run build` passed all 23 routes, Convex codegen
passed against development, and `git diff --check` passed. Development bindings/functions were
refreshed; production Convex, Vercel, Bitaroo, credentials, schedules, claims and orders were not
touched. No sell/withdraw workflow, scheduler, ambiguous order retry, claim/report/rearm change,
money fallback, fee-blind balance check or secret logging was added.

**Release decision:** approved only as an additive local foundation. The feature branch remains
undeployed and audit writes remain uncalled. Before runtime wiring, define the no-await observer at
the low-level authorized fetch boundary, bounded non-controlling delivery and 90-day purge path,
then independently review fault injection proving audit failure cannot resend or reinterpret an
order or alter claim/report/rearm behavior.

### 2026-08-09 — Invite-only access policy (local, runtime-unwired)

**Implementation:** added a pure invite-access state machine for future owner approval, acceptance,
revocation and expiry. Approval requires the exact configured owner and the WorkOS-derived
authentication timestamp within an inclusive five-minute window. Only application-wide
invitations (`organizationId` and `roleSlug` both null) are accepted; this scope is persisted and
revalidated with the full finite timestamp proof on every transition. Acceptance binds WorkOS's
authoritative `accepted_user_id` to the current authenticated subject, uses the authenticated
profile email only as metadata, and emits only subject, email and literal `tradingEnabled: false`.
Any existing trading, legacy credential, credential-row, strategy, job or purchase state blocks
provisioning. Delayed accepted/revoked observations remain reconcilable, while expiry requires the
matching authoritative expired snapshot. The exact-owner recent-auth helper now carries its
WorkOS-derived `authenticatedAt` evidence instead of discarding it. No route, UI, Convex function,
operational script or executor imports the policy.

**Mandatory independent review:** three delegated reviewers checked the installed WorkOS Node
10.9.0 invitation shape and current WorkOS invitation/reauthentication documentation, authorization
and replay behavior, malformed/deserialized inputs, tenant-state isolation, integration sequencing,
all six financial Safety Invariants and the complete diff. Findings fixed before approval included
incomplete persisted-grant validation; missing application-versus-organization scope; delayed
accepted/revoked lockout; local-clock-only expiry; discarded auth-time provenance; truthy instead
of exact-false tenant evidence; incomplete terminal replay coverage; and incomplete app/component/
Convex/library/script/root unwired scans. Final reviewers reported no remaining P0–P3 findings.

**Verification:** focused invite and recent-auth suites passed **28 tests / 342 assertions**;
`bun test` passed **337 tests / 0 failures / 1,208 assertions**; root TypeScript passed serially
after the build, Convex TypeScript and ESLint passed, `bun run build` passed all 23 routes, and
`git diff --check` passed. No production, Convex-production, exchange, credential, schedule, claim,
order or other real-money call was made. No sell/withdraw capability, second scheduler, ambiguous
order retry, falsy money fallback, fee-blind balance check or secret logging was added.

**Release decision:** approved only as local additive policy groundwork. It remains runtime-unwired
and the feature branch remains undeployed. Runtime adoption is blocked until Phase 3 and must fetch
vendor/auth evidence server-side and atomically perform grant/invite/user uniqueness, exact-user
tenant inspection, empty-state validation, provisioning and transition in one Convex mutation with
concurrent replay coverage.

### 2026-08-09 — Recent-authentication foundation (local, action-unwired)

**Implementation:** added a server-only five-minute recent-auth gate for future tenant-sensitive
credential, schedule and manual-buy actions, plus a stable owner-only variant for invitation/access
administration. The latter independently requires exactly one configured owner ID and exact subject
equality before checking freshness, so broadening ordinary tenant access cannot weaken owner
operations. Stale/missing/malformed/inconsistent `auth_time` results fail with a no-store RFC 9470
`401` and a relative local link; AuthKit evaluation failures return no-store `503` without a loop.
The authenticated, proxy-protected GET `/reauthenticate` accepts only `/dashboard`,
`/dashboard/settings` or `/dashboard/strategies`, then calls WorkOS with `maxAge: 0`. It is GET-only,
parses no body and never receives, stores, redirects with or replays an API key, strategy payload,
amount, Convex mutation or order request. No sensitive route calls either gate yet.

**Mandatory independent review:** three delegated reviewers checked the installed AuthKit 4.3.1 /
WorkOS Node 10.9.0 behavior, RFC 9470 response, owner/tenant authorization separation, proxy and
route layering, open-redirect resistance, all six financial Safety Invariants, and the complete
diff. Review findings were fixed and rechecked: the first draft's injectable dependencies could
bypass authentication; an invalid `authenticatedAt` paired with `isStale: false` was accepted; the
external PKCE URL was initially generated inside the stale request; explicit GET-only/action-free
and actual proxy-matcher regressions were missing; and the generic helper could have been mistaken
for a permanent owner boundary. Final reviewers reported no remaining P0–P3 findings.

**Verification:** focused review passed up to **23 tests / 168 assertions**; `bun test` passed
**322 tests / 0 failures / 997 assertions**; root TypeScript passed when run serially after the
production build (the first parallel run raced the build's `.next` type regeneration); Convex
TypeScript and ESLint passed; `bun run build` passed all 23 routes; and `git diff --check` passed. No
sell/withdraw capability, scheduler, order retry, claim/report change, money fallback, fee-blind
balance check, secret logging or action replay was added.

**Release decision:** approved only as local additive groundwork. The `/reauthenticate` endpoint and
gates remain undeployed on this feature branch, and the gates remain action-unwired until Phase 3
and the rolling Phase 4 cutover. WorkOS dashboard-team MFA/recovery, replacement Bitaroo credential
and the external terms/legal/rate-limit gates remain open.

### 2026-08-09 — Server-only tenant credential boundary (local, unwired)

**Implementation:** added a fresh-per-request authenticated Convex client, a public exact-subject
credential locator that returns no ciphertext, and a server-only credential resolver. The resolver
keeps the WorkOS bearer on the `.convex.cloud` query channel and `CRON_SECRET` on the paired
`.convex.site` server channel; rejects split deployments, insecure/non-root hosted URLs, missing or
unverified rows, pending/legacy/malformed/tampered/field-swapped ciphertext and foreign user or
credential IDs; and builds v2 AAD only from the authenticated locator. Both secret-capable modules
carry Next's `server-only` boundary. No route, UI, cron, executor, schema, schedule, order or
deployment configuration imports this foundation yet. Code generation uploaded only to the
development deployment; production Convex and Vercel were not changed.

**Mandatory independent review:** three delegated reviewers checked current WorkOS 4.3.1, Convex
1.43.0 and Next server-only guidance; tenant isolation and secret-channel separation; every
financial Safety Invariant; and the complete tracked/untracked diff. Their initial blockers were
fixed before approval: a Bun mock tuple broke root TypeScript/build; hosted deployment matching
accepted an insecure actions scheme; server-only markers were missing; and the executor-unwired
state lacked a regression test. The corrected diff adds HTTPS/root/no-credentials-query-hash-port
validation, loopback-only local HTTP, explicit server-only markers, malformed and wrong-ID cases,
and a source guard forbidding any post-claim `/credentials/get` call. Final reviews reported no
remaining P0–P3 findings.

**Verification:** focused reviewer suites passed (up to **72 tests / 229 assertions**); `bun test`
passed **309 tests / 0 failures / 866 assertions**; root and Convex TypeScript passed; ESLint passed;
`bun run build` passed all 22 routes; `bunx convex codegen` passed; and `git diff --check` passed. No
sell/withdraw capability, scheduler, order retry, money fallback, fee-blind balance check, secret
logging or browser credential exposure was added.

**Release decision:** approved only as local additive groundwork. It remains undeployed and unwired
until Phase 3 finishes after the September 1 execution and the rolling Phase 4 cutover reaches the
server-read deployment. Existing WorkOS MFA/recovery, replacement Bitaroo credential and external
terms/legal/rate-limit gates remain open.

### 2026-08-09 — Pre-September tenant-read foundation and security operations

**Local implementation (not deployed):** the feature branch adds structurally authenticated,
read-only Convex tenant queries; a sanitized internal identity inspection query; pure unwired
amount/slippage/frequency/strategy/schedule policy guards; and a recovery runbook. Manual purchase
recording now returns 405 and Quick Buy has no interactive controls. A pattern-based ESLint rule
blocks raw public Convex query, mutation and action builders outside the authenticated wrapper. The
tenant queries return no credential material and fail closed for unauthenticated, unknown,
duplicate, cross-tenant and duplicate-schedule states. The rolling three-deployment sequence and
fresh 6/6/17 browser-bearer inventory are recorded in §8.

**Independent mandatory review:** three delegated reviewers covered WorkOS/token/recovery safety,
all six financial invariants, tenant isolation and rolling compatibility. Review findings were
fixed and rechecked: raw-builder alias/nested-import bypasses are blocked; JWT `sub` is distinct
from the AuthKit SDK user object; schedule ownership and duplicate jobs fail closed; bidirectional
tenant isolation is tested; `job.lastRun` preserves the existing API contract; Quick Buy is fully
inert; and the inventory is current. Final reviews reported no remaining P0–P3 finding. No sell or
withdraw feature, second scheduler, order retry, falsy money fallback, fee-blind balance check or
secret logging was introduced.

**Verification:** `bun test` **292 passed / 0 failed / 808 assertions**; root and Convex TypeScript
passed; ESLint passed; `bun run build` passed all 22 routes; generated bindings were regenerated;
and `git diff --check` passed. The tenant feature branch remains undeployed pending Phase 3 and the
documented rolling cutover.

**Production security operations:** unused WorkOS MCP access, including production and write
access, was disabled. The first dashboard-team MFA draft was cancelled before registration after
its manual-key view became visible to the automation layer; a replacement enrollment was opened
without inspecting its factor and remains pending human completion. The existing local and Vercel
encryption keys matched without disclosure. A corrected sensitive Vercel ring using the exact
stored ciphertext ID `legacy` plus primary `k2` was staged, and both values were stored separately
in macOS Keychain through Security.framework. Offline checks against the protected production
backup proved both credential fields decrypt under `legacy`, rotate to `k2`, and decrypt after
rotation; no credential, ciphertext or plaintext was printed. A fresh read-only schedule snapshot
still matches all six baseline rows. The separately reviewed environment-activation redeploy rebuilt
the exact existing production deployment outside the hourly `:17` window and aliased it to
`btc-stacker.vercel.app`; no feature-branch or Convex code was deployed. Health returned 200,
unauthenticated cron and a human read returned 401, all five locked write/manual-trade probes
returned 405, and the post-deploy six-row schedule snapshot remained byte-for-byte unchanged.

**Remaining gates:** complete and enforce WorkOS dashboard-team MFA; confirm WorkOS recovery with
the vendor; identify, persist and validate the replacement Bitaroo key before revoking the old key;
decide whether to fund the September buy; and keep Phase 3 adoption held until 2 September. The
official Bitaroo terms/API recheck still provides no affirmative third-party-key, withdrawal-scope
or rate-limit contract, so the second-user gates remain open.

### 2026-08-08 — Production auth configuration and final release review

**Production auth:** billing activated the WorkOS production environment. The exact production
URLs, session limits, password policy, required application MFA, disabled signup/SSO/consent/
passkeys/magic-auth/impersonation and JWT audience were verified in the dashboard. A production API
key was stored only in macOS Keychain and Vercel Production. All six Vercel auth variables and the
matching Convex production client ID are configured. The sole owner
`user_01KZG3M3H6FJ082ZQCVR8K5TRA` is exactly allowlisted and remains inactive pending the reviewed
deployment and dashboard-team MFA.

**Mandatory independent reviews:** three delegated reviewers rechecked authentication, every money
invariant, tenancy/adoption and rolling-deployment compatibility. Review caught and fixed a React
state-in-effect lint error, a stale Phase 3 snapshot/rollback runbook, and a delayed legacy key-
rotation/adoption race. The definitive rotation fix is exact-user/two-ciphertext CAS; the rolling
`/keys/upsert` compatibility path resolves/creates/updates only inside one Convex mutation and can
never select a WorkOS identity. Adoption rejects unfinalized attempts, and a real claim/report test
proves a fresh finalized post-September snapshot is preserved byte-for-byte. Final follow-up reviews
reported no remaining P0–P2 code finding.

**Verification:** `bun test` **267 passed / 0 failed / 736 assertions**; ESLint passed with no
warning; root and Convex TypeScript passed; `bun run build` passed all 22 routes; and
`git diff --check` passed. The pre-release read-only production schedule still matched all six §4.2
rows exactly. All six historical jobs had neither an attempt key nor a finalization marker. No valid-
secret cron, claim mutation, order request, schedule write or balance-changing action was used.

**Deployment and anonymous acceptance:** Convex deployed first with only additive indexes/functions;
the six schedule rows were unchanged immediately afterward. Vercel then built and deployed the 22-
route authenticated release and aliased it to `btc-stacker.vercel.app`; the six rows remained
unchanged again. Anonymous `/`, `/sign-in` and `/dashboard` redirect; health returns 200; cron and a
human read API return 401; and all five locked credential/order/strategy write probes return 405.
No valid-secret cron probe was used.

**Remaining external gates:** finish WorkOS dashboard-team MFA, activate the owner, locally verify
one real token without logging it, and complete authenticated
acceptance. The inactive deployment and anonymous/read-only acceptance are complete. The stored
legacy Bitaroo credential still passes a read-only balance request, which
does not prove the reported replacement is installed or the superseded key is revoked; revoke
nothing until the replacement identifier is matched and persisted. Encryption-key rotation also
remains. Phase 3 stays prohibited until 2 September and must use a fresh finalized post-run snapshot.

### 2026-08-08 — Production lockdown plus integrated auth/tenancy release candidate

**Production containment:** an isolated four-route hotfix was built and independently reviewed,
then deployed to `btc-stacker.vercel.app`. `POST /api/settings`, `POST`/`DELETE
/api/bitaroo/orders`, `POST /api/strategies/sync` and `POST /api/strategies/execute` all return 405
with `Allow`; `/api/health` remains 200 and an unauthenticated `/api/cron` remains 401. The hotfix
did not include or deploy Convex code, invoke cron, claim a job, change a schedule, or call Bitaroo.
`CRON_SECRET` was then rotated in Convex and Vercel, the same reviewed hotfix was redeployed on the
Node 22 runtime, and the two vendor values were compared to the Keychain record without disclosure.

**Integrated implementation:** AuthKit route/page enforcement, exact-one stable owner authorization,
the additive tenancy schema, identity provisioning, dual-read credential precedence, AAD-bound v2
credential encryption, compare-and-swap rotation, atomic reporting, heartbeat state, guarded
credential staging, and an exact-snapshot/transactional legacy adoption command are staged locally.
Ciphertext rotation is bounded housekeeping that runs only after execution and final reporting; it
cannot consume an already-claimed buy. New tenant execution requires explicit
`tradingEnabled: true`; undefined remains compatible only with the legacy credential path. The
Bitaroo creation client now rejects sells at both its type and runtime boundaries.

**Independent episode reviews:** three delegated reviewers covered authentication/CSP,
tenancy/adoption/credential execution, and the complete financial-safety/UI diff. Their findings
were fixed and re-reviewed: optional key rotation no longer gates execution; undefined tenant
permission fails closed; multiple owner IDs fail closed; browser credential removal cannot be
mistaken for disabling scheduled purchases; all locked writes are visibly disabled; and Quick Buy
keeps a raw money draft. Follow-up reviews reported no remaining P0-P2 implementation finding.

**Verification:** `bun test` **263 passed / 0 failed** after the final buy-only regression was added;
root and Convex TypeScript passed; `bun run build` passed all 22 routes; generated Convex bindings
were regenerated successfully against the development deployment; and `git diff --check` passed.
ESLint again produced no output for over one minute and was stopped with exit 130 under the known
tooling guidance, so lint cleanliness is not claimed.

**External configuration completed at that checkpoint:** WorkOS staging URLs, required application
MFA, disabled signup/SSO/passkeys/magic auth/impersonation, session limits, password policy and JWT
audience were configured. The Vercel project runtime was 22.x. Development Convex had the staging
client ID and fresh generated bindings. The newer entry above records production activation.

**Remaining production blockers at that checkpoint:** owner WorkOS team-account MFA and invitation
acceptance; production activation/billing and auth variables; one real-token check; Bitaroo/cron/
encryption rotation; and read-only acceptance. The newer entry above supersedes this list. Phase 3
row adoption remains prohibited until 2 September so the 1 September buy cannot be disturbed.

### 2026-08-08 — Phase 0 plus auth/reporting prerequisites (local only)

**Independent review:** three delegated reviewers separately covered Phase 0/functionality, AuthKit
and route isolation, and the Convex tenancy/money path. Their critical/high findings were resolved
before this entry: the misplaced `finalize` type, AuthKit intercepting cron/API semantics, attempts
remaining re-armable after a purchase, and invalid job/strategy relationships becoming invisible.
Follow-up medium findings were also fixed: immutable order IDs, monotonic purchase status,
idempotent reporting-only retries, stale heartbeat suppression, fail-closed executor-response
validation, failed-job/budget health, exact
cron/health matcher boundaries, exhaustive API-route security classification, and false UI copy.

**Safety result:** no sell/withdraw workflow, second scheduler, ambiguous order retry, falsy money
fallback, fee-blind balance check, or secret logging was introduced. The Bitaroo order POST is still
at-most-once; only the idempotent Convex execution report has a bounded retry. No production cron,
claim mutation, credential write, order, or other real-money probe was run.

**Verification:** `bun test` **224 passed / 0 failed**; root and Convex TypeScript passed;
`bun run build` passed all 22 routes; Next's matcher utility verified cron/health exclusion and API/
dashboard inclusion; `git diff --check` passed. ESLint remained at 0% CPU without output for over a
minute and was stopped with exit 130 under the repository's known-tooling guidance, so lint
cleanliness is not claimed. After explicit approval, `convex-test` 0.0.55 was added and now executes
the real claim/report mutations against its in-memory Convex implementation in 13 behavioral cases:
claim finalization reset, atomic combined writes, finalization, stale attempts, allowed/rejected/
capped re-arm, immutable order identity, monotonic status, invalid ownership, cross-tenant rejection
and conflicting-input zero-write behavior. Pure transition and structural safety tests remain as
defense in depth. A follow-up independent money-path review reran the combined behavioral/helper
suite (23 tests, 71 assertions) and reported no remaining P0–P2 harness findings.

**Release blockers:** this combined working tree is not deployable as the standalone Phase 0 patch.
Complete the unchecked WorkOS/MFA/signup/environment gates first. `bunx convex codegen` is blocked
until the development Convex deployment has `WORKOS_CLIENT_ID`; `_generated/api.d.ts` was updated
consistently for local/CI type-checking, but codegen must be rerun after that environment is
configured. Deployment order is Convex first, then Next; rollback order is Next first, then Convex.
Secret rotation and the §4.2 read-only schedule capture are still mandatory.

**Primary research checked this episode:** [WorkOS AuthKit Next.js SDK](https://workos.com/docs/sdks/authkit-nextjs),
[invite-only signup](https://workos.com/docs/authkit/invite-only-signup),
[sessions](https://workos.com/docs/authkit/sessions),
[Convex WorkOS configuration](https://docs.convex.dev/auth/authkit/),
[Convex custom JWTs](https://docs.convex.dev/auth/advanced/custom-jwt),
[Convex function testing](https://docs.convex.dev/testing/convex-test),
[Next.js proxy](https://nextjs.org/docs/app/getting-started/proxy),
[Vercel Node runtimes](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions), and
[Bitaroo's official API](https://api-docs.bitaroo.com.au/). The current legal-risk wording was
cross-checked against [AML/CTF Act item 50A](https://www.legislation.gov.au/C2006A00169/2026-03-31/2026-03-31/text/original/epub/OEBPS/document_1/document_1.html),
[AUSTRAC registration guidance](https://www.austrac.gov.au/new-austrac/enrol-or-register/register-us-remittance-or-virtual-asset-service-provider),
and [OAIC privacy guidance](https://www.oaic.gov.au/privacy/privacy-guidance-for-organisations-and-government-agencies/organisations/privacy-guidance-for-reporting-entities-under-the-anti-money-laundering-and-counter-terrorism-financing-act).
