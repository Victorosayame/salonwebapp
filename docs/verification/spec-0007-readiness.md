# SPEC 0007 Stage A readiness

## Stage A acceptance and Phase 1 authorization (2026-12-31)

The developer explicitly accepted Stage A, policies D1 through D11 and the nineteen-index additive plan. The consolidated decision report in the conversation is the approval record. Phase 1 alone is authorized: payment/event/refund persistence, financial invariants, internal atomic counter foundations, deposit expiry persistence and migration 0007 (12 indexes, total 69; seven ledger records). Online collection, provider calls, actual payments/refunds, operational expiry, review implementation, notification workers and checkout UI remain deferred. Reviews add four indexes only in Phase 4; notifications add three only in Phase 5.

Acceptance clarifications: providerPaidAt is verified provider occurrence time, receipt receivedAt is arrival time and verifiedAt/history at is local verification/processing time. Late verification never resurrects cancelled/expired appointments. Historical deposit satisfaction is separate from gross collected, successful refunded, reserved refunds and net retained amounts. Uncertainty is not definitive failure. Refund initiation and replay require current OWNER authority and backend verified password/TOTP reauthentication within ten minutes.

Review-only proof never grants appointment management or payment access. Missing email leaves required deposit and confirmation obligations intact; it does not auto-confirm a booking. Online BALANCE/FULL enum values authorize no collection route. Timestamped webhook mode is explicitly approved without automatic legacy downgrade. Notification cleanup must not reopen historical delivery: originating operation replays return existing outcomes without re-enqueue, and automated recreation of purged historical intents is prohibited. Any future archive replay requires a separately approved deduplication strategy before use. This is the replay boundary accompanying the 30/90 day terminal-state retention policy.

All four SPEC 0004 production gates remain open. Dedicated retaining database authorization is limited to salon_test_002, using existing dedicated credentials and fixture-only cleanup. No production/development database access, new dependency, commit or push is authorized.

**Date:** 2026-12-31
**Status:** Stage A explicitly accepted; historical proposal retained below. Phase 1 persistence is development complete; see the implementation report.

## Scope and authority

This report reconciles the [canonical specification](../specs/0007-payments-reviews-notifications.md), the [architecture handoff](../specs/0007-payments-ratings-notifications-architecture.md) and the accepted [SPEC 0006 handoff](spec-0006-final-acceptance.md). It proposes contracts, migrations and verification. It does not implement or certify them. The user expressly limited this stage to documentation and repository inspection. No database connection, database operation, provider transaction, refund, email, dependency change, frontend redesign, commit or push is authorized here.

Approved product direction: Paystack hosted online deposits, direct settlement to the salon merchant, balance payable at salon, fixed or percentage deposits under existing policy, safe automatic pending deposit expiry, authorized full and partial refunds, public customer to staff stars and optional comments, private staff to customer stars and structured feedback, completed appointments only, one rating per direction, fourteen days to submit, audited moderation, Resend email, and reminders at 24 and 2 hours. None of the recommendations in the policy register is silently accepted by this report.

## Repository assessment

Inspection started on `main`, Node `v24.21.0`. The only initial working tree item was the user's untracked `docs/specs/0007-payments-ratings-notifications-architecture.md`. Its proposal is preserved, with an explicit reconciliation notice. No runtime edits are needed for Stage A.

| Existing source | Reusable behavior and remaining work |
| --- | --- |
| `backend/src/appointments/appointment.schema.ts`, `appointment.domain.ts` | Ordered immutable service/deposit/contact snapshots, paid/refunded/paymentVersion counters, lifecycle event ids, completion participant evidence. No payment evidence exists yet. |
| `booking.service.ts`, `booking.crypto.ts` in the same directory | Trusted tenant, signed HOLD/APPOINTMENT purposes, header proof, revoked version checks, original expiry at original end plus 30 days. Rescheduling does not extend it. REVIEW is not currently a supported purpose. |
| `appointment-management.service.ts`, `core/transaction.ts` | Current authority before replay, version checks, transaction retry and reservation ownership. Integrate new financial and outbox effects through this boundary. |
| `backend/src/auth/onboarding-mail.ts`, `resend-auth-mail.ts` | Closed authentication message union, injected fetch, five second timeout, idempotency header and sanitized retry classification. `send` returns void and discards the body. Appointment templates and returned message ids need an explicit mail port extension. |
| `backend/src/database/core-indexes.ts`, `migrations.ts` | Six manifest checksum contracts, explicit create/verify, no automatic production index deployment. Existing appointment manifest enumerates its schema indexes dynamically. New indexes must use a separate extension manifest so the old checksum does not change. |
| Auth/session/CSRF/rate limit and business resolution modules | Reuse active membership, trusted server business, Origin checks, tenant filters, scoped 404, safe errors and request ids. Customer only sign in remains outside scope. |
| Frontend | Existing auth and staff surfaces only. This stage adds no screens. SPEC 0008/0009 consume approved contracts later. |

The [SPEC 0003 report](spec-0003.md) leaves general business administration and payment reference preservation open. [SPEC 0005 acceptance](spec-0005-final-acceptance.md) supplies stable catalogue, assignment, profile and membership references. SPEC 0006 closes appointment backend dependencies, not payments or a notification outbox. The [SPEC 0004 report](spec-0004-final-acceptance.md) remains the release authority.

### Conflicts and proposed reconciliation

| Conflict or missing prerequisite | Proposed resolution, requiring acceptance before implementation |
| --- | --- |
| Canonical 0007 treats gateways/email as future choices; new instruction approves Paystack/Resend | Update canonical direction; external operations still require separate authorization and verified release configuration. |
| Earlier one direction review schema, mandatory comment and appointment only unique key | Replace the undeployed draft with direction, optional comment, completion binding and per direction uniqueness. No deployed review index needs removal. |
| Draft `/business/*` routes versus existing `/admin/*`; draft `amountMinor` versus integer kobo contracts | Keep `/admin/*`, existing generic provider initialize/webhook paths, `amountKobo`, `reviews` collection. Do not add aliases. |
| Canonical gateway success allows signed webhook alone | Require signature for admission AND authoritative provider lookup with exact financial binding before ledger success. |
| Draft caps money credited at required deposit; canonical paidKobo counts all successful charges | Keep canonical gross totals for every verified charge, including duplicate/late money. Cap only deposit satisfaction, flag overpayment for refund review. Never lose evidence or silently retain an excess. |
| Draft suggests rounding once on the total if undefined | Existing per line integer half up calculation is defined. Keep it unchanged. |
| Required deposit validator forbids net paid below required on CONFIRMED/IN_PROGRESS/COMPLETED | Propose historical deposit satisfaction evidence and enforce the threshold at entry to service states. A later authorized refund changes money, not completion history. Pending future confirmed visits losing deposit satisfaction require management review, never silent cancellation. This is an explicit schema/domain change for Phase 3 acceptance. |
| Existing APPOINTMENT proof can expire before a moved visit completes its review window | Propose separate REVIEW grant at verified completion, bound to the completion event and stored revocation version. Never extend the original appointment grant. See guest policy below. |
| Existing pending deposits retain slots until explicit resolution | Proposed expiry applies prospectively to new eligible appointments after approved policy cutover. Legacy missing deadlines retain explicit resolution. No backfill or TTL of BOOKED rows. |
| Proposed exponential mail retries versus canonical four attempts and fixed waits | Retain canonical timing as a recommendation pending explicit retry/retention acceptance. |

These conflicts are surfaced for Stage A acceptance, not resolved by code or by claiming earlier architecture approval covers them.

## Physical inventory and immutable baseline

This is a source schema inventory, not a fresh Atlas collection listing. There are 18 currently declared collections including internal metadata. No `customers`, `payments`, `reviews`, `notifications`, payment receipts or worker collections exist in runtime source yet.

| Manifest | Collections | Managed definitions |
| --- | --- | ---: |
| Core plus migration ledger | `businesses`, `users`, `memberships`, `databaseMigrations` | 9 |
| Authentication | `authSessions`, `emailVerificationTokens`, `passwordResetTokens`, `authInvitations`, `totpCredentials`, `totpRecoveryCodes`, `authChallenges`, `authSecurityEvents`, `authRateLimits` | 30 |
| Catalogue | `services` | 3 |
| Staff | `staffProfiles` | 3 |
| Schedules | `staffSchedules` | 1 |
| Appointments | `appointments`, `slotReservations` | 11 |
| Total | Includes ledger index, excludes MongoDB automatic `_id` indexes | 57 |

