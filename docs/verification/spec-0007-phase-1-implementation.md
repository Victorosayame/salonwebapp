# SPEC 0007 Phase 1 implementation

**Scope:** Payment persistence, financial domain rules and controlled additive migration only.
**Status:** Phase 1 development complete and verified within the assigned persistence scope. No Phase 2 authorization is inferred.

## Approval and boundaries

The developer explicitly accepted Stage A, D1 through D11 and the nineteen-index additive plan, then authorized Phase 1 only. The [canonical specification](../specs/0007-payments-reviews-notifications.md) and [readiness report](spec-0007-readiness.md) record that acceptance. The consolidated decision report in the conversation is the approval source.

Approved defaults are: fifteen minute required deposit deadline capped at appointment start; retain capacity during payment uncertainty with 1/5/15/30 minute retry waits and operator escalation; OWNER refunds with password/TOTP reauthentication less than ten minutes old; manual review of late/duplicate funds; immediate eligible customer review publication with audited moderation; no review editing; four email attempts with 1/5/30 minute waits and terminal-state 30/90 day retention; one merchant binding per deployment and explicit timestamped signing mode; MongoDB workers with five second polling, batch 20, concurrency four, sixty second leases and five second provider timeouts; separate fourteen day review grants; snapshot-based required/optional selection with checkout email required and combined payment/confirmation notices.

These approvals do not authorize implementing later phases. This phase adds no payment/manual-payment/refund HTTP route, checkout, gateway adapter, webhook handler, operational expiry, review behavior, email delivery or notification worker. Internal financial helpers are persistence foundations and cannot be called through the application HTTP surface. Provider verification and execution remain deferred. Test success records are fictional evidence in the authorized test database, never actual money transfers.

The ten additional clarifications are preserved: distinguish provider time/arrival/processing; never resurrect cancelled appointments; retain historical deposit satisfaction separately from current money; uncertainty is not failure; recheck refund owner/proof before replay; prohibit recreation of purged historical notification intents without separately approved deduplication; review proof grants no payment/management access; missing email never bypasses deposit/confirmation; no online BALANCE/FULL collection; no silent legacy signature downgrade.

## Implemented persistence and invariants

| Area | Implementation and guarantee |
| --- | --- |
| Payment schema | `backend/src/payments/payment.schema.ts`: immutable business/appointment/kind/amount/currency/method/request digests/merchant binding/charge or refund reference; strict validation and append preserving lifecycle history. Successful charges remain successful after refunds. |
| Provider receipt schema | `provider-event.schema.ts`: minimal immutable merchant-scoped event evidence, provider occurrence time, receipt arrival time, dedup key and bounded processing/lease fields. No raw provider payload, signature, secret, card data or customer email. No webhook admission endpoint exists. |
| Domain rules | `payment.domain.ts`: safe integer kobo and overflow-safe addition, gross/refunded/reserved/net amount separation, financial/operation transitions, business/actor/operation scoped request digests and prospective deadline calculation. |
| Internal repository | `payment.repository.ts`: explicit ClientSession required for mutations, scoped appointment/original-charge/event relationships, exact merchant/mode checks, immutable snapshot checks, conflicting retry rejection, document validation and optimistic concurrency. |
| Charge counter foundation | Verified-evidence input updates charge, appointment paidKobo/paymentVersion and a stable same-status financial event atomically. It does not call a provider or promote appointment confirmation. Cancelled/no-show stays unchanged and receives a reconciliation flag. |
| Refund foundation | Reserve against a same-business, same-appointment, same-method/merchant/mode successful original charge. Successful plus reserved refunds cannot exceed collected amount. UNKNOWN retains reservation; definitive failure releases it; success moves reservation into refunded totals once. Original charge status and gross paid total never change. |
| Refund authority | Reservation helper fences current business, active verified user, current OWNER membership and live scoped session with recent password/TOTP timestamps. This happens before idempotent replay lookup. Future HTTP execution must also retain existing session, Origin and CSRF controls. |
| Appointment additions | Nullable deadline/policy/reconciliation/lease fields and historical satisfaction fields, plus financial event type/payment linkage. Legacy appointments are not backfilled and ordinary booking does not yet start expiry processing. |
| Historical completion | A later financial event on a completed appointment does not invent a second completion participant snapshot. Post-service refunds can reduce net retained money while preserving completed status and prior deposit satisfaction evidence. |
| Boundary protection | Arbitrary payment query updates are rejected because they bypass document financial validation. Controlled document saves validate transitions, immutable evidence and history. Raw driver access remains a trusted internal boundary, as in the existing repository. |

