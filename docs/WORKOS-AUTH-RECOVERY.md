# WorkOS authentication recovery runbook

This runbook covers two separate security boundaries:

- **WorkOS dashboard-team access** controls the WorkOS production configuration and API keys.
- **BTC Stacker app-owner access** is the AuthKit user allowed to sign in to the application.

The production AuthKit client is `client_01KZFY5DSC10CRW0C35V9KCSF4`. The only permitted app-owner
user is `user_01KZG3M3H6FJ082ZQCVR8K5TRA`. The application is intentionally single-owner. This
document does not authorize an agent to activate a user, change production, or handle a person's
MFA factor.

## Rules that must not be weakened

- Never disable application MFA or dashboard-team MFA to recover access.
- Never enable sign-up, SSO, passkeys, magic authentication, impersonation, or additional users as
  a recovery shortcut. Do not change the exact production owner allowlist or create a replacement
  owner. The app fails closed if multiple owner IDs are configured.
- Never record or expose session cookies, raw JWTs, access or refresh tokens, TOTP seeds, API keys,
  cookie passwords, or exchange credentials. Record identifiers and sanitized outcomes only.
- Never call `/api/cron` with a valid secret, claim a scheduled job, place an order, or change a
  schedule while testing authentication.
- MFA-factor deletion is irreversible. Do not delete a factor before deactivating the affected
  identity, revoking its sessions, verifying the person out of band, and recording approval.

## Before the first owner sign-in

1. In the WorkOS dashboard member's own profile, enroll an MFA factor. Then, as an Admin, open
   **Settings > Authentication** and require MFA for the dashboard team.
2. In the same settings area, disable WorkOS MCP, production access through MCP, and write access
   through MCP because this deployment does not use them.
3. Record the date, administering member, MFA-enforcement result, and whether a second
   MFA-protected Admin exists. Do not record factor secrets.
4. Establish and record WorkOS Support's verified recovery route for the case in which no second
   Admin can sign in. Keep the corresponding item in `MULTI-TENANT-PLAN.md` open until WorkOS has
   confirmed it.

## Recover a WorkOS dashboard-team member

1. Stop and confirm that the request concerns the dashboard member, not the app-owner identity.
   Verify the person out of band and obtain a second-person approval where possible.
2. Another MFA-protected WorkOS Admin opens the affected member's row and selects **Reset MFA**.
   Only an Admin can perform this action. With team MFA required, the affected member must enroll a
   new factor at the next sign-in.
3. If no other Admin can sign in, do not relax MFA or create an unverified member. Use the
   pre-confirmed WorkOS Support route and retain the support case reference in the incident record.
4. After access is restored, review members, roles, invitations, MFA status, active sessions, and
   available audit activity. Reconfirm the production redirect/sign-out URLs, session settings,
   AuthKit features, and JWT configuration.
5. If dashboard or API-key compromise is plausible, revoke affected sessions, rotate the WorkOS
   production API key, update only the production-scoped Vercel variable, and redeploy. Reconfirm
   the exact owner allowlist independently.

A second Admin is another master key. If one is retained for recovery, require that member's own
MFA, grant no unnecessary access, and review the membership regularly.

## Recover the app-owner MFA factor

1. Confirm the exact AuthKit user ID is `user_01KZG3M3H6FJ082ZQCVR8K5TRA`. Deactivate that user and
   revoke their active AuthKit sessions before changing a factor.
2. Verify the owner out of band and obtain a second-person approval where possible. Record the
   actor, time, reason, user ID, factor ID, and sanitized result only.
3. Reset or delete only the affected factor using the documented WorkOS mechanism. Factor deletion
   cannot be undone.
4. Reactivate the same exact user. Do not create a replacement user or edit the allowlist. Required
   application MFA must force fresh enrollment or a fresh challenge before access is granted.
5. Verify the authenticated acceptance checklist below, then review sessions and revoke any that
   are not expected.