| Existing migration | Unchanged SHA 256 checksum |
| --- | --- |
| `0001-core-indexes` | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| `0002-auth-indexes` | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |
| `0003-services-staff-schedules` | `131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd` |
| `0004-staff-profiles` | `6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807` |
| `0005-staff-schedules` | `b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4` |
| `0006-appointment-slot-indexes` | `542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407` |

The accepted retaining preflight/postflight in SPEC 0006 is historical database evidence. Stage A checks source and local manifest digests only. It makes no claim about today's physical Atlas state.

## Proposed exact persistence contracts

All new business records have ObjectId `_id`, required immutable ObjectId `businessId`, UTC `createdAt`/`updatedAt`, strict unknown field rejection, `autoIndex: false` and `autoCreate: false`. All references are resolved within trusted business scope. Integers must be safe integers; additions and subtraction must also remain safe. Money is NGN integer kobo. History is append preserving through controlled services, not arbitrary update DTOs. Nullable fields default null, counters default zero and arrays default empty unless stated otherwise. No financial or review TTL is proposed.

### payments

Reuse one collection for charge attempts, manual evidence and refund rows, not a second refund ledger. Each row has immutable financial intent. State and counters are the only controlled mutable financial fields.

| Fields | Exact proposed types and constraints |
| --- | --- |
| `appointmentId`, `kind`, `originalPaymentId` | Required ObjectId; enum DEPOSIT/BALANCE/FULL/REFUND; nullable ObjectId required only for REFUND, pointing to a same business SUCCEEDED charge. |
| `amountKobo`, `currency`, `method` | Positive safe integer; literal NGN; CASH/BANK_TRANSFER/POS/OTHER/PAYSTACK. Offline method must be business allowed. Online initialization permits DEPOSIT only. |
| `status` | PENDING/SUCCEEDED/FAILED/CANCELLED, initially PENDING. Original successful rows stay SUCCEEDED after refunds. |
| `operationState` | READY/SUBMITTING/AWAITING_PROVIDER/UNKNOWN/COMPLETE/REQUIRES_REVIEW. Separates uncertain I/O from financial truth. UNKNOWN is never FAILED. |
| `provider`, `merchantConfigId`, `providerMode` | Nullable PAYSTACK, nonsecret configured merchant binding string (1..64), TEST/LIVE. All required together on gateway rows. Immutable per row, separate keys never copied to DB. |
| `providerReference`, `providerTransactionId`, `providerRefundId` | Nullable bounded strings, 1..128. providerReference belongs only to charge rows and is generated before initialize; refunds use refundReference and originalPaymentId. Provider ids represented losslessly as decimal strings, never rounded JavaScript numbers. Refund id required on confirmed gateway refund success. |
| `refundReference` | Nullable immutable server generated lowercase hex reference, 32 characters, required for PAYSTACK REFUND, unique per merchant/mode. |
| `idempotencyKey`, `idempotencyFingerprint` | Required 64 character SHA 256 digests. Key derives trusted business, current authorized actor or exact appointment grant, operation and random header. Fingerprint includes normalized immutable financial input and merchant binding. Raw keys are not persisted or logged. |
| `depositSnapshot` | Nullable strict object: `requiredKobo`, `optionalKobo`, `requestedKobo` nonnegative safe integers; `termsFingerprint` 64 hex. Required for online deposits, frozen from appointment line snapshots. |
| `activeDepositAttempt` | Boolean false, true only for one active online DEPOSIT per appointment. Cleared on definitive terminal result or controlled local closure; late success is still reconcilable. |
| `checkoutUrl` | Nullable provider hosted HTTPS URL, max 2048, treated as sensitive capability. No access code or full provider response persisted. Unknown initialization does not invent a replacement URL. |
| `recordedByUserId`, `recordedAt`, `reasonCode`, `note` | Nullable ObjectId and Date, required on manual evidence; controlled reason for refunds; nullable plain text note max 500. Never card/bank credentials. Gateway refund initiator is also recorded. |
| `verifiedAt`, `providerPaidAt`, `failureCode`, `reconciliationReasonCode` | Nullable Date, Date, controlled code, controlled code. Reasons include LATE_SUCCESS, DUPLICATE_SUCCESS, OVERPAYMENT, EVIDENCE_MISMATCH, PROVIDER_UNKNOWN, REVERSAL_REVIEW. |
| `refundedKobo`, `refundReservedKobo`, `refundVersion`, `eventVersion` | Nonnegative safe integers. On original charge, successful plus reserved refunds never exceed amountKobo. Event version starts 1. |
| `statusHistory` | Required entries `{eventId: UUID, version: positive integer, status, operationState, at: Date, actorType: USER/SYSTEM, actorId: ObjectId|null, reasonCode: controlled|null}`. Contiguous versions, unique event ids per row. |
| `attemptCount`, `nextAttemptAt`, `leaseOwner`, `leaseClaimId`, `leaseExpiresAt` | Nonnegative integer, nullable Date and bounded strings/Date. Used for durable initialization, refund submission and reconciliation with atomic claim fencing. |

Do not retain the draft unbounded `providerEventIds` array or its multikey index. Event admission moves to the bounded receipt records below. No deployed contract is removed because payment schemas are not implemented.

### paymentProviderEvents

A necessary additional collection, proposed for durable admission before asynchronous provider verification. An array on a payment cannot durably represent an unknown reference or independent receipt retries.

| Fields | Exact proposed types and constraints |
| --- | --- |
| `provider`, `merchantConfigId`, `providerMode`, `dedupKey` | PAYSTACK; configured immutable binding; TEST/LIVE; 64 hex digest. |
| `providerEventId`, `eventType`, `providerReference`, `providerObjectId`, `paymentId` | Nullable bounded string event id; required allowlisted type max 100; nullable reference/id strings max 128; nullable resolved ObjectId. Never trust body scope. |
| `evidence` | Strict minimal object `{amountKobo: nonnegative safe integer|null, currency: string|null, providerStatus: bounded string|null, occurredAt: Date|null}`. This is observed evidence, not authority to credit. |
| `receivedAt`, `status`, `lastErrorCode` | Required Date; PENDING/PROCESSED/QUARANTINED; nullable controlled code. |
| `attemptCount`, `nextAttemptAt`, `leaseOwner`, `leaseClaimId`, `leaseExpiresAt` | Same worker fields as payments. No raw payload, signature, authorization object, contact or bank details stored. |

Dedup key uses business, merchant, mode and provider event identity when present. Without a stable event id, use event type, provider object/reference and normalized financial status digest, excluding delivery timestamps/signatures. Repeated delivery and semantic duplicates also encounter payment transition/version guards. Conflicting evidence is quarantined and alerts management; valid unknown references are retained for investigation without creating an appointment or crediting money.

### Appointment additions

Existing counters and snapshots keep their names and meaning. Proposed nullable `depositExpiresAt` (Date) and `depositExpiryPolicySnapshot` (`minutes: positive integer`, `version: positive integer`) apply only to prospectively created required positive deposits. `depositReconcileAfter` (Date|null) controls retry without changing the original deadline. Expiry worker claims use nullable `depositLeaseOwner`, `depositLeaseClaimId`, `depositLeaseExpiresAt`. These are operational fields, never BOOKED slot TTL.

Propose nullable `depositSatisfiedAt` and `depositSatisfiedEventId` as immutable historical evidence when a required deposit first permits service progression. Successful later refunds never clear them. Existing completed records with no required deposit remain valid; legacy required records without evidence need conservative explicit handling, not fabricated backfill. Financial transitions append a same status appointment event if status does not change, maintaining contiguous `eventVersion`. This lets outbox intent bind to a persisted event, not a response.

