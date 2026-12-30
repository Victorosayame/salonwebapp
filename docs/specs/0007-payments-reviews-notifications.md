# SPEC 0007: Payments, Two Way Ratings, and Notifications

**Date:** 2026-11-30
**Status:** Payments and notifications are implementation ready after prerequisites. Two way ratings require SPEC 0007 architecture finalisation.
**Architecture decision:** Payments and notifications accepted. Two way rating architecture pending.
**Depends on:** SPEC 0002, SPEC 0003, and SPEC 0006

## Summary

Record payment evidence without trusting the browser, allow verified appointment reviews, and track notification delivery. Financial records preserve history. Reviews require completed appointment proof, and email delivery occurs outside database transactions.

## Objective

Provide the supporting records needed for deposits, balances, refunds, trustworthy reviews, and observable appointment notifications.

## Scope

1. `payments`, `reviews`, and `notifications` schemas.
2. Manual cash, bank transfer, POS, and other approved payment records.
3. Future gateway fields, verification, webhook idempotency, and refunds.
4. Deposit, balance, full payment, failure, cancellation, and refund history.
5. Verified customer to staff and staff to customer ratings linked to completed appointments.
6. Rating moderation and direction specific visibility.
7. Email notification intent, delivery result, retry metadata, and idempotency.

## Non goals

1. No live gateway collection until a provider is approved and webhook tests pass.
2. No card data storage.
3. No accounting ledger, invoice tax engine, or reconciliation with bank statements.
4. No loyalty, tips, commissions, or payroll.
5. No automated WhatsApp Business API or SMS delivery.
6. No public review reply feature.
7. No Redis or message broker requirement.

## Future two way ratings requirement

This roadmap requirement supersedes the one direction review assumption elsewhere in this draft. Before rating implementation begins, SPEC 0007 must reconcile its review data model, indexes, routes, acceptance criteria, and architecture documents around these fixed requirements:

1. A customer can rate the staff member assigned to a verified completed appointment using an integer from 1 through 5.
2. An assigned staff member can rate the customer from the same verified completed appointment using an integer from 1 through 5.
3. Every rating is tenant scoped and linked to one completed appointment. A public appointment reference alone is not verification.
4. Customer to staff ratings may become visible on public staff profiles under the final visibility and moderation policy.
5. Staff to customer ratings remain private and tenant scoped. They never appear through public routes.
6. Duplicate ratings are prevented for each appointment and direction.
7. A verified guest customer can submit a customer to staff rating through the signed appointment access proof without creating or authenticating a customer account.
8. Moderation, visibility, submission periods, comment support, and rating aggregation rules remain open and must be finalized in SPEC 0007 before implementation.

SPEC 0005 preserves stable `staffProfileId` and `membershipId` values for these future relationships. SPEC 0006 preserves the completed appointment, actual assigned profile, customer snapshot, optional customer user id, and guest access proof. SPEC 0005 must not implement rating persistence, indexes, endpoints, aggregation, or UI.

## Data models

### Payment

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Appointment business |
| `appointmentId` | ObjectId | yes | Same business appointment |
| `kind` | enum | yes | `DEPOSIT`, `BALANCE`, `FULL`, or `REFUND` |
| `originalPaymentId` | ObjectId or null | conditional | Required for refund, same business successful payment |
| `amountKobo` | integer | yes | Positive |
| `currency` | string | yes | `NGN` |
| `method` | enum | yes | `CASH`, `BANK_TRANSFER`, `POS`, `PAYSTACK`, or `OTHER` |
| `status` | enum | yes | `PENDING`, `SUCCEEDED`, `FAILED`, or `CANCELLED` |
| `provider` | string or null | no | Approved gateway key |
| `providerReference` | string or null | no | Server verified reference |
| `providerEventIds` | string array | yes | Unique processed event identifiers for this payment |
| `idempotencyKey` | string | yes | Stable request key |
| `idempotencyFingerprint` | string | yes | SHA 256 of normalized payment input |
| `recordedByUserId` | ObjectId or null | conditional | Required for manual records |
| `verifiedAt` | Date or null | conditional | Required for verified gateway success |
| `failureCode` | string or null | no | Controlled safe code |
| `refundedKobo` | integer | yes | Successful linked refund total for a charge, starts at zero |
| `refundVersion` | integer | yes | Starts at zero and increases with linked refunds |
| `eventVersion` | integer | yes | Monotonic payment lifecycle event version |
| `statusHistory` | array | yes | Append only event id, version, status, time, actor, and reason |
| `note` | string or null | no | Short operational note, no card or secret data |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

Refund amounts are positive. The link to the original payment gives them negative effect during aggregation.

### Review

