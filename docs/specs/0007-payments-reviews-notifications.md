# SPEC 0007: Payments, Two Way Ratings, and Notifications

## Current Phase 2A assignment (2027-01-01)

The developer separately authorized Phase 2A after accepting Phase 1, including simulated provider integration, authoritative verification and safe deposit reconciliation. This supersedes the earlier Phase 1 only restrictions within that assigned scope. The developer also approved immutable nullable `payments.depositSnapshot.selection`, required for new online intents with `REQUIRED` or `INCLUDE_OPTIONAL`. No index, migration or backfill is needed. See the [Phase 2A report](../verification/spec-0007-phase-2-implementation.md) and [Phase 2B checklist](../verification/spec-0007-phase-2b-checklist.md). External provider requests remain prohibited in Phase 2A. Later phases require separate assignment.

## Stage A acceptance and Phase 1 authorization (2026-12-31)

The developer explicitly accepted Stage A, policies D1 through D11 and the nineteen-index additive plan. The consolidated decision report in the conversation is the approval record. Phase 1 alone is authorized: payment/event/refund persistence, financial invariants, internal atomic counter foundations, deposit expiry persistence and migration 0007 (12 indexes, total 69; seven ledger records). Online collection, provider calls, actual payments/refunds, operational expiry, review implementation, notification workers and checkout UI remain deferred. Reviews add four indexes only in Phase 4; notifications add three only in Phase 5.

Acceptance clarifications: providerPaidAt is verified provider occurrence time, receipt receivedAt is arrival time and verifiedAt/history at is local verification/processing time. Late verification never resurrects cancelled/expired appointments. Historical deposit satisfaction is separate from gross collected, successful refunded, reserved refunds and net retained amounts. Uncertainty is not definitive failure. Refund initiation and replay require current OWNER authority and backend verified password/TOTP reauthentication within ten minutes.

Review-only proof never grants appointment management or payment access. Missing email leaves required deposit and confirmation obligations intact; it does not auto-confirm a booking. Online BALANCE/FULL enum values authorize no collection route. Timestamped webhook mode is explicitly approved without automatic legacy downgrade. Notification cleanup must not reopen historical delivery: originating operation replays return existing outcomes without re-enqueue, and automated recreation of purged historical intents is prohibited. Any future archive replay requires a separately approved deduplication strategy before use. This is the replay boundary accompanying the 30/90 day terminal-state retention policy.

All four SPEC 0004 production gates remain open. Dedicated retaining database authorization is limited to salon_test_002, using existing dedicated credentials and fixture-only cleanup. No production/development database access, new dependency, commit or push is authorized.

**Date:** 2026-12-31
**Status:** Stage A and Phase 1 accepted. Phase 2A development complete and verified with simulated provider responses; external Phase 2B verification and later implementation phases remain deferred.
**Architecture decision:** D1 through D11 and all nineteen additive index definitions explicitly approved; see acceptance record below.
**Depends on:** SPEC 0002, SPEC 0003, SPEC 0004, SPEC 0005 and accepted SPEC 0006 backend scope.

## Summary

Provide optional hosted online deposits, offline payment records, authorized refunds, verified ratings in both directions, and durable appointment email notifications. The balance remains payable at the salon. Preserve financial evidence and completed appointment relationships independently of provider availability.

The [Stage A readiness report](../verification/spec-0007-readiness.md) is the accepted architecture contract for schemas, ordered index definitions, API DTOs, state machines, authorization, worker processing, implementation phases and verification. It replaces this specification's earlier undeployed one direction review tables and gateway placeholders. The [original architecture handoff](0007-payments-ratings-notifications-architecture.md) is retained as proposal history with a reconciliation notice.

## Objective and approved scope

1. Paystack hosted deposits paid directly to the salon merchant account, no platform custody or split settlement.
2. Existing fixed/percentage deposit policy and immutable line snapshots, NGN integer kobo, remaining balance at salon.
3. Manual CASH/BANK_TRANSFER/POS/OTHER records only when business allowed and currently authorized.
4. Server generated references, signature admission, server payment verification, durable event deduplication and reconciliation.
5. Safe prospective pending deposit expiry, atomic payment/appointment effects, late and duplicate money handling.
6. Authorized full and partial refunds, durable reservation of refundable money, safe ambiguous outcome recovery.
7. Customer to staff public stars with optional comment, staff to customer private stars with structured feedback.
8. Verified completed appointments, actual serving participant evidence, one review per appointment per direction, fourteen day submission window.
9. Secure guest submission and review invitations without introducing customer authentication.
10. Audited moderation, public rating count/average and private operational feedback access.
11. MongoDB durable email intent, existing Resend adapter extension, leased workers, bounded retries and reminders at 24 and 2 hours.

