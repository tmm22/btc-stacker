# Bitaroo access and terms review

**Reviewed:** 2026-08-09

This is a technical evidence record, not legal advice and not Bitaroo's approval of BTC Stacker.
It keeps the second-user gates explicit instead of treating missing public documentation as consent.

## What the current official material establishes

- Bitaroo's API documentation says API keys are created under **Account > API Keys**, consist of a
  `KeyID.secret`, and show the secret only once.
- The API uses that full value as a bearer credential.
- The same public API documents balances, trades, orders, and an activated BTC/AUD withdrawal
  endpoint. The order endpoint accepts both `buy` and `sell`; BTC Stacker independently rejects
  sells in its own client.
- Bitaroo's Terms of Service apply to its APIs, place responsibility for credential confidentiality
  and account monitoring on the user, instruct the user to notify Bitaroo immediately of
  unauthorized use or a security breach, and reserve broad account/transaction controls.
- The Terms do not expressly grant or prohibit custody of a user's API key by a third-party DCA
  application. They also prohibit business use or republication of Bitaroo-provided information
  without appropriate consent. Whether BTC Stacker's intended operation falls within those terms
  requires written Bitaroo confirmation and legal review.

## What is not established publicly

The public API documentation does not publish:

- per-key permissions or a scope-introspection endpoint;
- proof that withdrawal can be disabled for an order-capable key;
- a key-revocation API or a documented key-status endpoint;
- a rate-limit contract, including whether limits are per account, per key, or per IP;
- affirmative permission for a third party to store and use customer API credentials; or
- an idempotency key/client order ID for `POST /v1/orders`.

These absences are unknowns, not assurances. Until the first four are resolved in the signed-in UI
and in writing, do not invite a second person or accept their key.

## Signed-in verification checklist

Inspect key metadata only. Never capture the one-time secret, page storage, session cookies, or a
screenshot containing credential material.

- [ ] Identify the currently stored key by key ID alone.
- [ ] Confirm the reported replacement exists and record only its key ID suffix, creation time,
      status, and displayed permissions.
- [ ] Confirm whether the UI can issue an order-capable key with both BTC and AUD withdrawals
      disabled. If not, keep the second-user gate closed.
- [ ] Persist and read-only validate the replacement using the reviewed installer. A balance
      request is sufficient for the exchange check; never test with an order. The current legacy
      installer does not read the persisted row back, so it is not sufficient evidence for
      revocation on its own.
- [ ] Implement and independently review a value-free post-write verification path. Revoke the old
      key only after it proves the stored replacement key ID and ciphertext decryption, and the
      read-only validation succeeds.
- [ ] Confirm the old key is disabled and the persisted replacement still passes a read-only
      balance request. Do not expose either secret.

The user's statement that the key was rotated is useful incident context, but it does not prove
which key is stored, that the replacement works from production, or that the superseded key was
revoked. Those remain separate checks.

## Questions requiring Bitaroo's written answer

Send these through Bitaroo's official support channel and retain the case/reference number:

1. May an invite-only application store each user's API key encrypted at rest and submit buy-only
   BTC/AUD orders on that user's schedule?
2. Can a key capable of creating orders be configured so all BTC and AUD withdrawals are disabled?
   If yes, what exact UI state proves that configuration, and can it be verified through an API?
3. What rate limits apply to balance, market, order, order-history, and trade-history requests? Are
   limits enforced per key, account, or source IP, and what are the `429`/`Retry-After` semantics?
4. Does Bitaroo provide any idempotency mechanism for order creation that is absent from the public
   OpenAPI document? If not, please confirm that a client must not resubmit an order after a timeout,
   connection loss, or 5xx response.
5. What is the supported incident channel for suspected API-key compromise or an ambiguous order,
   and what identifiers should be supplied without disclosing the secret?
6. Does the Terms clause restricting business use or republication require Bitaroo's consent for
   this application's use of account/market information?

Do not infer an answer from silence. Record the exact date, responder, case ID, and a short
paraphrase; retain the original response in the owner's secure records.

## Product disclosure gate

Before any second-person invitation, a lawyer-approved disclosure must explain at minimum:

- BTC Stacker can submit real, irreversible Bitcoin buys using the user's Bitaroo account;
- Bitcoin prices, exchange availability, rate limits, and fills are outside BTC Stacker's control;
- a network or exchange error may leave an order outcome unknown, and the app will not retry it;
- scheduled buys may be missed during outages, safety containment, insufficient balance, or
  credential problems and will not be automatically caught up;
- users must supply a withdrawal-disabled key, keep account/MFA access secure, monitor account
  activity, and revoke/report suspected compromise promptly;
- the service is buy-only and does not provide investment, financial, tax, or legal advice; and
- applicable privacy, record-retention, support, incident-notification, termination, and consent
  terms have been reviewed for Australian law and Bitaroo's written response.

This checklist is not publishable terms. The roadmap checkbox remains open until counsel approves
the actual user-facing documents and the Bitaroo permission/scope gates are resolved.

## Official sources

- [Bitaroo API documentation](https://api-docs.bitaroo.com.au/)
- [Bitaroo Terms of Service](https://www.bitaroo.com.au/terms-of-service/)
- [Bitaroo Privacy Policy](https://www.bitaroo.com.au/privacy-policy/)
- [Bitaroo fees](https://www.bitaroo.com.au/fees/)