6. If account compromise is plausible, reset the owner's password, revoke all AuthKit sessions,
   and rotate the WorkOS production API key. Rotate the application cookie password only when
   cookie or session-signing material may be exposed; doing so invalidates all application
   sessions.

WorkOS's public documentation does not establish backup codes or a lone-Admin self-recovery path
for this deployment. Before activating the owner, obtain WorkOS confirmation of the support path
and whether password-reset authentication still requires the configured MFA challenge.

## Authenticated acceptance checklist

Perform this once, manually, with the owner present. Capture sanitized pass/fail evidence and the
observed issuer, but never copy tokens, cookies, TOTP secrets, or credentials into notes.

- [ ] Dashboard-team MFA is required, unused WorkOS MCP access is disabled, the recovery route is
      recorded, the exact app owner is inactive, and the six production schedules have been
      captured as a read-only baseline.
- [ ] A human activates only the exact app-owner user. The first hosted sign-in forces TOTP
      enrollment or challenge. If it does not, deactivate the user immediately and stop.
- [ ] Locally and without logging token material, cryptographically verify the access token as
      RS256 using the exact client's JWKS. Confirm the exact audience, an allowed exact WorkOS
      issuer (`https://api.workos.com/` or the legacy exact issuer
      `https://api.workos.com/user_management/client_01KZFY5DSC10CRW0C35V9KCSF4`), JWT `sub`
      equal to the exact owner ID, and valid `iat`, `exp`, `auth_time`, and `sid` claims. Separately
      confirm the AuthKit SDK/session user object's `id` equals the verified JWT `sub`. Confirm the
      access-token lifetime is approximately five minutes.
- [ ] `/`, `/dashboard`, and dashboard child pages load for the authenticated owner. Existing safe
      read APIs work where the browser already has the encrypted exchange key. Unsupported write
      methods continue to return `405`. Do not test with a valid cron secret or execute a strategy.
- [ ] Convex contains exactly one WorkOS-backed row for the exact ID and email, with
      `tradingEnabled: false`, no legacy key fields, no credential, and zero strategies, scheduled
      jobs, and purchases. The separate legacy owner still has the expected six strategies, six
      jobs, and four purchases.
- [ ] Sign out and confirm protected routes redirect to hosted sign-in. If incident scope requires
      it, revoke the tested session and confirm it no longer grants access.
- [ ] Re-read the six schedule rows and compare them byte-for-byte with the baseline. Append the
      sanitized results and observed issuer to `MULTI-TENANT-PLAN.md`.

Do not mark Phase 1 complete until every check passes. Do not begin the separately gated Phase 3
credential migration before its planned date and explicit authorization.

## Audit and rotation after any recovery

- Review WorkOS member and app-user states, factors, sessions, dashboard authentication policies,
  production redirect URLs, and available audit activity. Reconfirm Vercel variable names and
  production scope and the Convex WorkOS client ID without recording secret values.
- Rotate the WorkOS production API key after suspected dashboard or API-key exposure, update the
  production Vercel variable, redeploy, and revoke affected sessions.
- Rotate the application cookie password after suspected cookie or session-signing compromise,
  redeploy, and expect all application sessions to become invalid.
- Do not rotate `CRON_SECRET`, `ENCRYPTION_KEY`, or Bitaroo credentials as a routine part of auth
  recovery. Those values protect the real-money execution path and require a separately approved,
  safety-reviewed procedure.

## Official WorkOS references

- [Dashboard team authentication](https://workos.com/docs/dashboard/authentication)
- [Dashboard members and roles](https://workos.com/docs/dashboard/members-and-roles)
- [AuthKit MFA](https://workos.com/docs/reference/authkit/mfa)
- [Delete an MFA factor](https://workos.com/docs/reference/mfa/factor)
- [AuthKit sessions](https://workos.com/docs/authkit/sessions)
- [AuthKit reauthentication](https://workos.com/docs/authkit/reauthentication)