The table below is the earlier customer to staff draft. It is not implementation ready and must be replaced by the two way rating contract before rating work begins.

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Appointment business |
| `appointmentId` | ObjectId | yes | Same business completed appointment |
| `customerUserId` | ObjectId or null | no | Registered owner when present |
| `staffProfileId` | ObjectId | yes | Copied appointment staff reference |
| `reviewerNameSnapshot` | string | yes | Safe display name snapshot |
| `rating` | integer | yes | 1 through 5 |
| `comment` | string | yes | 1 through 2000 characters |
| `status` | enum | yes | `PENDING`, `PUBLISHED`, `HIDDEN`, or `REJECTED` |
| `publishedAt` | Date or null | conditional | Required for published state |
| `moderatedByUserId` | ObjectId or null | no | Authorized actor |
| `moderationReasonCode` | string or null | no | Controlled reason |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

### Notification

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Tenant owner |
| `appointmentId` | ObjectId or null | no | Same business appointment |
| `userId` | ObjectId or null | no | Related global user |
| `channel` | enum | yes | `EMAIL` initially |
| `templateKey` | string | yes | Approved template key |
| `recipient` | string | yes | Normalized email for initial channel |
| `recipientHash` | string | yes | SHA 256 of the normalized recipient |
| `payload` | object | yes | Bounded template values with no secret |
| `status` | enum | yes | `PENDING`, `SENT`, `FAILED`, or `CANCELLED` |
| `attemptCount` | integer | yes | Zero or greater |
| `nextAttemptAt` | Date or null | no | UTC retry time |
| `leaseOwner` | string or null | no | Worker identity during an active claim |
| `leaseExpiresAt` | Date or null | no | UTC reclaim time for an abandoned claim |
| `leaseClaimId` | string or null | no | Random identifier for this specific claim |
| `providerReference` | string or null | no | Provider message reference |
| `sourceEventId` | string | yes | Stable appointment or payment lifecycle event id |
| `idempotencyKey` | string | yes | Stable business event, channel, and recipient key |
| `lastErrorCode` | string or null | no | Controlled safe code |
| `sentAt` | Date or null | no | UTC instant |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

## Relationships

1. One appointment has many payment records.
2. One refund links to one original successful payment.
3. One completed appointment has at most one rating in each direction. The exact uniqueness index is deferred to the rating architecture reconciliation.
4. One appointment may produce many notification records for different events and recipients.
5. Every business owned reference must point to a record in the same business.

## Indexes

### Payments

1. Unique `{ businessId: 1, idempotencyKey: 1 }`.
2. Partial unique `{ businessId: 1, provider: 1, providerReference: 1 }` where both values are strings.
3. Partial unique `{ businessId: 1, provider: 1, providerEventIds: 1 }` where an event id exists.
4. `{ businessId: 1, appointmentId: 1, createdAt: 1 }`.
5. `{ businessId: 1, status: 1, createdAt: -1 }`.
6. `{ businessId: 1, originalPaymentId: 1 }`.

### Reviews

These indexes describe the earlier one direction draft. They are not approved for deployment and must be replaced during SPEC 0007 rating architecture finalisation.

1. Unique `{ businessId: 1, appointmentId: 1 }`.
2. `{ businessId: 1, status: 1, publishedAt: -1 }`.
3. `{ businessId: 1, staffProfileId: 1, status: 1, publishedAt: -1 }`.

### Notifications

1. Unique `{ businessId: 1, idempotencyKey: 1 }`.
2. `{ businessId: 1, status: 1, nextAttemptAt: 1, leaseExpiresAt: 1 }`.
3. `{ businessId: 1, appointmentId: 1, createdAt: 1 }`.
4. Partial `{ businessId: 1, providerReference: 1 }` where the reference is a string.

## Validation rules

1. Every appointment, original payment, user, and staff reference belongs to the same business as the record.
2. Money values are positive integers in kobo and use currency `NGN`.
3. Manual successful payments require an authorized actor and an approved offline method.
4. Gateway fields are accepted only from server verification or a verified webhook handler.
5. Refunds reference a successful payment and cannot exceed its remaining refundable amount.
6. Reviews require a completed appointment, valid ownership proof, an integer rating from 1 through 5, and a length limited plain text comment.
7. Published reviews require `publishedAt`. Hidden or rejected reviews require a moderation actor and reason.
8. Notifications use an approved template key, channel, recipient format, and bounded payload.
9. A sent notification requires `sentAt`. A leased notification requires both lease owner and lease expiry.
10. Idempotency values are stable, bounded, and unique within the business.
11. Payment idempotency keys contain at least 128 bits of randomness. The fingerprint covers normalized appointment, kind, amount, method, original payment, and provider input.
12. Notification idempotency is derived from business id, source event id, template key, channel, and recipient hash.

## Payment rules

