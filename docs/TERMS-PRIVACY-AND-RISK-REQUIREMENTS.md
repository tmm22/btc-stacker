# Terms, privacy and risk requirements for counsel

**Prepared:** 2026-08-09

This document is a requirements register for qualified Australian counsel. It is not a privacy
policy, terms of service, financial-services opinion, AML/CTF opinion, or publishable user consent.
No second person may be invited until the external gates in `MULTI-TENANT-PLAN.md` are resolved and
counsel approves the resulting user-facing documents and consent flow.

## Facts counsel must assess

- BTC Stacker is an invite-only application that can submit real, buy-only BTC/AUD orders to a
  user's existing Bitaroo account on a schedule.
- The application plans to hold each user's Bitaroo bearer credential encrypted server-side. The
  public Bitaroo API does not expose key scopes or prove that withdrawals can be disabled.
- Bitaroo's published Terms apply to its APIs but do not expressly authorize third-party API-key
  custody. The Terms also restrict business use/republication of Bitaroo-provided information
  without appropriate consent.
- The app never retries an ambiguously completed order. It may miss a scheduled buy, and exchange
  history can remain temporarily unresolved.
- WorkOS provides authentication; Convex stores tenant configuration/history/encrypted credential
  records; Vercel hosts the Next application; Bitaroo executes trades. The data map and overseas
  processing/disclosure analysis must cover each provider and subprocessor actually in use.
- The service is currently owner-operated and may be free, but AUSTRAC's current guidance says
  item 50A includes making arrangements for exchanging money and virtual assets, and a service may
  still be provided in the course of business when free if it furthers that business.

## Required legal decisions

Counsel must give a written conclusion, assumptions and implementation requirements for:

1. **AUSTRAC / AML-CTF:** whether scheduled submission of the user's orders is “making
   arrangements” under item 50A, whether BTC Stacker is carrying on business as a virtual asset
   service provider, and any enrollment, registration, customer due-diligence, reporting, program,
   recordkeeping or commencement-date obligations. This gate remains open.
2. **Bitaroo authorization:** whether the intended key custody, automated orders, account-data use,
   display/caching and invite-only operation comply with Bitaroo's Terms and require written
   consent. Bitaroo must separately confirm withdrawal-disabled key capability and rate limits.
3. **Privacy Act / APPs / NDB:** applicability; collection notices; lawful handling of identity,
   account, trading, device/security and support data; overseas disclosures; retention/deletion;
   access/correction; security; complaint handling; eligible-breach assessment and notification.
4. **Australian Consumer Law:** consumer guarantees, misleading representations, standard-form
   unfair terms, remedies, termination and refunds if a paid offering is introduced. Contract terms
   cannot remove statutory consumer rights, and broad unilateral liability or change clauses need
   specific review.
5. **Financial-services perimeter:** whether product wording, strategy descriptions, defaults,
   analytics, invitations, fees or operator assistance could be financial product advice or another
   regulated service. “Not financial advice” text is not a substitute for the underlying analysis.
6. **Security and credential consent:** explicit informed consent for server-side key custody,
   real-order authority, withdrawal-disabled keys, MFA, monitoring duties, revocation, incident
   handling, missed buys, ambiguous outcomes, and the no-automatic-catch-up rule.
7. **Records and deletion:** reconcile legal/operational retention with the planned 90-day
   credential-use audit retention; define account closure, legal hold, backups, derived records and
   deletion evidence without deleting financial records that must be retained.
8. **Liability and support:** fair allocation for user misconfiguration, insufficient balance,
   exchange/vendor outages, price movement, delayed/partial fills, security incidents and service
   suspension; escalation and complaint channels; and language that does not overpromise safety.

## Mandatory user-facing disclosures

The approved interface must present, before credential acceptance and again before trading is
enabled:

- real-money buy authority and the maximum amount/frequency controls;
- that Bitcoin is volatile and losses are possible;
- that BTC Stacker cannot sell or withdraw, but a stolen exchange key might be usable outside the
  app unless Bitaroo actually disables withdrawals;
- third-party providers and the categories of data each receives;
- order placement is not idempotent, so ambiguous outcomes are reconciled and never retried;
- scheduled buys can be skipped for insufficient balance, outages, containment or credential
  failures and are not automatically caught up;
- security duties: unique Bitaroo key, withdrawals disabled, WorkOS MFA, account monitoring and
  prompt compromise reporting/revocation;
- retention/deletion, support, complaint and incident-notification practices; and
- no investment, financial, tax or legal advice, subject to counsel's financial-services analysis.

Consent must be versioned and timestamped, tied to the exact authenticated WorkOS subject, and
record the document versions—not tokens, secrets, IP addresses by default, or credential material.
Material changes require renewed consent where counsel says it is necessary. Refusal or withdrawal
of consent must keep `tradingEnabled: false` and must not silently delete records subject to a
retention duty.

## Data-breach and notification requirements

The operational response follows the OAIC's current contain, assess, notify and review model. Counsel
must identify whether BTC Stacker is covered by the Privacy Act/NDB scheme, who conducts the
eligible-data-breach assessment, the evidence and decision record, the statutory timing, who
notifies affected people/OAIC/other authorities, and how Bitaroo/vendor contractual notices fit.

The incident runbook must remain operationally usable even if the NDB scheme does not apply. A
Bitaroo credential can expose real funds without necessarily being personal information, and fund
containment cannot wait for a legal-notification conclusion.

## Required artifacts before invitation

- [ ] Written Bitaroo permission and key-scope/rate-limit answers linked to the support case.
- [ ] Written AUSTRAC/financial-services opinion with assumptions and an implementation checklist.
- [ ] Counsel-approved Terms of Service and Privacy Policy.
- [ ] Counsel-approved risk/credential consent copy and versioning/withdrawal rules.
- [ ] Data map, retention schedule, subprocessors/overseas disclosure register and deletion process.
- [ ] Complaint/support and incident-notification contacts.
- [ ] Review of the real UI and onboarding flow, not only the Markdown drafts.
- [ ] A no-production tabletop of the incident and key-revocation runbook.

Until every item is complete, keep public signup disabled, invitations owner-only and
`tradingEnabled: false` for any newly provisioned tenant.

## Current official references

- [AUSTRAC virtual asset designated services](https://www.austrac.gov.au/new-austrac/designated-services-newly-regulated-entities/virtual-asset-designated-services)
- [OAIC data-breach response steps](https://www.oaic.gov.au/privacy/notifiable-data-breaches/preventing-preparing-for-and-responding-to-data-breaches/data-breach-preparation-and-response/part-3-responding-to-data-breaches-four-key-steps)
- [ACCC contracts and unfair terms](https://www.accc.gov.au/business/selling-products-and-services/contracts)
- [Bitaroo Terms of Service](https://www.bitaroo.com.au/terms-of-service/)
- [Bitaroo Privacy Policy](https://www.bitaroo.com.au/privacy-policy/)