Add nullable `statusHistory[].eventType` with values BOOKING_CREATED, STATUS_CHANGED, RESCHEDULED, PAYMENT_SUCCEEDED, REFUND_SUCCEEDED, DEPOSIT_EXPIRED, and nullable `statusHistory[].paymentId` for financial linkage. New participating writers set eventType explicitly; old events remain unchanged. Creation uses BOOKING_CREATED; management status changes use STATUS_CHANGED; reschedule uses RESCHEDULED with the existing matching scheduleHistory event. A financial promotion uses one PAYMENT_SUCCEEDED event with the resulting status, not two independent notifications. Deposit expiry uses DEPOSIT_EXPIRED with resulting CANCELLED. A payment/refund effect shares its generated UUID across payment history and the matching appointment history entry; versions remain local to each aggregate. No email is backfilled from legacy events. Templates therefore have a named event source rather than guessing from status alone.

Propose nullable `reviewGrantVersion`, `reviewGrantExpiresAt`, `reviewGrantKeyId`, `reviewGrantCompletionEventId` on new verified completion. New grant version starts 1; expiry is completion time plus fourteen days; key id is retained for deterministic regeneration. Revoke with a version increment and do not automatically reissue after revocation. No plaintext token persistence.

### reviews

| Fields | Exact proposed types and constraints |
| --- | --- |
| `appointmentId`, `completionEventId`, `completedAt` | Required ObjectId, UUID string and Date from the unique committed COMPLETED event. |
| `direction` | CUSTOMER_TO_STAFF or STAFF_TO_CUSTOMER, determined by route, immutable. |
| `staffProfileId`, `staffUserId`, `staffMembershipId` | Required ObjectIds from completionParticipants. No substitution of recording actor or current profile owner. |
| `customerUserId`, `customerSubjectAppointmentId` | Nullable original customer ObjectId and required appointment ObjectId. Guest subject stays appointment scoped. No phone hash identity merge. |
| `authorType`, `authorUserId`, `authorMembershipId`, `guestAccessVersion` | USER/GUEST; nullable ObjectIds; nullable positive version. Server supplied proof evidence only. Staff author must match completion and current authority. |
| `rating`, `comment`, `feedbackTags` | Required integer 1..5. Nullable trimmed plain text 1..2000 characters for CUSTOMER_TO_STAFF only, empty normalizes null. Unique tags, max 4, STAFF_TO_CUSTOMER only: PUNCTUAL, COMMUNICATES_RESPECTFULLY, COOPERATIVE, APPOINTMENT_CONCERN. No staff free text in this increment. |
| `status`, `visibility`, `publishedAt` | PENDING/PUBLISHED/HIDDEN/REJECTED/PRIVATE; PUBLIC or PRIVATE fixed by direction; nullable Date required for PUBLISHED. STAFF_TO_CUSTOMER is always PRIVATE status and visibility. |
| `inputFingerprint`, `version` | 64 hex digest of normalized review; positive integer initially 1, increased by moderation. |
| `moderationHistory` | Entries `{eventId: UUID, version: positive integer, fromStatus, toStatus, actorUserId: ObjectId, actorMembershipId: ObjectId, at: Date, reasonCode}`. Reasons: PERSONAL_DATA, ABUSIVE_CONTENT, SPAM, ELIGIBILITY_ERROR, AUTHOR_REQUEST, RESTORE_ELIGIBLE. Append only; no management star edits. |

Do not store a public customer name snapshot. Public author label is `Verified customer`; professional display identity comes from eligible public directory mapping, not private user fields. No separate rating aggregate collection is needed initially.

### notifications

| Fields | Exact proposed types and constraints |
| --- | --- |
| `appointmentId`, `paymentId`, `userId` | Nullable ObjectIds, appointment required for these templates, all tenant validated. |
| `channel`, `templateKey`, `templateVersion` | EMAIL; allowlisted template below; positive integer fixed at creation. |
| `recipient`, `recipientHash`, `payload` | Normalized email max 254, 64 hex digest, strict template data max 4 KiB (reference, event status, display names where allowed, UTC time and timezone, kobo amount where required). No access token, checkout URL, card data or rendered HTML. Recipient hash is still private operational data. |
| `sourceEventId`, `sourceEventVersion`, `idempotencyKey` | UUID from persisted lifecycle; positive version; 64 hex digest of business/event/template/version/channel/recipient plus reminder schedule binding. |
| `scheduleEventId`, `scheduledAt`, `reminderOffsetMinutes` | Nullable latest creation/reschedule event id; required due Date; nullable 1440/120 for reminders. Do not use ordinary eventVersion as schedule revision, since payment/status events also advance it. |
| `status`, `attemptCount`, `nextAttemptAt` | PENDING/SENT/FAILED/CANCELLED, nonnegative integer and nullable Date. SENT means provider acceptance, not inbox delivery. |
| `leaseOwner`, `leaseClaimId`, `leaseExpiresAt`, `providerReference` | Nullable bounded strings/Date, message id max 128. All three lease values set together. |
| `lastErrorCode`, `sentAt`, `firstAttemptAt`, `purgedAt` | Nullable controlled code and Dates. `purgedAt` records approved payload/recipient erasure, not ledger deletion. No purge policy applied until approved. |

## Exact proposed additive index manifest

Keys below are ordered JSON. Unless marked unique or partial, options are `{unique:false}`. Every name is explicit. No sparse, hidden, collation or TTL options. Strings below refer to actual field names, not conceptual equivalents.

| Collection | Name | Ordered keys | Additional options |
| --- | --- | --- | --- |
| payments | `payment_business_retry_unique` | `{businessId:1,idempotencyKey:1}` | unique |
| payments | `payment_merchant_reference_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,providerReference:1}` | unique; partial `{providerReference:{$type:"string"}}` |
| payments | `payment_merchant_transaction_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,providerTransactionId:1}` | unique; partial `{providerTransactionId:{$type:"string"},kind:{$in:["DEPOSIT","BALANCE","FULL"]}}` |
| payments | `payment_active_deposit_unique` | `{businessId:1,appointmentId:1,activeDepositAttempt:1}` | unique; partial `{activeDepositAttempt:true}` |
| payments | `payment_appointment_created` | `{businessId:1,appointmentId:1,createdAt:-1,_id:-1}` | none |
| payments | `payment_status_created` | `{businessId:1,status:1,createdAt:-1,_id:-1}` | none |
| payments | `payment_original` | `{businessId:1,originalPaymentId:1}` | none |
| payments | `payment_reconcile_due` | `{businessId:1,operationState:1,nextAttemptAt:1,leaseExpiresAt:1}` | none |
| payments | `payment_merchant_refund_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,refundReference:1}` | unique; partial `{refundReference:{$type:"string"}}` |
| paymentProviderEvents | `payment_event_dedup_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,dedupKey:1}` | unique |
| paymentProviderEvents | `payment_event_due` | `{businessId:1,status:1,nextAttemptAt:1,leaseExpiresAt:1}` | none |
| appointments | `appointment_deposit_expiry_due` | `{businessId:1,status:1,depositReconcileAfter:1,depositExpiresAt:1,depositLeaseExpiresAt:1}` | partial `{depositExpiresAt:{$type:"date"}}` |
| reviews | `review_appointment_direction_unique` | `{businessId:1,appointmentId:1,direction:1}` | unique |
| reviews | `review_public_published` | `{businessId:1,direction:1,status:1,publishedAt:-1,_id:-1}` | none |
| reviews | `review_staff_published` | `{businessId:1,staffProfileId:1,direction:1,status:1,publishedAt:-1,_id:-1}` | none |
| reviews | `review_direction_created` | `{businessId:1,direction:1,createdAt:-1,_id:-1}` | none |
| notifications | `notification_event_recipient_unique` | `{businessId:1,idempotencyKey:1}` | unique |
| notifications | `notification_due_lease` | `{businessId:1,status:1,nextAttemptAt:1,leaseExpiresAt:1}` | none |
| notifications | `notification_appointment_created` | `{businessId:1,appointmentId:1,createdAt:-1,_id:-1}` | none |

Three proposed migrations: `0007-payments-provider-events` adds 12 definitions, total 69; `0008-two-way-reviews` adds 4, total 73; `0009-notification-outbox` adds 3, total 76. Final ledger count would be nine. Migration numbers are database sequence numbers, not numbered product specifications. No checksum is invented before implementation. New checksums must be computed from finalized ordered manifests, reviewed and recorded at that phase.

Put additive definitions in independent manifest exports. Do not append the new appointment index into the schema enumeration consumed by `appointmentIndexManifest()`. Preserve the exact old manifest serialization, including options/order. Tests must prove each of the six old digests unchanged and no new index accidentally included twice. Schema field additions without index changes do not require historical checksum changes.