`providerPaidAt` is provider occurrence time, receipt `receivedAt` is arrival time, and `verifiedAt`/financial history timestamps are local verification/processing time. Provider ids are decimal strings, including values beyond JavaScript safe integer range. No external verification is implemented merely by having these fields.

`financialAmounts()` reports gross collected, successfully refunded, refund reserved, net retained and available refundable amounts separately. Historical `depositSatisfiedAt`/`depositSatisfiedEventId` are not cleared by refunds and cannot be rewritten through ordinary lifecycle updates. Public responses continue using existing explicit projections.

## Exact Phase 1 index manifest

All keys below are in order. No new index has TTL, sparse, hidden or collation options. Unmarked indexes are nonunique and nonpartial.

| Collection | Name | Ordered keys | Properties |
| --- | --- | --- | --- |
| payments | `payment_business_retry_unique` | `{businessId:1,idempotencyKey:1}` | Unique |
| payments | `payment_merchant_reference_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,providerReference:1}` | Unique; partial `{providerReference:{$type:"string"}}` |
| payments | `payment_merchant_transaction_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,providerTransactionId:1}` | Unique; partial `{providerTransactionId:{$type:"string"},kind:{$in:["DEPOSIT","BALANCE","FULL"]}}` |
| payments | `payment_active_deposit_unique` | `{businessId:1,appointmentId:1,activeDepositAttempt:1}` | Unique; partial `{activeDepositAttempt:true}` |
| payments | `payment_appointment_created` | `{businessId:1,appointmentId:1,createdAt:-1,_id:-1}` | Nonunique |
| payments | `payment_status_created` | `{businessId:1,status:1,createdAt:-1,_id:-1}` | Nonunique |
| payments | `payment_original` | `{businessId:1,originalPaymentId:1}` | Nonunique |
| payments | `payment_reconcile_due` | `{businessId:1,operationState:1,nextAttemptAt:1,leaseExpiresAt:1}` | Nonunique |
| payments | `payment_merchant_refund_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,refundReference:1}` | Unique; partial `{refundReference:{$type:"string"}}` |
| paymentProviderEvents | `payment_event_dedup_unique` | `{businessId:1,merchantConfigId:1,providerMode:1,dedupKey:1}` | Unique |
| paymentProviderEvents | `payment_event_due` | `{businessId:1,status:1,nextAttemptAt:1,leaseExpiresAt:1}` | Nonunique |
| appointments | `appointment_deposit_expiry_due` | `{businessId:1,status:1,depositReconcileAfter:1,depositExpiresAt:1,depositLeaseExpiresAt:1}` | Nonunique; partial `{depositExpiresAt:{$type:"date"}}` |

Migration: **`0007-payments-provider-events`**.

Manifest checksum: **`5f6cac378b5fda6f9a364b9a1937b7d1978f2342b05971c3b436e7293e5b5dc2`**.

`backend/src/database/payment-indexes.ts` defines the separate extension manifest. Its appointment index uses an index-only schema and is never appended to `AppointmentSchema.indexes()`. The original `appointmentIndexManifest()` still contains eleven definitions. Migration 0006's definition is unchanged; only a new explicit `appointment-baseline` return scope and the subsequent migration 0007 are added to the deployment coordinator.

The new migration adds twelve definitions to the original 57, for **69 managed definitions and seven ledger records**. The four review indexes and three notification indexes remain absent. New collections are `payments` and `paymentProviderEvents`; there is no separate refunds collection or backfill.

The original six checksums remain exactly those in the readiness baseline table. Unit tests independently compare all six exact digests, and retaining verification compares the preserved ledger prefix before/after additive deployment. Production automatic index creation remains disabled.

## Acceptance coverage

