# Multi-Tenant & Security Roadmap

**Status:** Phase 0 not started. App is live, single-user, and has an open unauthenticated vulnerability.
**Last updated:** 2026-08-08
**Owner decision on scope:** build multi-tenant, ship **invite-only**, never open public signup.

> **How to use this file.** Each phase is independently shippable and leaves the app in a safe state.
> Work top to bottom, tick the boxes, and update the Status line above. Section 3 records decisions
> that are already made — do not re-litigate them without new information. Section 8 is what stays
> risky no matter what, and is the reason the invite list is permanent rather than a launch phase.
>
> Read `agents.md` first. Its Safety Invariants are load-bearing on the money path and every phase
> below is written to preserve them.

---

## 1. Current state (verified 2026-08-08)

- Next.js 16.3 on Vercel (`btc-stacker.vercel.app`, Hobby) + Convex prod `hearty-warbler-142`. Bun.
- **One** production user: 6 `strategies` rows, 6 `scheduledJobs` rows, 1 `athState` row, 0 purchases.
- Enabled schedule: **DCA $90 AUD monthly**, cron `0 9 1 * *`, next run **2026-09-01 09:00 UTC**
  (claimed at 09:17 by the hourly Convex cron). Exchange balance was **$98.85 AUD**; a $90 buy needs
  **$90.62** including the taker fee, leaving ~$8. **The October run will fail unless topped up.**
- No `middleware.ts`, no `proxy.ts`, no auth library anywhere. `app/dashboard/*` renders to anonymous
  requests (verified: `/dashboard/settings` → 200 with the API-key form).

### 1.1 The open vulnerability

`POST /api/settings` has **no authentication**, and every Convex HTTP route resolves the user as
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
      not be verified externally, and the app *cannot* verify it: there is no scopes/introspection
      endpoint, and `CreateOrderParams` still accepts `side: "sell"`. If withdrawal cannot be
      disabled, do not accept anyone else's key.
- [ ] **Get a lawyer's view on AUSTRAC item 50A** (see §8). One conversation.
- [ ] **Email Bitaroo** about rate limits: measured ~180 requests/60s, undocumented, and it is
      unclear whether the bucket is per-IP or per-key. Vercel and Convex egress from shared IP
      ranges. Each job costs 6–7 requests. This one email de-risks more than most of the code below.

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

- [ ] Return **405** from `POST /api/settings`, `POST` + `DELETE /api/bitaroo/orders`,
      `POST /api/strategies/sync`, `POST /api/strategies/execute`.
- [ ] Make the `X-Encrypted-Api-Key` header **required** on `GET /api/bitaroo/market` (today it is
      optional, so that route is anonymous-callable).
- [ ] **Do not** touch `/keys/upsert` — `app/api/cron/route.ts` uses it to write back rotated
      ciphertext.

### 4.1 Assume compromise — rotate everything

The endpoint served unauthenticated credential-overwrite from a public URL. Logs cannot tell you
whether it was used.

- [ ] Revoke and reissue the **Bitaroo API key**.
- [ ] Rotate `CRON_SECRET` on Vercel **and** `bunx convex env set --prod CRON_SECRET <new>`.
- [ ] Rotate `ENCRYPTION_KEY` via the key ring the code already supports:
      `ENCRYPTION_KEYS={"k1":"<old>","k2":"<new>"}` + `ENCRYPTION_PRIMARY_KEY_ID=k2`.
      `rotateCiphertextIfNeeded()` re-encrypts on the next cron read. Drop `k1` only after a
      successful cycle. **Record both values in a password manager first.**
- [ ] Diff `strategies` and `scheduledJobs` against what you believe you configured — those rows were
      anonymously writable.

### 4.2 Record the acceptance test for the whole migration

```bash
bunx convex export --prod --path ./backup-2026-08-08.zip
bunx convex run --prod users:getFirst '{}'                         # capture legacy userId
bunx convex run --prod scheduledJobs:list '{"userId":"<legacy>"}'  # capture all 6 nextRun values
```

- [ ] Paste the 6 `nextRun` values here — Phase 3 must reproduce them byte-for-byte:
      ```
      (record them here)
      ```

---

## 5. Phase 1 — Auth. ~1 week. App becomes private, still single-user.

Safe to run before 1 September; does not touch the cron path.

- [ ] `bun add @workos-inc/authkit-nextjs @workos-inc/node`
- [ ] Vercel env: `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` (≥32 chars),
      `NEXT_PUBLIC_WORKOS_REDIRECT_URI`, `WORKOS_COOKIE_SAMESITE=strict`
- [ ] Convex env: `bunx convex env set --prod WORKOS_CLIENT_ID client_...`
- [ ] New: `proxy.ts`, `convex/auth.config.ts`, `app/callback/route.ts`
      (`export const GET = handleAuth()` — **nothing works without it**, and the redirect URI must be
      registered exactly in the WorkOS dashboard), `app/login/page.tsx`, sign-out route, `lib/auth.ts`.