Deployment: read inventory and duplicates first on an explicitly authorized target, verify all 57 old definitions and six records, add supporting/unique indexes without deleting data, apply resumable ledger entries, verify new totals, run replay expecting zero creates. On conflicting names/options or duplicates, stop with a report; do not drop indexes or clean unrelated data. Feature switches remain off until verified. Rollback disables new writers/workers and drains leases, retaining new records/indexes; do not roll back to an old writer that bypasses outbox or expiry fencing. No backfill or historical event email replay is part of these migrations. Required schema compatibility and coordinated writer cutover are release prerequisites.

## Payment architecture and value sourcing

Propose `PaymentsModule`, `ReviewsModule`, `NotificationsModule`, a narrow `PaymentProvider` port and injected Paystack adapter using Node fetch. The port exposes initialize, verify charge, request refund, fetch refund by reference/id, and webhook verification/normalization. Return discriminated verified/pending/definitive failure/unknown outcomes with controlled errors. Adapter methods receive a trusted immutable merchant binding and operation reference. No arbitrary URL or API key input from controllers. External calls have bounded timeouts, no redirect following, no raw errors in logs and never run inside a retryable transaction.

| Produced value | Authoritative source |
| --- | --- |
| Provider amount | Immutable line deposit snapshots. Required sum is existing depositRequiredKobo. Optional amount is sum of OPTIONAL line amountKobo. Request selects REQUIRED or INCLUDE_OPTIONAL; no client numeric amount. Amount is selected snapshot total minus net prior deposits, bounded by remaining service balance. Zero skips gateway. |
| Percentage deposit | Existing per line `(priceKobo * basisPoints + 5000) / 10000` integer calculation, then sum. Fixed amount cannot exceed that line price. Never round once on the total. |
| Merchant and settlement | Server secret configuration binds exactly one business ObjectId, merchantConfigId and mode. No subaccount/split/custody. Keys belong to that salon. Key rotation retains binding identity for unresolved operations. |
| Provider reference | Server random lowercase hex, at least 128 random bits, persisted before I/O. Refund reference is separately generated and immutable. |
| Checkout email | Appointment email snapshot. Paystack checkout requires email; absent email returns controlled `422 PAYMENT_EMAIL_REQUIRED`, leaves guest booking intact and offers offline payment through later UI. Do not silently alter contact or fabricate an email. |
| Callback | Deployment allowlisted HTTPS business origin and fixed callback path, no guest token or caller supplied redirect. |
| Money counters | All committed SUCCEEDED charge rows and refund rows, including late/duplicate charges. Gross paidKobo never decreases. Net = paidKobo minus refundedKobo. Display balance = max(0, subtotalKobo minus net); excess = max(0, net minus subtotalKobo). |
| Deposit satisfaction | Net verified money compared with frozen required threshold. Manual mode promotes PENDING_PAYMENT to PENDING; automatic mode to CONFIRMED. Zero/optional deposits never block confirmation. |

### Provider contract checked on 2026-12-31