| Criteria | Phase 1 evidence and boundary |
| --- | --- |
| AC-1,18 | Money boundaries, overflow, frozen deposit intent and NGN/mode/reference validation. No checkout or provider adapter. |
| AC-2,5,14,16,20 | Charge/refund history, original linkage, reserved plus successful cumulative limit, pending/unknown reservation, partial/full refunds and concurrent reservation tests. Provider refund execution/reconciliation is Phase 3. |
| AC-4,11 | Scoped request conflicts, physical provider reference/transaction uniqueness, one active attempt, receipt dedup and foreign appointment/merchant/mode rejection. Signed webhook processing is Phase 2. |
| AC-6,7,21..23 | Not implemented: reviews and credentials are later Phase 4. Approval is documented only. |
| AC-8..10,17,24..26 | Not implemented: notification outbox, mail adapter extension, reminders and workers are Phase 5. Replay/retention boundary is documented only. |
| AC-12 | No routes or external transport; strict schemas exclude raw provider data/secrets. Existing HTTP safe-projection and auth regressions remain applicable. Full provider redaction tests are deferred with the adapter. |
| AC-13,15 | Atomic counter/event persistence, optimistic version contention and forced rollback. Confirmation promotion, serving-eligibility revalidation and enabled transactional outbox remain deferred. |
| AC-19 | Expiry persistence and terminal appointment preservation under late synthetic evidence. No scheduler, automatic cancellation or slot release is implemented. |
| AC-27 | Frozen old manifests, additive deployment/replay, retaining regression and ledger/index postflight. Results below distinguish successful checks from failed attempts. |

## Test implementation and commands

`backend/src/payments/payments.spec.ts` covers schema/domain boundaries, immutable hydration/history, exact old manifest digests and twelve new indexes. The existing migration unit test now proves the 57-index appointment scope followed by twelve additions, seven records and zero-create replay.

`backend/test/payments-persistence.e2e-spec.ts` has sixteen retaining cases covering tenant/merchant relationships, conflicting retries, real unique indexes, concurrent active attempts, concurrent offline balance consumption, exact time/id persistence, durable receipt dedup, charge rollback, late money without resurrection, original refund linkage, concurrent cumulative limits, unknown reservations, post-completion partial/full refunds, settlement rollback, current authority on replay, expired reauthentication, definitive failure release and deadline persistence. Existing appointment retaining suites now expect 69 definitions/seven records while preserving ledger equality and their existing concurrency assertions.

Commands from repository root, no live credentials needed:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
Remove-Item Env:AUTH_PERSISTENCE_TEST_MONGODB_URI,Env:AUTH_PERSISTENCE_REQUIRED,Env:CORE_PERSISTENCE_TEST_MONGODB_URI,Env:CORE_PERSISTENCE_USE_ROOT_ATLAS -ErrorAction SilentlyContinue
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/booking.e2e-spec.ts test/appointment-management.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