## Stage A boundary and unresolved policy

Stage A is documentation and read only inspection. It allows no application changes, dependencies, database operations, Atlas connections, external payment/email operations, production credentials, frontend redesign, automatic commit or push. Stop for explicit acceptance after delivering readiness. Later implementation phases are proposals, not authorized work.

Readiness D1..D11 recommend deadline, provider outage behavior, refund authority/eligibility, late or duplicate fund handling, publication, corrections, retries/retention, merchant secret deployment, worker ownership, guest invitation proof and optional deposit/email selection. These were explicitly approved in the Stage A acceptance record above.

The existing appointment validator must be deliberately reconciled before refunds that take net payment below a required deposit on a completed visit. Historical deposit satisfaction evidence is an accepted architectural change. Original guest grant expiry never silently extends after a move. Missing legacy completion evidence cannot establish review eligibility and is not backfilled.

## Non goals

No card or bank credential storage, online balance/POS system, accounting, wallet, commission/payroll, split settlement, customer login expansion, public review replies, automatic blacklisting or price changes based on feedback, multi tenant SaaS billing, SMS or automated WhatsApp, Redis/BullMQ, frontend redesign or later specification implementation. No real collection/refund/email without separate explicit authorization. No claimed production readiness from local tests.

## Decision

| Area | Proposed contract |
| --- | --- |
| Payments | One `payments` collection for immutable charge/refund intent; original financial status PENDING/SUCCEEDED/FAILED/CANCELLED, separate operation state for uncertain provider work. Integer counters preserve gross charges and separate refunds. |
| Provider admission | Additional `paymentProviderEvents` receipt collection for durable acknowledgement before asynchronous verification; no unbounded event id array or raw payload. |
| Merchant | Exact server configured business/merchant/mode binding; deployment secrets, no client merchant selection or fallback tenant key. |
| Provider | Current official signature contract checked in readiness; raw bytes and configured signature mode, then authoritative exact reference/amount/currency/mode verification. No redirect success. |
| Atomicity | Financial evidence, conditional payment/refund counters, resulting appointment state, stable event ids and enabled notification intent use one ClientSession. Provider I/O stays outside retryable transactions. |
| Late money | Record every verified success, including distinct duplicate attempts; cap deposit satisfaction rather than discard money. No resurrection or automatic refund. |
| Reviews | `reviews` direction CUSTOMER_TO_STAFF/STAFF_TO_CUSTOMER; completion event and immutable serving profile/user/membership binding; current authority independently required. |
| Guest | Existing valid appointment proof or proposed review only completion grant; no reference alone, guessed contact recovery, phone identity merging or implicit extension. |
| Visibility | Public reads require CUSTOMER_TO_STAFF and PUBLISHED. Staff to customer always PRIVATE. Moderation never edits stars. Publication/correction policy follows accepted D5/D6. |
| Notifications | `notifications` is the transactional outbox, stable source event id, schedule binding for reminders, atomically claimed lease/token, bounded retry and Resend idempotency window. SENT means provider acceptance. |
| Routes | Preserve `/api/v1/admin/*`, generic provider initialize/webhook paths and `/public/reviews`; no duplicate `/business/*` routes. Exact additions and DTOs are in readiness. |
| Migrations | Proposed 0007 financial/event/deadline manifest (12 indexes), 0008 reviews (4), 0009 notifications (3). Total would be 76 indexes/nine records. Existing 57/six and all six digests unchanged. No Stage A deployment. |

## Requirements

Acceptance criteria retain the canonical ids. The proposed extensions are reviewed with Stage A.