Paystack currently documents `Paystack-Signature` with `t` and one or more `v1=keyId:hex` values. Verify HMAC SHA512 over timestamp, dot, raw bytes using the full webhook signing secret; reject timestamps outside plus/minus 300 seconds and compare in constant time. Support current/previous configured secrets during rotation. Legacy `x-paystack-signature` signs raw bytes using the API secret and lacks a timestamp. Propose timestamped mode for new deployment; legacy mode requires explicit configuration, never fallback after an invalid modern header. [Official webhook contract](https://paystack.com/docs/payments/webhooks/).

Initialize through `POST /transaction/initialize`; verify exact reference through `GET /transaction/verify/:reference`. Success requires `data.status=success`, exact stored reference, amount, NGN and mode under the bound merchant key. Provider transaction ids need lossless handling because the API permits unsigned 64 bit ids. An unsafe numeric JSON id is quarantined rather than rounded; adapter parsing must preserve decimal integer text and test values above Number.MAX_SAFE_INTEGER. [Transaction API](https://paystack.com/docs/api/transaction/).

Refund requests use `POST /refund` with explicit amount and server refund reference. The current API accepts 8..64 character references. [Refund API](https://paystack.com/docs/api/refund/). The guide documents case insensitive uniqueness per integration/environment, duplicate reference `409`, and lookup by `GET /refund?reference=...`. Reuse the original lowercase reference after uncertainty and fetch the existing refund; do not generate another reference to recover the same operation. Ordinary gateway refunds are limited to transactions within the last year. Queued/processing is not refund completion; needs attention remains reserved. [Refund guide](https://paystack.com/docs/payments/refunds/).

These are public documentation reads, not provider API calls or account capability verification. Merchant test mode must later demonstrate signing mode, refund reference recovery and status mappings. If the configured account cannot provide the documented contract, stop and reconcile before enabling it.

### Payment and refund state machines

| Current financial state | Trigger | Result |
| --- | --- | --- |
| New gateway intent | Authorized initialization, unique actor key and active attempt | PENDING/READY committed first, server reference and snapshots fixed. |
| PENDING/READY | Worker lease claims operation | SUBMITTING; provider call after transaction commit. |
| PENDING/SUBMITTING | Valid initialize result | AWAITING_PROVIDER and validated checkout URL. HTTP response alone never credits money. |
| PENDING/SUBMITTING or AWAITING_PROVIDER | Timeout/crash/unavailable verification | UNKNOWN; query original reference, bounded retry, no new charge/reference. |
| PENDING/unknown, or locally closed attempt | Server verified exact success | SUCCEEDED/COMPLETE; one transaction records evidence, gross counters, appointment event/conditional promotion and outbox. Local expiry never invalidates later financial truth. |
| PENDING | Definitive provider failure or controlled local closure | FAILED or CANCELLED, append evidence, clear active guard. A later independently verified success is a recorded exceptional transition with reconciliation reason. |
| SUCCEEDED charge | Refund accepted for processing | Charge remains SUCCEEDED; separate REFUND row PENDING, original refundReservedKobo increased atomically. |
| PENDING refund | Verified processed refund | REFUND SUCCEEDED; reserved decreases, original refundedKobo and appointment refundedKobo increase in one transaction. |
| PENDING refund | Verified definitive failure | REFUND FAILED, reservation released once. Timeout, duplicate reference and needs attention never release it. |
| Any succeeded evidence | Reversal/dispute or mismatched evidence | Preserve original history, flag REQUIRES_REVIEW, freeze new automatic financial operations on affected record. No invented refund success or silent counter rewrite. |

For every committed financial effect, compare appointment paymentVersion and relevant eventVersion; increment and append stable events in the same session. Refund additionally compares original refundVersion. Uncertain MongoDB commit recovery rechecks current authorization then resolves original idempotency evidence; never repeats provider calls as a transaction callback. Enforce allowed totals on server and map known conflicts to 409.

All concurrent financial work takes the existing business fence, sorted current actor/serving user and membership fences where applicable, then appointment and original charge version writes. Status/reschedule/cancel writers participate in the appointment contention point. Payment promotion revalidates serving eligibility; if security suspension or incompatible schedule wins, retain verified money and flag management review without confirming invalid work. No new reservation is allocated by a payment.

Manual CASH/BANK_TRANSFER/POS/OTHER records require current permitted desk role, explicit operational evidence time, allowed method and positive amount no greater than outstanding balance. They never masquerade as provider verification. Online balances/full charges are excluded. Manual refunds record actual authorized disbursement, not an unverified promise. AC-13 prevents simultaneous local admission/allocation against the same stale balance; it cannot prevent an external provider from later settling an older checkout. Recording that independently verified excess under AC-19 is mandatory evidence preservation, not permission to intentionally initiate excess charges.

### Expiry and reconciliation

Propose new required pending deposits expire at `min(createdAt + 15 minutes, startAt)`, equality expired. A zero notice appointment starting immediately cannot obtain a positive online window; propose rejecting online initialization and leaving assisted/manual resolution available, pending policy acceptance. The existing five minute HOLD remains entirely separate. An optional deposit neither sets an expiry deadline nor cancels an otherwise confirmed appointment.

Worker claims eligible PENDING_PAYMENT rows, establishes a persisted reconciliation boundary, and queries known active/unknown references outside transactions. In its final transaction it rechecks current status, deadline, payment/event versions and the complete attempt set. Concurrent initialization increments the appointment paymentVersion and fails once expiry is due, preventing the worker from using an incomplete stale attempt set. Verified satisfied payment wins normal promotion. Otherwise, known negative outcomes permit CANCELLED with DEPOSIT_NOT_RECEIVED and deletion of only this appointment's BOOKED reservations, plus event/outbox atomically.

Provider unavailable or ambiguous funds preserve PENDING_PAYMENT and slots. Recommend retry at 1, 5, 15 and 30 minutes, then REQUIRES_REVIEW with an operator alert and no automatic release under uncertainty. This deliberately needs an operator during prolonged outage; approving a hard release grace would be a different policy. A verification reporting no success cannot prevent a provider settling later. If cancellation wins first, late verified success still commits money and a refund review flag, never resurrects appointment or reacquires capacity. Duplicate successful references credit once; different successful attempts are both recorded and flagged. No automatic refund is enabled by this proposal.

Refund safety invariant: `original.refundedKobo + original.refundReservedKobo <= original.amountKobo`, and refund rows are positive. Reservation and durable intent commit before provider call. Full and partial completion move reservation to successful refund without counting the original twice. A refund must not rewrite original price, amount, completion participants or status. See policy register for actor/eligibility and post service refund decisions.

## Rating authorization, guest proof and visibility

Eligibility is `completedAt <= serverNow < completedAt + 14 * 24 hours`, from the committed COMPLETED event, not scheduled end or current local date. Both directions require completionParticipants and same business relationships. Missing legacy evidence denies submission safely. Current authority is checked on initial calls and retries. An exact normalized replay returns the authorized original result; a changed duplicate returns 409 REVIEW_ALREADY_EXISTS. Concurrent insert uniqueness is the final guard.

| Actor | Submit customer to staff | Submit staff to customer | Read public | Read private customer feedback | Moderate |
| --- | --- | --- | --- | --- | --- |
| Verified appointment guest | Own appointment with valid proof within window | No | Published only | No | No |
| Existing authorized customer ownership context | Own completed appointment, no new customer login release | No | Published only | No | No |
| Current serving STAFF | No proxy customer authorship | Exact completion staffUserId, staffMembershipId and staffProfileId plus current active same business STAFF linkage | Published only | Own authored feedback on an appointment they remain authorized to access | No |
| Other STAFF or completion recording manager | No proxy | No unless independently the recorded serving professional with current STAFF authority | Published only | No arbitrary customer browsing | No |
| OWNER/MANAGER | No proxy | Same serving rule | Published only | Tenant appointment scoped operational access | Proposed audited customer to staff visibility transitions |
| RECEPTIONIST | No proxy | No | Published only | No in this increment | No |
| Foreign tenant/inactive actor | No | No | Public projection only | No | No |

Propose guest submission accept the current valid APPOINTMENT header grant or a separate REVIEW header grant. REVIEW binds business, appointment, completionEventId, review version, parent guestAccessVersion and fixed completion deadline; it grants review submission only and is rejected by appointment lookup/payment routes. Signature material reuses the existing maintained server keyring with an explicit purpose extension. Persist the selected signing key id and retain it through grant expiry. Issue only while the parent guest grant has not been revoked (original version 1), and check that parent version still matches on use and before invitation delivery. Expired original appointment expiry does not itself invalidate this separate review purpose, but explicit parent revocation does. This is a proposed protocol addition, not existing functionality.

For guests with an appointment email snapshot, completion may transactionally authorize one review grant and invitation. Generate its URL fragment only in the mail adapter immediately before sending, from stored immutable grant metadata. Invitation GETs/scanners do not consume or submit proof; future UI clears fragment and uses explicit POST with header. Never store token in outbox payload, access logs, analytics or a URL query/path. No arbitrary recipient or recovery by guessed phone/email/reference. For guests without email, current appointment proof supports submission; recovering a lost/expired proof without an account is deferred and explicitly disclosed. The email invitation proves possession of the invitation, not verified phone identity. Grant issuance to the supplied email, scope and revocation semantics require policy acceptance. The review invitation browser destination is owned by the later public frontend scope: keep actual invitation sending disabled until that trusted destination exists and passes its fragment/privacy checks. Backend tests use only an isolated fixture destination.

Proposed public policy: publish eligible customer ratings immediately; permit authorized hide/reject/restore with reason, version check and append only audit. Restoration cannot bypass current eligibility evidence. Stars/comment never edited by management. Private direction cannot transition to public under any moderation request. No self service edits/delete in this increment; author correction requests can cause audited hiding, not replacement of stars. Publication versus prior moderation and correction procedure remain open decisions.

Public DTO allowlist: `id`, `staffSlug`, `rating`, optional `comment`, `publishedAt`, `authorLabel: "Verified customer"`. Exclude appointment reference/id, completion ids, author/customer/user/membership ids, private tags, contact and audit. Public reads filter both CUSTOMER_TO_STAFF and PUBLISHED in the database. Aggregation uses the same eligibility/direction/publication predicate: count and integer star sum, mean displayed to one decimal with deterministic rounding; no ratings gives `{count:0,average:null}`. Aggregate on indexed query initially, no mutable cached total. Hidden/rejected/private rows never contribute. Deactivated staff retain history but are not newly exposed as eligible public directory profiles. Private feedback stays appointment scoped; no customer collection, cross appointment guest identity inference, price change, automatic blacklist or automated denial.

## Durable notifications and worker processing

Propose one MongoDB outbox in `notifications`, with no Redis/BullMQ/broker or new dependencies. Creation, payment effect, cancellation, reschedule and completion writers insert intents in their own transaction. Consumer input is persisted original event id/version/time, never today's replay response. Failure inserting an enabled required intent aborts the business transaction; failure delivering after commit never rolls it back. Disabled channel or missing customer email skips creation and does not create synthetic recipients. No retroactive email of pre cutover history.

| Trigger | Proposed customer template and timing | Invalidation |
| --- | --- | --- |
| Create PENDING/PENDING_PAYMENT | BOOKING_RECEIVED immediately | Historical status as of event, never claim confirmation. |
| Create CONFIRMED or later confirmation | BOOKING_CONFIRMED immediately, no extra received mail for same event | One effective notice per transition. |
| Verified deposit | DEPOSIT_VERIFIED immediately | Combine confirmation text into this template when same event confirms; do not duplicate confirmation notice. |
| Failed deposit attempt | PAYMENT_ACTION_REQUIRED only on new definitive actionable failure | No repeated outage/reconciliation poll emails; no financial success claim. |
| Reschedule | APPOINTMENT_RESCHEDULED immediately with new time | Cancel old pending reminders; recreate future offsets for new schedule event. |
| Cancellation | APPOINTMENT_CANCELLED immediately | Cancel pending reminders; no stale review invitation. |
| Confirmed future appointment | REMINDER_24H and REMINDER_2H at start minus 1440/120 minutes | Confirmed only; past offsets skipped, no burst catch up. |
| Verified completion | REVIEW_INVITATION once, before review deadline | Cancel unsent reminder rows. Missing completion evidence cannot invite. |

Recommend defer staff assignment emails and other operational recipient fanout until recipients/templates are approved. Management sees failures through protected notification/payment lists; worker alert integration/deployment owner is a production prerequisite. No start/no show email or marketing template is implied.

Use the latest creation/reschedule event id as schedule binding, calculated from persisted history and retained on jobs. Confirmation creates missing future reminders for that schedule; event/template/schedule/offset/recipient dedup prevents duplicate rows. Reschedule/cancel/complete updates pending affected jobs inside the authoritative transaction. At claim and immediately before I/O recheck appointment status, schedule binding and review deadline. Cancellation wins by cancelling obsolete rows; a worker may not finalize a stale claim. There remains a send versus concurrent cancellation boundary: an email already accepted by the provider cannot be recalled. Content includes event time and directs the user to current status; do not promise atomic provider delivery with cancellation.

Poll every five seconds for the one trusted configured business. Recommend batch 20 and at most four concurrent sends per worker, atomically claiming each due PENDING record with no live lease. Claim increments attemptCount, sets runtime random leaseOwner, unique claimId and 60 second lease. Provider timeout is five seconds. A result update matches business, row, PENDING, exact claim and unexpired lease. A stale worker cannot acknowledge or release another worker's claim. Reclaim only at expiry. Final abandoned claim becomes FAILED, not an endless retry. Graceful shutdown stops claims, waits for bounded I/O and lets remaining leases expire. Multiple worker instances are safe through row leases; no singleton in memory is assumed.

Recommend four total attempts with waits 1, 5 and 30 minutes after failures. Retry transient timeouts/429/5xx; permanent recipient/template/auth errors fail and alert rather than loop. Honor bounded Retry-After where provided and suppress stale reminders instead of sending after start. Store controlled codes, not provider bodies. Unknown mail outcomes remain visible using failure code DELIVERY_UNKNOWN, retaining original idempotency key and fixed payload/template version.

Extend the approved mail boundary with a separate discriminated appointment message type and a returned provider message id, while preserving authentication callers and disabled behavior. Reuse existing Resend adapter transport, escaping, timeout and idempotency semantics. Do not widen auth messages to an arbitrary HTML/recipient passthrough. Resend documents a 24 hour idempotency window and key maximum 256 characters. Proposed 64 hex keys fit; automatic retries stay inside the window. After it expires an unknown delivery requires operator review, not blind resend. SENT means accepted by Resend; inbox delivery is unclaimed without delivery evidence. [Resend send API](https://resend.com/docs/api-reference/emails/send-email).

## Proposed HTTP contracts

All routes below use `/api/v1`, strict DTOs, standard safe errors with requestId, trusted business and opaque cursor pagination `{items,nextCursor}` with default 25/max 100. Lists sort descending timestamp then id, cursors bind tenant, current actor permission and normalized filters. Writes using cookies require approved Origin and CSRF; guest proof writes also require trusted Origin and public rate admission. Provider webhook is signature authenticated with a narrowly scoped CSRF exemption. No scope, provider outcome, reviewer identity or credential is accepted from JSON.

| Method and route | Input and authority | Success DTO/status |
| --- | --- | --- |
| POST `/payments/provider/initialize` | `Idempotency-Key`; `{appointmentReference,depositSelection:REQUIRED|INCLUDE_OPTIONAL}`; `X-Appointment-Access-Token` or existing owned customer context. Exact snapshot amount derived server side. | 202 `{paymentId,status,operationState,amountKobo,currency,checkoutUrl:null|string,depositExpiresAt}`. Authorized replay same outcome; conflicting input 409. |
| GET `/public/appointments/:reference/payment-status` | Same ownership proof; no public reference only lookup | 200 `{status,operationState,paidKobo,refundedKobo,balanceKobo,depositSatisfied,requiresReview}`. No transaction/provider references or secrets. No provider call on ordinary GET. |
| POST `/payments/provider/webhook` | Trusted deployment merchant/mode route configuration, bounded raw body max 256 KiB, configured signature mode; no merchant selector in JSON | Empty 200 only after durable receipt, including exact duplicates. Invalid signature 401; oversized 413; admission storage failure 503. Unknown valid event is quarantined or recorded ignored safely. |
| GET `/admin/payments`, GET `/admin/payments/:id` | Proposed OWNER/MANAGER; filters appointmentId/status/kind and date bounds, private safe projection | Paginated/detail ledger, balances and controlled reconciliation flags, no checkout capability/credentials/raw receipts. |
| POST `/admin/payments` | Current permitted desk role (proposed OWNER/MANAGER/RECEPTIONIST); key; `{appointmentId,kind,amountKobo,method,recordedAt,note?}` | 201 `{id,status,amountKobo,currency,paidKobo,refundedKobo,balanceKobo}`. |
| POST `/admin/payments/:id/reconcile` | Proposed OWNER/MANAGER, key, no provider outcome input | 202 sanitized operation status. Schedules durable verification, never client success. |
| POST `/admin/payments/:id/refunds` | Proposed OWNER with recent password/TOTP reauthentication; key; `{amountKobo,reasonCode}` | Gateway 202 `{id,status,operationState,amountKobo,remainingRefundableKobo}`; offline actual disbursement 201. |
| GET `/admin/payments/:id/refunds` | OWNER/MANAGER, same scope | Paginated linked refund rows, reservations and successful amounts. |
| POST `/public/reviews` | `{appointmentReference,rating,comment?}`; valid appointment header or `X-Review-Access-Token`, server direction CUSTOMER_TO_STAFF | 201 `{id,status,rating,createdAt}`; exact replay 200. Publication status follows accepted policy. |
| POST `/admin/appointments/:id/customer-review` | `{rating,feedbackTags}`; serving STAFF rule above; CSRF | 201 `{id,status:PRIVATE,rating,createdAt}`; exact replay 200. |
| GET `/public/reviews` | Optional `staffSlug`, cursor, limit; configured business | 200 safe public items and `{count,average}` for same scope. |
| GET `/admin/reviews` | OWNER/MANAGER, direction/appointment filters, or separately restricted own author STAFF access | Paginated protected DTO, private direction only with explicit policy above. |
| PATCH `/admin/reviews/:id/status` | OWNER/MANAGER; `If-Match: "review-<version>"`; `{status,reasonCode}` | 200 safe review and new ETag; append audit. Private to public denied. |
| GET `/admin/notifications` | OWNER/MANAGER, status/appointment/date filters | Safe delivery status, attempts, template/event id, controlled errors; no recipient/payload/token by default. |

Do not introduce `/business/*` aliases, public manual payment endpoints or generic mail sending endpoints. Operator retry endpoint is deferred: automated safe retry and management reconciliation suffice initially. Mutation idempotency rechecks current access before retrieving a former result. Financial fingerprint conflicts return 409 IDEMPOTENCY_CONFLICT; stale balances/refunds return PAYMENT_BALANCE_CONFLICT/REFUND_AMOUNT_CONFLICT. Reviews return 409 REVIEW_ALREADY_EXISTS/REVIEW_STATE_CONFLICT, 422 REVIEW_WINDOW_CLOSED or REVIEW_NOT_ELIGIBLE, 401 invalid proof, scoped 404 for hidden foreign targets, and 429 for exhausted public admission. Unavailable disabled dependencies return 503 without secrets.

## Security and concurrency obligations

Trusted merchant selection binds configured business and mode before signature or provider calls. A valid foreign merchant event cannot select another salon's secret through metadata. Enabling a different business requires a new explicitly configured deployment mapping, never a fallback default. Test/live configuration is mutually exclusive for active writes; historical reconciliation uses the original binding. Secrets come only from deployment secret injection, never MongoDB, frontend, report or command line output.

Webhook signature validation uses exact raw bytes before JSON and strict header length/format checks. Dedup is durable; no timestamp alone proves event uniqueness. Admission completes before HTTP acknowledgement, provider verification happens later, and payment reference/transaction uniqueness plus versioned ledger updates provide a second effect guard. Protect webhook capacity without applying browser CSRF or silently dropping authentic retries. No PAN, CVV, authorization code, banking details, raw provider payload or secret in persistence/logs.

Retaining tests must cover both meaningful orderings of payment/expiry, payment/cancellation, payment/security suspension, initialization/expiry, manual/gateway payment, multiple gateway success, competing partial refunds, refund/charge reconciliation, moderation/aggregation, completion/rating authority loss, and reschedule/cancel/worker claim. Failure injection after each local write proves rollback of ledger, counters, state, reservations, event and notification intent together. External I/O cannot be rolled back, so durable references and reconciliation handle every crash boundary.

## Open policy decisions and recommendations

D1 through D11 below were explicitly accepted, together with the consolidated decision report. Alternatives remain recorded as decision history.

| ID | Recommendation | Alternative and consequence |
| --- | --- | --- |
| D1 | 15 minute prospective required deposit deadline capped at start; optional deposits never expire appointments. Immediate starts use assisted resolution. | Longer configurable deadline helps slow checkout but holds scarce capacity longer. |
| D2 | During provider uncertainty retain slots; retry 1/5/15/30 minutes, then operator review and alert. | Hard grace release reduces blocked capacity but can displace a paid customer. Requires explicit risk policy. |
| D3 | OWNER only refunds with recent password/TOTP proof, reason, successful charge and remaining amount. Permit cancelled/completed/no show refunds with recorded owner exception; no automatic penalty/cutoff except provider eligibility. Preserve historical deposit satisfaction after refund. | Delegated MANAGER approval improves operations but expands financial authority. Two person approval adds workflow outside minimum scope. |
| D4 | Late/duplicate/excess funds create management refund review, never automatic refund or resurrection. | Automatic refund needs approved eligibility, fee handling and safe failure procedures. |
| D5 | Immediately publish eligible customer ratings; owner/manager hide/reject/restore only with objective reason and audit. | Prior moderation reduces exposure but delays valid feedback and creates an operations queue. |
| D6 | No star/comment editing or replacement submission. Author correction requests may cause audited hiding. | Customer edits require versions, abuse controls and aggregate corrections beyond minimum implementation. |
| D7 | Four mail attempts, fixed 1/5/30 minute waits; operational payload/recipient erasure after 30 days and sanitized metadata after 90 days. No automatic financial/review deletion. | Longer metadata aids support but retains personal data longer. All retention, backups and privacy handling need production signoff; do not reuse auth audit TTL silently. |
| D8 | One merchant binding per deployment, secret manager injected API/webhook secrets, timestamped signature mode, separate test/live deployments. | Multiple merchant configuration adds secret routing and operating burden and is not needed for first salon. Hosting/secret product remains a deployment choice. |
| D9 | Dedicated worker process from the same Nest application/codebase, Mongo row leases, five second polling, batch 20/concurrency 4, named deployment operator responsible for alerts/reconciliation and rolling drain. | Worker inside every API replica uses fewer deployables but mixes shutdown/capacity concerns. Neither option adds microservices/broker. Production scheduling owner and process supervisor are not yet assigned. |
| D10 | Separate review purpose grant issued at valid completion for invitation to snapshot email, fixed fourteen day end exclusive window, no lost guest credential recovery or account expansion. | APPOINTMENT proof only is simpler but cannot guarantee moved visits have usable proof for the full window. Invitation credential delivery needs explicit acceptance. |
| D11 | Snapshot based REQUIRED/INCLUDE_OPTIONAL selection, email required for online checkout, no new email mutation route; combine deposit/confirmation email and defer staff email fanout. | Checkout contact update and staff notification settings need additional verified contact/recipient contracts. |

D1 through D11 are approved; later implementation phases still require their own assignment. Financial/review data retention and privacy request procedures remain release decisions even if metadata erasure defaults are accepted. This stage neither claims legal compliance nor changes customer prices or eligibility based on ratings.

## Implementation phases after acceptance

| Phase | Focus and affected paths | Acceptance mapping |
| --- | --- | --- |
| 1 | `backend/src/payments/`, separate payment/event manifests and migration 0007, manual ledger, snapshot rules, transaction integration in appointments. Online payment collection disabled. | AC-1,2,4,5,11..16,18 |
| 2 | Paystack port/adapter, hosted deposit intent, raw HTTP webhook setup, durable receipts/reconciliation, expiry lease and cancellation integration. | AC-3,4,8,11..13,15,17..20 |
| 3 | Refund provider operations, reserved amounts, late/duplicate funds and historical satisfaction validator reconciliation, current refund authority. | AC-2,5,11..16,19,20 |
| 4 | `backend/src/reviews/`, migration 0008, REVIEW proof extension, completion integration, moderation/public aggregates and privacy. | AC-6,7,11,12,21..23 |
| 5 | `backend/src/notifications/`, migration 0009, mail boundary extension, transactional outbox on all participating writers, reminders and worker entry point. | AC-8..12,15,17,24..26 |
| 6 | Connected regression, retaining migrations/concurrency, fake providers, separately authorized test merchant exercise and release handoff. No later spec implementation. | All ACs, particularly AC-18,27 |

Migrations are deployed only when the phase and target are separately authorized. Outbox schema is designed now; financial cutover cannot enable production writers until Phase 5 transactional notifications are integrated and verified. Development intermediate phases may keep email disabled explicitly.

## Acceptance and verification matrix

Canonical AC-1..17 retain their ids; AC-18..27 are additions for the approved direction. No criterion is marked implemented by this report.

| Criterion | Unit and mock tests | HTTP tests | Retaining transaction/concurrency or external evidence |
| --- | --- | --- | --- |
| AC-1 integer money | Safe bounds, per line percentage half up, zero, sums | Reject tampered amount/currency | Stored exact snapshots and counters |
| AC-2 financial history | All charge/refund transitions | Manual/gateway projections | Immutable evidence after catalogue change/cancellation |
| AC-3 no browser success | Adapter success validation | Redirect/client status cannot credit | Fake verify success required |
| AC-4 idempotency | Key normalization and dedup | Same/conflicting keys, invalid signatures | Unique refs/events, simultaneous duplicate delivery |
| AC-5 refund limit | Reserved plus successful math | Wrong role/amount/original | Competing partial/full refunds |
| AC-6 verified two directions | Completion/window/guest rules | Foreign proof, actor versus serving, no login | Concurrent unique per direction insert |
| AC-7 public safe reads | Mapper/aggregate predicates | No private fields/tags/contact | Hide/restore aggregate consistency |
| AC-8 durable intent | Event to intent mapping | Delivery only after response commit | Inject outbox failure and prove rollback, no I/O in transaction |
| AC-9 bounded retry | Transient/permanent/unknown outcomes | No public generic resend | Crash/lease reclaim and one intent |
| AC-10 send failure independent | Fake mail rejects | Committed appointment remains success | Persisted ledger/appointment unaffected |
| AC-11 tenant scope | Every repository filter | All roles, foreign ObjectIds and merchant | Foreign merchant events never credit |
| AC-12 secret protection | Redaction canaries, bounded payload | No raw providers, tokens, private notification data | Inspect fixture persistence/logs, no external recipients |
| AC-13 concurrent charge balance | Manual overpayment rule | Conflict/replay | Manual versus gateway and distinct successes, record excess |
| AC-14 concurrent refund bound | Reservation release logic | Ambiguous refund cannot retry as new | Concurrent refunds, timeout and reconcile ordering |
| AC-15 atomic financial effects | Transaction session propagation | Result/replay authorization | Fail each ledger/counter/event/outbox write, full rollback |
| AC-16 full refund math | Gross charge unchanged | Partial/full safe totals | Replayed refund cannot subtract twice |
| AC-17 stable event and lease | Persisted original event id | Idempotent notification read | Two workers, stale claim completion denied |
| AC-18 merchant/deposit binding | Fixed/percentage/zero/mode/email and lossless ids | Merchant/mode and amount tampering | Frozen intent before provider I/O |
| AC-19 expiry and late money | Deadline equality, unavailable provider | No new init after deadline | Both payment/expiry/cancel orderings; no slot resurrection |
| AC-20 refund ambiguity recovery | Original refund reference, lookup, processed mapping | 409 provider duplicate stays pending | Crash after request, fake provider ambiguity, reserved limit retained |
| AC-21 review proof/window | End exclusive exact 14 day bound and purpose | Expired/revoked/wrong purpose, legacy missing participants | Moved appointment expiry, completion binding |
| AC-22 moderation audit | Allowed transitions, no star edits | Role, ETag and private publication denial | Competing moderation and current access after role reduction |
| AC-23 aggregation/privacy | Count/sum/rounding/null, no identity merge | Safe public DTO versus private author/manager scope | Moderation replay and private rows never included |
| AC-24 reminders | UTC minus offsets, Lagos labels, past skip | No client scheduling/recipient override | Reschedule/cancel versus claims and stale schedule binding |
| AC-25 bounded workers | Four attempts, 60s lease, fixed waits | Safe operational status/errors | Concurrent claims, final expiry, old worker fenced |
| AC-26 provider acceptance semantics | Resend message id, fixed payload/key, 24h bound | No inbox delivery assertion | Fake lost response/retry; controlled real inbox only if authorized |
| AC-27 additive safety and regression | Manifest checksum and replay unit tests | Existing booking/auth/catalogue offline suites | Approved retaining 57/six baseline, new totals, zero create replay, run owned cleanup |

Paystack test mode requires separate explicit authorization, test credentials, controlled merchant, approved callback/webhook host and fabricated customer data. Verify hosted initialization, test success/failure, actual raw signature mode/rotation, duplicate events, verification mismatch, and partial/full refund reference lookup/recovery. It does not authorize live mode. Real refunds, real charges and email delivery remain prohibited without explicit authorization. The four production gates remain independently open.

## Exact verification command plan

Stage A permits local source, documentation and manifest checks only. These do not read `.env` or initialize the application. No database CLI or retaining suite runs in this stage. Record actual results separately below.

```powershell
git status --short
git diff --check
git diff --exit-code -- backend frontend package.json package-lock.json .env.example
node --version
```

Future implementation local gates, from repository root, with providers replaced by injected fakes. Verify selected suites remain offline before execution, and remove inherited persistence selectors without displaying their values:

```powershell
Remove-Item Env:AUTH_PERSISTENCE_TEST_MONGODB_URI,Env:AUTH_PERSISTENCE_REQUIRED,Env:CORE_PERSISTENCE_TEST_MONGODB_URI,Env:CORE_PERSISTENCE_USE_ROOT_ATLAS -ErrorAction SilentlyContinue
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/booking.e2e-spec.ts test/appointment-management.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

Planned new test paths, not existing runnable tests: `test/payments.e2e-spec.ts`, `test/reviews.e2e-spec.ts`, `test/notifications.e2e-spec.ts`, and corresponding `*-persistence.e2e-spec.ts`. Once implemented, run the three offline paths explicitly with the same Jest command and `--runTestsByPath`; do not infer their existence or claim they passed today.

```powershell
# Planned root command, runnable only after these fake provider suites exist.
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/payments.e2e-spec.ts test/reviews.e2e-spec.ts test/notifications.e2e-spec.ts
```

Future retaining run only after a new explicit target authorization, from `backend/`. Credentials must be dedicated to `salon_test_002`, unequal to ordinary MONGODB_URI, and not printed. Set them through the approved environment mechanism. The existing tests hardcode 57 definitions and six records: before any additive deployment, extend their preflight/postflight to verify the six preserved digests and the explicitly approved phase total. Do not weaken the wrong database/fixture cleanup guard. Never run the destructive legacy core suite against retained collections.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/appointments-persistence.e2e-spec.ts test/availability-persistence.e2e-spec.ts test/booking-persistence.e2e-spec.ts test/appointment-management-persistence.e2e-spec.ts test/appointment-integration-persistence.e2e-spec.ts
# Planned new retaining suites, only after implementation and target authorization.
node --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/payments-persistence.e2e-spec.ts test/reviews-persistence.e2e-spec.ts test/notifications-persistence.e2e-spec.ts
```

Future controlled index deployment from root, only after authorized target, compiled migrations and environment guard review: `npm.cmd run db:indexes:create --workspace=salon-api`, then `npm.cmd run db:indexes:verify --workspace=salon-api`, replay create expecting zero changes and verify again. These commands can write a ledger or probe transaction and are expressly not Stage A checks. New retaining suites use the same guarded harness and their explicit filenames after they exist. Preflight/postflight compare ledger, ordered index definitions, checksum invariants and only run owned fixture removal, never database/collection drops. Full booking browser journeys remain later frontend scope; existing auth/catalogue Playwright evidence is retained, and new API integration is not described as browser evidence.

## Stage A results and acceptance boundary

Repository inspection, public official provider documentation review and focused documentation edits are the work delivered here.

Files delivered, all documentation:

| File | Change |
| --- | --- |
| `docs/verification/spec-0007-readiness.md` | Created this reconciled proposal and verification plan. |
| `docs/specs/0007-payments-reviews-notifications.md` | Updated canonical direction, retained original criteria and added criteria 18 through 27. |
| `docs/specs/0007-payments-ratings-notifications-architecture.md` | Preserved the existing user draft with a reconciliation notice; still untracked. |
| `docs/architecture/database-design.md` | Replaced obsolete undeployed payment/review/notification tables with proposed physical contract references and additive migration boundary. |
| `docs/architecture/api-contracts.md` | Replaced obsolete review/provider contract sections and DTO placeholders with the reconciled route direction. |
| `docs/architecture/system-architecture.md` | Added provider ports, transactional integration and proposed worker process boundary. |
| `docs/architecture/security.md` | Added proposed merchant, verification, refund, review credential and outbox controls. |
| `docs/README.md` | Marked SPEC 0007 Stage A proposed and linked readiness. |

| Check actually run | Result |
| --- | --- |
| `node --version`, `git branch --show-current`, initial `git status --short` | v24.21.0, main, only the existing untracked architecture handoff at start. |
| In memory TypeScript schema loading and SHA 256 manifest comparison through `node` (command below) | Passed: 57 source managed definitions including ledger and all six expected checksums. No DB connection or build output. |
| Documentation consistency through `node` over the eight affected documents | Passed: 83 local links/anchors, original AC-1..17 text unchanged against HEAD, AC-1..27 mapped, D1..D11 present, 19 distinct additive index names. |
| `git diff --check` | Passed; Git reports ordinary LF/CRLF conversion notices. |
| `git diff --exit-code -- backend frontend package.json package-lock.json .env.example` | Passed, empty diff. Application, tests, schemas, migration source, dependencies and environment example unchanged. |

Exact source manifest inspection command, from root. This transpiles only loaded schema modules in memory, without emitting files or calling a connection/deployment function:

```powershell
@'
require('reflect-metadata');
const fs = require('node:fs');
const ts = require('typescript');
const { createHash } = require('node:crypto');
require.extensions['.ts'] = (module, file) => {
  const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true, emitDecoratorMetadata: true,
      esModuleInterop: true
    }
  });
  module._compile(result.outputText, file);
};
const manifests = require('./backend/src/database/core-indexes.ts');
const names = ['coreIndexManifest', 'authIndexManifest',
  'spec0005IndexManifest', 'staffIndexManifest',
  'scheduleIndexManifest', 'appointmentIndexManifest'];
let count = 1; // Existing migration ledger index.
for (const name of names) {
  const rows = manifests[name]();
  count += rows.reduce((sum, row) => sum + row.indexes.length, 0);
  console.log(name, createHash('sha256').update(JSON.stringify(rows)).digest('hex'));
}
if (count !== 57) throw new Error('Unexpected baseline');
console.log('Managed source definitions including ledger:', count);
'@ | node
```

The executed comparison additionally asserted each computed digest against the six expected values in the baseline table. No physical index verification was run. Runtime unit/HTTP/Atlas/provider tests, typecheck, lint and production build are planned for implementation and were not run in Stage A because the authorized work is documentation and read only inspection. No application build output changes are needed for this stage. Optional independent critique is offered under the installed architect skill; no subagent review is claimed or automatically run.

All four SPEC 0004 production gates remain **Open**: trusted HTTPS browser and assistive technology verification, live Resend delivery, production audit retention approval, coordinated deployment and rollback rehearsal. Paystack merchant readiness, HTTPS callbacks, test mode evidence, worker ownership and operational reconciliation add release prerequisites and close none of those gates.

Stage A and Phase 1 are authorized. Stop after the Phase 1 implementation report; do not begin Phase 2. No SPEC 0008 or later product specification is started.

## Phase 1 verified handoff

The [Phase 1 implementation report](spec-0007-phase-1-implementation.md) records completed verification: 205 unit tests, 71 offline HTTP tests, sixteen payment retaining cases and 116 existing retaining appointment/authentication regressions. Migration 0007 is deployed only to the authorized salon_test_002 retaining target, with 69 managed definitions and seven records. All six original digests are preserved. TypeScript, ESLint, production builds and documentation checks passed. No Phase 2 work, external provider operation, commit or push is authorized by this handoff.


## SPEC 0007 Phase 2A authorized increment (2027-01-01)

The developer separately assigned Phase 2A after accepting Phase 1. This supersedes earlier Phase 1 only authorization statements for the assigned deposit integration, signature admission, authoritative verification and expiry reconciliation increment. External gateway requests remain prohibited in Phase 2A. The approved nullable immutable `payments.depositSnapshot.selection` records `REQUIRED` or `INCLUDE_OPTIONAL` on new online intents. Legacy selection is not inferred. No index, migration, backfill or dependency is added. The baseline remains 69 definitions and seven migration checksums.

See the [Phase 2A report](spec-0007-phase-2-implementation.md) for implemented contracts and actual verification, and the [Phase 2B checklist](spec-0007-phase-2b-checklist.md) for separate external TEST setup. Refund execution, ratings, notification delivery and checkout frontend remain deferred. Production release gates remain open.