- [ ] Call `requireUser()` **inside every route handler and dashboard page**. Do not rely on
      `proxy.ts` alone — Next.js docs warn a matcher change can silently remove coverage.
- [ ] Turn on **MFA** in WorkOS Dashboard → Authentication, and turn on MFA on **your own WorkOS
      account** — it is now the master key to every user's exchange credentials.
- [ ] **Restrict signup to your own email at the IdP** before the login page goes live.
- [ ] Verify `convex/auth.config.ts` against a real token: decode it and keep only the provider entry
      whose `iss`/`aud` matches. An entry without `applicationID` accepts any token from that issuer.
- [ ] Add a `lastTriggerAt` / `lastError` heartbeat row written by `cronTrigger` — today it swallows
      everything into `console.error`, so an auth mistake could silently stop DCA for weeks.

---

## 6. Phase 2 — Server-side credentials. ~1 week. Still single-user.

Additive schema only (new optional fields and empty tables always validate; a required field on an
existing row **fails the push**).

- [ ] Schema: `exchangeCredentials` table; optional `workosUserId` / `email` / `tradingEnabled` on
      `users`; `strategies.by_user_and_type`; `purchases.by_user_and_attempt_key`;
      `athState.market` as optional.
- [ ] Add `POST /keys/for-user`; rewrite `/keys/upsert` to take an explicit `userId`.
- [ ] Teach `claimDue` to **dual-read**: prefer `exchangeCredentials`, fall back to the legacy
      `users` row. **This ordering is load-bearing** — if `job.userId` is re-pointed before this
      ships, the executor hits the `!fullApiKey` branch, returns `rearmable: false`, and **trading
      stops silently with no retry**.
- [ ] Delete the bearer-token model in one change:
      - `lib/crypto.ts` — `decryptApiKeyHeader()` entirely, plus the 3-part brute-force loop that
        tries every ring key (it defeats key retirement).
      - All 8 request-side reads and 11 response-side sets of `X-Encrypted-Api-Key[-Rotated]`.
      - `app/api/settings/route.ts` — the whole `action:"test"` branch and the
        `encrypted*` fields from the `save` response.
      - Every `localStorage` credential site across the 4 dashboard pages.
- [ ] Re-enable key-saving and quick-buy behind `requireUser()`.
- [ ] Rewrite `app/dashboard/settings/page.tsx` — "*Keys are stored locally in your browser, never
      sent to external servers*" is **false today** and false in a different way after this change.
- [ ] Ship the `next.config.ts` header fix and a CSP.

---

## 7. Phase 3 — Migrate the production user. One transaction, from the CLI.

> **Hold until 2 September.** This is the only phase that touches the rows the 1 September buy
> depends on, and there is exactly one of that buy.

- [ ] Sign in once via WorkOS so `ensureForIdentity` inserts a **new, separate** `users` row.
- [ ] Run `convex/admin.ts:adoptLegacyUser` as an `internalMutation` from the CLI (zero network
      attack surface). It must, in one transaction: copy the ciphertext into `exchangeCredentials`,
      re-point `strategies` / `scheduledJobs` / `purchases` to the new `userId`, and delete the
      legacy row — **aborting** if the counts are not 6 and 6.
- [ ] `nextRun`, `cronExpression`, `enabled` and `lastAttemptKey` must **never** be touched. Those
      four fields are the entire definition of the scheduled buy.
- [ ] On Vercel, run a one-off script to re-seal the credential with AAD under the new
      `userId`/`credId` (needs `ENCRYPTION_KEY`, so it cannot happen inside Convex).
- [ ] Verify with a read-only `admin:preflight` query: 6 jobs on the new id, an
      `exchangeCredentials` row exists, and **`nextRun` matches §4.2 byte-for-byte**.
- [ ] Exercise the live path with `dryRun: true`.
      **Do NOT** verify with `bunx convex run --prod cronTrigger:run '{}'` — it places real orders.

---

## 8. Phase 4+ — Tenancy, then invites

- [ ] Delete `getFirst` and all five call sites in `convex/http.ts` (lines ~284, 340, 435, 500, 561).
- [ ] Move user-facing reads/writes to **public `ctx.auth`-guarded Convex functions**, called from
      route handlers via `ConvexHttpClient.setAuth(accessToken)`. Delete `/strategies/config`,
      `/strategies/sync`, `/purchases/list`, `/purchases/record` from `convex/http.ts`.
- [ ] Harden `/cron/record-execution`: require `jobId`, load the job, **derive `userId`/`strategyId`
      from it**, and reject when `attemptKey !== job.lastAttemptKey`.
- [ ] Add an ESLint `no-restricted-imports` rule banning raw `query`/`mutation` imports so new public
      functions fail closed rather than shipping unguarded.
- [ ] Server-side abuse limits: min/max amount, max strategies per user, max frequency, and cap
      `slippagePercent` at 1–2% (today `/api/bitaroo/orders` allows up to 10).
- [ ] Per-user audit log of every credential use.
- [ ] Documented incident-response and key-revocation plan, plus terms/disclaimer.
- [ ] Only then: invite person #2, after §2 gates are all ticked.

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