Retaining commands from `backend/`, using existing dedicated credentials from the ignored root environment. Target guards compare the driver-resolved name to `salon_test_002` and reject the ordinary application URI. Network sandbox access is required in this environment.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
$env:NODE_ENV = 'test'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/payments-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/appointments-persistence.e2e-spec.ts test/availability-persistence.e2e-spec.ts test/booking-persistence.e2e-spec.ts test/appointment-management-persistence.e2e-spec.ts test/appointment-integration-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-factor-sessions-persistence.e2e-spec.ts
```

Migration deployment occurs inside the new guarded retaining suite after its unchanged 57-index preflight, not through an unguarded ordinary application connection. The suite records and compares the old six ledger rows, applies migration 0007, verifies 69/seven, replays with zero creates and cleans only its own business/user fixtures. It never drops a database, collection or index.

## Actual verification results

All final checks completed. Completed checks and earlier failed attempts are distinguished below:

| Check | Actual result |
| --- | --- |
| Initial focused unit tests | 25 passed; later focused payment/appointment rerun passed 31 before the additional hydration regression was added. |
| Final full units | 205 passed across 31 suites. Earlier full runs passed 203 and 204 before the last two regressions were added. |
| Final offline HTTP | 71 passed across ten suites after the final runtime changes. |
| Final payment retaining suite | 16 passed with completed teardown and index/ledger postflight. Prior clean 15-case run also passed before adding the offline balance race. |
| Existing retaining appointment/authentication regressions | 116 passed across all seven selected suites, including each suite's fixture cleanup and retaining index/ledger checks. Runtime: 2108.045 seconds. Combined final retaining coverage is 132 passing cases including the new sixteen. |
| Read-only Atlas audit after payment fixture cleanup | created: 0, verified: 69, seven migration records, matching migration 0007 checksum, zero payment and receipt fixture rows. |
| Six original manifest digests and new manifest count | Passed against source. All six preserved; twelve additions and migration checksum above computed without database access. |
| Initial retaining attempt in network sandbox | Setup/teardown timed out. No successful connection or migration was claimed from that attempt. A network-enabled guarded diagnostic then confirmed the original six records. |
| First network-enabled retaining attempt | Migration applied, replay/index/ledger checks completed; five tests passed and nine failed on immutable currency hydration/assignment expectations. Fixture cleanup and postflight ran. |
| Subsequent retaining attempt | All fifteen test bodies passed, but teardown timed out during the interruption. This was not accepted as a clean completed suite; a fresh full run was started. |
| Final backend TypeScript and both ESLint commands | Passed; explicit model/fixture types corrected all development errors and the final evolving-array warning. Root typecheck covers the backend; both the direct frontend TypeScript command and frontend build TypeScript check also passed. |
| Final production builds | Both Next.js and NestJS builds passed after the final runtime changes. |
| Documentation and Git checks | 97 local links/anchors across ten documents passed; original AC-1..17 text preserved; exact twelve-index Phase 1 table checked. Whitespace and package/lockfile/environment diffs passed. Migration 0006 definition is unchanged after newline normalization. |

## Defects identified and corrected

1. A literal default on immutable payment currency was reapplied during Mongoose hydration under strict mode, making loaded rows fail validation. Currency now defaults only for new documents. A dedicated hydration regression covers the failure.
2. The initial persistence test expected a modified immutable document to save unchanged. Strict mode correctly rejects the attempted rewrite; the test now requires rejection and independently verifies stored fields remain unchanged.
3. Untyped model properties widened persistence methods to any. Explicit model/schema types restored boundary checking and exposed fixture enum widening, which was corrected without assertions that hide invalid data.
4. Financial history appended after completion initially risked copying serving participants into a second completion-looking event. Financial events now retain their explicit type without fabricating another completion snapshot, while completed status and existing evidence remain preserved.
5. Historical deposit satisfaction must not authorize a new service start after funds have been refunded. The existing transition guard now also checks current deposit satisfaction on entry to IN_PROGRESS, with a focused regression. Concurrent offline charge effects also reject stale balance consumption, while externally verified gateway excess remains preserved for reconciliation.

## Remaining work and release gates

Phase 2 still owns Paystack transport, explicitly timestamped raw webhook verification, exact server financial evidence binding, hosted deposit initialization/status, checkout email validation, reconciliation/leases, confirmation promotion and safe operational expiry/cancellation/slot release. Deadline changes during rescheduling must preserve the accepted no-extension policy and cap against the effective start. No online BALANCE/FULL collection is authorized by enum support.

Phase 3 still owns refund provider execution, full ambiguous-reference recovery, provider eligibility/status mapping, operational late/duplicate money resolution and authorized HTTP surfaces. Internal counter methods do not replace provider verification or authorize disbursement.

Phase 4 reviews and Phase 5 notification persistence/workers remain deferred. No review grants or notification retention jobs are implemented. Production financial cutover still requires verified transactional outbox integration before enabling writers.

All four SPEC 0004 release gates remain open: trusted HTTPS browser verification, live Resend delivery, production audit retention approval, coordinated deployment/rollback rehearsal. Merchant/test-mode approval, secure callbacks/webhooks, worker ownership, financial reconciliation procedures and payment release evidence remain additional requirements. No Paystack request, actual charge/refund, external email, new dependency, checkout UI, commit or push was performed.

## Changed files and next task

New backend files: `src/payments/payment.domain.ts`, `payment.schema.ts`, `provider-event.schema.ts`, `payment.repository.ts`, `payments.spec.ts`; `src/database/payment-indexes.ts`; `test/payment-fixture.ts`, `test/payments-persistence.e2e-spec.ts`.

Updated backend files: `src/appointments/appointment.schema.ts`, `appointment.domain.ts`, `appointments.spec.ts`, `src/database/core-indexes.ts`, `migrations.ts`, `migrations.spec.ts`, and the five existing appointment retaining suites. Updated documentation records Stage A acceptance, clarifications, implemented boundaries and this report. Package manifests, lockfile and environment example remain unchanged.

Stop at Phase 1 delivery. The next task requires a separate Phase 2 assignment after review of this report.
