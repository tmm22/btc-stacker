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
- MFA-factor deletion is irreversible. Do not delete a factor before revoking every active session,
  verifying the person out of band, obtaining approval, and confirming the exact supported WorkOS
  recovery mechanism. Do not invent an app-user deactivate/reactivate control or delete the user.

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
4. After access is restored, review dashboard members, roles, invitations, MFA status and available
   dashboard audit activity. Reconfirm the production redirect/sign-out URLs, AuthKit features and
   JWT configuration. The public AuthKit Sessions API is for application users, not WorkOS dashboard
   members; ask WorkOS Support to confirm/revoke dashboard sessions rather than conflating them.
5. If dashboard or API-key compromise is plausible, use the explicit WorkOS key-rotation sequence
   below and ask WorkOS Support about dashboard-session containment. Reconfirm the exact app-owner
   allowlist independently; AuthKit app-session revocation is a separate action.

A second Admin is another master key. If one is retained for recovery, require that member's own
MFA, grant no unnecessary access, and review the membership regularly.

## Recover the app-owner MFA factor

1. Confirm the exact AuthKit user ID is `user_01KZG3M3H6FJ082ZQCVR8K5TRA`. WorkOS's public app-user
   API does not document a deactivate/reactivate control for this application-wide user, and this
   deployment does not use organization memberships. Do not substitute user deletion, which is
   permanent. Keep the owner allowlist unchanged and begin by revoking sessions.
2. Verify the owner out of band and obtain a second-person approval where possible. Record the
   actor, time, reason, user ID, factor ID, and sanitized result only.
3. Paginate through every active session for the exact user ID, revoke each session, inspect every
   result, and re-list until no active session remains. Do not retain IP addresses or user-agent
   strings unless the incident's authorized evidence policy requires them. An empty list does not
   instantly invalidate an already issued access JWT: keep sensitive app actions locked and wait at
   least the configured five-minute maximum token lifetime after the last revocation before treating
   token access as expired. If immediate denial is required, forward-deploy a separately reviewed
   exact-subject application deny guard that excludes cron and health.
4. Reset or delete only the affected factor using a WorkOS-confirmed dashboard/API mechanism.
   Factor deletion cannot be undone. Never capture the enrollment QR code, URI, or TOTP secret.
5. Required application MFA must force fresh enrollment or a fresh challenge before access is
   granted. WorkOS has not publicly documented that exact recovery behavior for this deployment,
   so confirm it in staging and with WorkOS before relying on it in production.
6. Verify the authenticated acceptance checklist below, then paginate and review sessions again;
   revoke every unexpected session, re-list until none remains, and account for the five-minute JWT
   validity window before declaring containment.
7. If account compromise is plausible, reset the owner's password and repeat the explicit session
   revocation check. WorkOS documents that successful password reset revokes active sessions, but
   verification remains defense in depth. Rotate the WorkOS production API key separately if it
   may be exposed. Rotate the application cookie password only when cookie or session-sealing
   material may be exposed; doing so makes existing application cookies unreadable but does not
   replace server-side WorkOS session revocation.

WorkOS's public documentation does not establish backup codes or a lone-Admin self-recovery path
for this deployment. Before activating the owner, obtain WorkOS confirmation of the support path
and whether password-reset authentication still requires the configured MFA challenge.

## Authenticated acceptance checklist

Perform this once, manually, with the owner present. Capture sanitized pass/fail evidence and the
observed issuer, but never copy tokens, cookies, TOTP secrets, or credentials into notes.

- [ ] Dashboard-team MFA is required, unused WorkOS MCP access is disabled, the recovery route is
      recorded, the exact app owner has not yet completed sign-in, and the six production schedules
      have been captured as a read-only baseline. “Inactive” is observed state, not an operator
      deactivate/reactivate procedure.
- [ ] The exact app-owner performs the first hosted sign-in. It forces TOTP enrollment or challenge.
      If it does not, sign out, revoke every active session for the exact user, re-list to confirm
      none remains, and stop. Do not delete the user or weaken MFA.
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
      it, revoke the tested session, re-list until no active session remains, wait out the configured
      maximum access-token lifetime, and confirm the old browser session no longer grants access.
- [ ] Re-read the six schedule rows and compare them byte-for-byte with the baseline. Append the
      sanitized results and observed issuer to `MULTI-TENANT-PLAN.md`.

Do not mark Phase 1 complete until every check passes. Do not begin the separately gated Phase 3
credential migration before its planned date and explicit authorization.

## Audit and rotation after any recovery

- Review WorkOS member and app-user states, factors, sessions, dashboard authentication policies,
  production redirect URLs, and available audit activity. Reconfirm Vercel variable names and
  production scope and the Convex WorkOS client ID without recording secret values.
- Rotate a suspected WorkOS production API key by creating an additional production key, capturing
  it once into the Sensitive Vercel Production variable, forward-deploying the reviewed revision,
  verifying authentication-only behavior, and then revoking or expiring the old key. Never restore
  a compromised key. Repeat authentication-only verification after old-key retirement so closure
  proves the replacement deployment still functions. WorkOS API-key rotation does not revoke AuthKit
  sessions; perform the exact-user pagination/revocation procedure separately.
- Rotate the application cookie password after suspected cookie or session-signing compromise,
  forward-deploy, and expect existing sealed application cookies to become unreadable. This does not
  revoke WorkOS sessions or instantly expire already issued access JWTs.
- Do not rotate `CRON_SECRET`, `ENCRYPTION_KEY`, or Bitaroo credentials as a routine part of auth
  recovery. Those values protect the real-money execution path and require a separately approved,
  safety-reviewed procedure.

## Official WorkOS references

- [Dashboard team authentication](https://workos.com/docs/dashboard/authentication)
- [Dashboard members and roles](https://workos.com/docs/dashboard/members-and-roles)
- [AuthKit MFA](https://workos.com/docs/reference/authkit/mfa)
- [Delete an MFA factor](https://workos.com/docs/reference/mfa/factor)
- [AuthKit sessions](https://workos.com/docs/authkit/sessions)
- [AuthKit session API](https://workos.com/docs/reference/authkit/session)
- [AuthKit user API](https://workos.com/docs/reference/authkit/user)
- [Password reset API](https://workos.com/docs/reference/authkit/password-reset)
- [WorkOS API-key management](https://workos.com/changelog/api-key-management)
- [AuthKit reauthentication](https://workos.com/docs/authkit/reauthentication)