1. Amounts are positive integer kobo.
2. Appointment `paidKobo` equals committed successful charge amounts. Appointment `refundedKobo` equals committed successful refund amounts.
3. Appointment balance equals subtotal minus `paidKobo` plus `refundedKobo`, with a minimum of zero for display.
4. A refund total cannot exceed the refundable successful amount of the original payment.
5. Manual successful payments require an authorized actor, method, time, and idempotency key.
6. Gateway success requires server verification or a verified webhook signature.
7. Browser redirect state never changes payment status to successful.
8. Provider event processing is idempotent.
9. Successful payment evidence is never hard deleted or rewritten into a different amount.
10. Corrections use a refund or a new controlled record.
11. A payment transaction conditionally updates the appointment by expected `paymentVersion` so simultaneous charges cannot both use a stale balance.
12. A refund transaction conditionally updates both the original payment by expected `refundVersion` and the appointment by expected `paymentVersion`.
13. Manual payment, verified gateway evidence, counter changes, any resulting appointment confirmation transition, and their event ids commit in one MongoDB transaction.
14. The initial manual payment flow rejects an amount greater than the current appointment balance. Live gateway overpayment reconciliation requires the later provider specification.

## Payment lifecycle

| Current state | Allowed next state | Rule |
|---|---|---|
| New gateway attempt | `PENDING` | Server created attempt |
| `PENDING` | `SUCCEEDED` | Server verification or verified webhook |
| `PENDING` | `FAILED` | Provider failure evidence |
| `PENDING` | `CANCELLED` | Approved local cancellation before success |

Original successful charges remain `SUCCEEDED`. Refund rows use their own `PENDING`, `SUCCEEDED`, `FAILED`, or `CANCELLED` lifecycle. Aggregation derives partial or full refund state from successful linked refund totals and never subtracts the original charge twice.

## Review rules

1. The appointment must be `COMPLETED`.
2. The reviewer must prove authenticated ownership or present the valid signed guest access token issued for the appointment.
3. Public reference alone is insufficient.
4. One appointment creates at most one rating in each direction.
5. Rating is an integer from 1 through 5.
6. Comment is plain text, length limited, and safely rendered.
7. Public reads return only `PUBLISHED` reviews.
8. Moderation actions record actor, time, and reason code.

Automatic publication or required moderation remains a business setting to confirm before implementation. Public visibility applies only to eligible customer to staff ratings. Staff to customer ratings are always private. No rating implementation begins until the remaining rating rules are finalized.

## Notification rules

1. Appointment events create idempotent notification intent records when the channel is enabled.
2. The appointment transaction may create the intent, but provider delivery starts only after commit.
3. The initial channel is email.
4. Each attempt increments `attemptCount` and records a safe result.
5. Retry only transient provider failures.
6. Permanent address or template failures move the record to `FAILED` without endless retry.
7. A successful provider response sets `SENT`, `providerReference`, and `sentAt`.
8. Notification failure never rolls back a committed appointment or payment.
9. Payloads contain the minimum values needed by an approved template.
10. A worker claims a due notification through one atomic update, sets a bounded lease, and may reclaim only after lease expiry.
11. The default lease is 60 seconds. The default maximum is four attempts, with retry waits of 1 minute, 5 minutes, and 30 minutes.
12. `leaseOwner` is a random runtime instance id created at process start.
13. Poll every five seconds for the configured business when delivery is enabled. The claim selects due `PENDING` records with no live lease and increments the attempt count atomically. Completion requires the current claim id and a live lease. An expired final claim becomes `FAILED` through the worker. The provider timeout must fit within the lease.
14. Use the notification idempotency key with providers that support it. If a process loses the delivery result before recording it, a provider without idempotency support may send the message again. The database guarantees one intent per event and recipient.
15. Use the persisted lifecycle event id and recipient from the appointment contact snapshot. Skip intent creation when email is unavailable or delivery is disabled. Set `nextAttemptAt` to the event time for a new intent. Include only the appointment reference, status, and display time required by the chosen template.