1. **AC-1:** Payment amounts and aggregates use integer kobo only.
2. **AC-2:** Deposits, balances, full payments, failures, cancellations, and refunds preserve financial history.
3. **AC-3:** Client redirects and client supplied status cannot mark a gateway payment successful.
4. **AC-4:** Provider references, events, and request keys are idempotent.
5. **AC-5:** Refunds cannot exceed the remaining refundable successful amount.
6. **AC-6:** A completed appointment can produce at most one verified 1 through 5 rating in each direction, including verified guest customer submission without customer authentication.
7. **AC-7:** Public review reads expose only published safe fields.
8. **AC-8:** Notification intent is durable and provider delivery occurs outside the originating transaction.
9. **AC-9:** Transient notification failure can retry without sending duplicate event intent.
10. **AC-10:** Notification failure does not roll back an appointment or payment.
11. **AC-11:** Cross business payment, review, and notification access is rejected.
12. **AC-12:** No response or log exposes payment secrets, token material, or private notification payloads.
13. **AC-13:** Concurrent charges cannot both spend the same outstanding appointment balance.
14. **AC-14:** Concurrent refunds cannot exceed the original successful charge.
15. **AC-15:** Payment evidence, materialized counters, resulting appointment confirmation, and lifecycle event ids commit or abort together.
16. **AC-16:** Full refunds do not subtract the original successful charge twice.
17. **AC-17:** Every notification intent derives from one stable source event id and can be claimed by only one live lease owner at a time.
18. **AC-18:** Online deposits use immutable per line NGN snapshots, trusted merchant and mode binding, server references and lossless provider identifiers. Optional deposits never block confirmation.
19. **AC-19:** Approved pending deposit expiry reconciles known attempts and releases only owned reservations atomically; unknown, duplicate and late success preserve money evidence without appointment resurrection.
20. **AC-20:** Refund intent reserves cumulative refundable money before provider I/O; ambiguous outcomes recover the same provider refund reference without releasing the reservation or duplicating disbursement.
21. **AC-21:** Both review directions use the committed completion event and an end exclusive fourteen day window; guest review proof is purpose scoped, revocable and supports the accepted invitation policy without customer authentication.
22. **AC-22:** Moderation requires current authority, a version check and append only reasoned history; it cannot edit reviewer stars or publish private feedback.
23. **AC-23:** Public aggregates include only published eligible customer to staff ratings, with exact count and null average when empty; private customer feedback never influences automatic pricing or blacklisting.
24. **AC-24:** Confirmed appointment reminders run at 24 and 2 hours before start; stale schedules and cancelled or terminal appointments invalidate pending reminders and past offsets are skipped.
25. **AC-25:** Notification workers use atomic claims, bounded attempts, lease expiry and claim fencing so stale workers cannot finalize another claim.
26. **AC-26:** Email uses the approved Resend boundary, fixed idempotent template payloads and provider message ids; SENT means provider acceptance and unknown outcomes outside provider deduplication require review.
27. **AC-27:** Only additive reviewed migrations are introduced; the original 57 managed indexes and six migration checksums remain unchanged, with retaining concurrency, rollback, isolation and regression evidence before completion.

## Build plan

Readiness maps every AC to unit, HTTP, mock provider and retaining Atlas evidence and gives exact current and planned commands. Preserve canonical AC-1..17 ids and meaning; AC-18..27 extend the approved direction. No criterion is implemented by Stage A.

Proposed order after acceptance is financial foundation, hosted checkout and expiry, refunds/reconciliation, two way reviews, outbox/mail/reminders, integrated verification. Enable no production financial writer until transactional outbox integration is verified. Each phase requires its relevant accepted policies, approved database target and narrow tests, typecheck, lint and builds. Providers are fake by default; Paystack test mode and controlled inbox delivery each need separate explicit authorization.

Retaining harnesses preserve booking/auth/catalogue race evidence and verify original checksums plus approved additive totals. No destructive legacy database suite runs on retained targets. No migration checksum is invented before implementation.

## Consequences

Durable receipts and leases add operational state and require an owned worker and reconciliation process. Retaining capacity during provider uncertainty can block slots until management resolves it. Separate review grants add a narrowly scoped credential lifecycle. These costs preserve evidence and guest access without a new broker or customer authentication release. Publication, refunds and retention remain explicit pending business decisions.

## Dependencies and release handoff

The [SPEC 0006 final acceptance](../verification/spec-0006-final-acceptance.md) supplies immutable financial snapshots, pending deposit state, completion participants and stable lifecycle events. Completion actor may differ from serving professional; historical identifiers confer no current privilege. Existing mail accepts authentication messages only and needs an approved appointment message extension.

All four [SPEC 0004 production gates](../verification/spec-0004-final-acceptance.md#production-release-gates) remain open: trusted HTTPS browser verification, live Resend delivery, production audit retention approval, coordinated deployment and rollback rehearsal. Paystack merchant/test evidence, worker scheduling/ownership and reconciliation procedures add release prerequisites.

Stage A and D1..D11 are accepted; only the assigned Phase 1 is being implemented. SPEC 0008 and later work are not started.

## Renumbering history

This specification was previously SPEC 0013. It supersedes the former SPEC 0008 payment and notification placeholder. The 2026-12-31 Stage A request approves provider direction while retaining explicit implementation, policy and external operation gates.

## Phase 1 implementation evidence

Payment/event schemas, financial invariants, internal transactional counter foundations, deadline persistence and migration 0007 are implemented. The [Phase 1 report](../verification/spec-0007-phase-1-implementation.md) records actual tests and the 69-index/seven-record baseline. This is not acceptance of payment execution or the entire specification. No later phase is authorized.