## API contracts

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/v1/admin/payments` | Paginated business payment list |
| `POST` | `/api/v1/admin/payments` | Record a manual payment using `Idempotency-Key` |
| `POST` | `/api/v1/admin/payments/:id/refunds` | Create a controlled refund using `Idempotency-Key` |
| `POST` | `/api/v1/payments/provider/initialize` | Future server controlled gateway attempt |
| `POST` | `/api/v1/payments/provider/webhook` | Future signed idempotent webhook |
| `POST` | `/api/v1/public/reviews` | Submit a completed appointment review using signed guest token or account ownership |
| `GET` | `/api/v1/public/reviews` | Paginated published reviews |
| `PATCH` | `/api/v1/admin/reviews/:id/status` | Moderate a review |
| `GET` | `/api/v1/admin/notifications` | Inspect delivery status |

Provider endpoints remain disabled until provider configuration, signature verification, and webhook tests are approved.

## Security requirements

1. Never store card numbers, CVV, online banking credentials, or provider secrets.
2. Never trust client supplied payment status or amount. Recalculate expected amounts from the appointment and verify provider evidence.
3. Verify webhook signatures against the raw request body according to the selected provider contract.
4. Apply replay protection and event idempotency.
5. Restrict manual payment and refund actions by role.
6. Scope every query by trusted `businessId`.
7. Rate limit public review submission and verification attempts.
8. Do not expose notification recipients or payloads through public routes.
9. Redact recipient addresses, provider payloads, and operational notes from logs.
10. Apply CSRF protection to cookie authenticated writes.

## Acceptance criteria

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

## Testing requirements

1. Unit test payment aggregation, balance, deposit satisfaction, and refund limits.
2. Unit test every payment state transition.
3. Integration test payment idempotency and provider reference uniqueness.
4. Test duplicate and out of order webhook events when a provider is introduced.
5. Test invalid and valid webhook signatures when a provider is introduced.
6. Unit and HTTP test completed appointment rating eligibility, both directions, ownership or staff assignment proof, per direction uniqueness, guest proof, moderation, and public versus private projection.
7. Unit test notification idempotency keys, transient retry, permanent failure, and successful delivery state.
8. Integration test notification intent creation inside an appointment transaction and delivery only after commit.
9. Test cross business access for every repository and route.
10. Test log and response redaction with representative secret and contact values.
11. Integration test simultaneous successful charges against one remaining balance.
12. Integration test simultaneous refunds against one original payment.
13. Inject transaction failures between payment insert, counter update, appointment transition, and event append, then prove full rollback.
14. Test partial and full refund aggregation without changing the original successful status.
15. Test atomic notification lease claims, lease expiry recovery, maximum attempts, and default retry waits.

## Dependencies

The accepted SPEC 0006 backend and its [final development acceptance handoff](../verification/spec-0006-final-acceptance.md#spec-0007-implementation-handoff) provide immutable financial snapshots, explicit pending-deposit state, tenant-scoped historical participants and stable lifecycle event ids. The handoff identifies payment atomicity, guest-proof lifetime, notification consumption and unresolved rating policies. It adds no SPEC 0007 implementation and does not approve its earlier one-direction review schema.

SPEC 0006 Phase 4 supplies verified completion relationship evidence in `statusHistory[].completionParticipants`: the final serving `staffProfileId`, global `staffUserId` and same business `staffMembershipId`. The completion actor may be a manager and must never be substituted for the serving professional. Future customer to staff and staff to customer star ratings must bind the same tenant, completed appointment, recorded completion event and actual serving relationship, with current customer ownership or a valid appointment bound guest grant as appropriate. A historical identifier is not authentication and grants no current privilege. Resolve current authorization independently. Missing legacy completion evidence must fail verified relationship checks safely; do not invent or backfill participants from today's profiles. No rating functionality is implemented in Phase 4.

1. SPEC 0002 database, migration, and index foundation.
2. SPEC 0003 business roles and settings.
3. SPEC 0006 appointments, customer snapshots, deposit snapshots, and lifecycle events.
4. A later approved payment gateway decision before live gateway routes.
5. A later approved email provider decision before live delivery.

## Implementation sequence

1. Implement payment schema, aggregation rules, manual recording, and refund records.
2. Connect payment records, conditional counters, event ids, and appointment deposit state transitions through one transaction service.
3. Implement review schema, secure eligibility proof, moderation, and public projection.
4. Implement notification schema and idempotent event to intent mapping.
5. Implement email adapter only after a provider is configured.
6. Add atomic leases and bounded retry processing without introducing a broker.
7. Add role, tenant isolation, idempotency, privacy, and HTTP tests.
8. Add gateway adapter, raw webhook verification, and reconciliation only in a separately approved provider increment.

## Important tradeoffs

An append preserving payment model uses more records than editing one total, but retains evidence and makes refunds explainable. A notification collection adds operational state, but prevents provider calls from deciding whether the main transaction commits.

Keeping reviews tied to appointments reduces spam and fabrication. It excludes reviews from people without a completed appointment unless a later policy expands eligibility.

## Deferred decisions

1. Payment gateway, webhook event model, and reconciliation schedule.
2. Email provider, sender identity, retry intervals, and retention.
3. Rating moderation, customer to staff public visibility, submission periods, comment support, and aggregation rules.
4. Refund approval policy and whether gateway refunds require two person approval.
5. Financial and notification retention periods.

## Renumbering history

This specification was previously SPEC 0013. It supersedes the former SPEC 0008 payment and notification placeholder and preserves its requirement that live payment gateways and email providers need later provider decisions.
