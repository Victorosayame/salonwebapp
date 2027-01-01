# SPEC 0007 Phase 2A implementation and verification

Status: Phase 2A development complete and verified with simulated provider responses. External Phase 2B verification is pending. Phase 1 remains the accepted baseline. The developer separately assigned Phase 2A and approved immutable `payments.depositSnapshot.selection` with values `REQUIRED` and `INCLUDE_OPTIONAL`. Legacy records retain nullable selection and conservative reconciliation. No additional schema, index, migration, dependency or backfill is introduced.

## Implemented scope and decisions

The provider port separates hosted deposit initialization from authoritative transaction verification. The Paystack adapter uses Node 24 fetch against a fixed API host, bounded response bodies, a five second timeout and no redirects. Unsigned 64 bit transaction identifiers remain exact decimal strings. Transport failures and ambiguous responses remain unknown and never trigger another initialization submission.

A deployment binds one configured business, merchant label and TEST or LIVE mode. Initialization requires a current appointment grant or owned customer context, existing appointment email, eligible appointment state and an idempotency key. The server derives integer NGN amounts from immutable appointment service and deposit snapshots. Client amounts and ownership fields are rejected. `REQUIRED` covers the remaining required deposit; `INCLUDE_OPTIONAL` adds optional snapshot deposits, always capped by outstanding balance. Zero amount causes no provider call. Optional deposits retain existing confirmation behaviour. No online balance or full payment route is exposed.

The transaction creates a server generated reference and durable submission lease before provider I/O. Replay reads the original intent, including ambiguous outcomes. A unique active attempt protects competing keys. Provider calls occur outside retryable transactions. Status reads return protected financial projections without calling the provider or exposing transaction references. Both guest origin and cookie CSRF rules apply to initialization. Dedicated initialization and status limits use the existing limiter.

Webhook admission captures original JSON bytes before normal parsing, rejects compressed or oversized requests, validates timestamped HMAC SHA512 signatures within five minutes, supports configured key rotation and never downgrades to the legacy header. Minimal semantic receipts commit before a successful acknowledgement. Duplicate receipts share the existing unique deduplication index. Unknown references and deferred event types remain quarantined. Receipt admission alone credits nothing. Implementation follows [Paystack webhooks](https://paystack.com/docs/payments/webhooks/), [transactions](https://paystack.com/docs/api/transaction/) and [verification](https://paystack.com/docs/payments/verify-payments/).

Verification binds the server reference, transaction ID, actual success, expected amount, NGN currency, mode, merchant configuration and plausible provider paid time. Financial evidence, counters, historical satisfaction, stable lifecycle events and eligible appointment promotion share one MongoDB transaction. Serving user and membership, schedule, assignments, catalogue status and owned reservations are revalidated before promotion. Manual confirmation becomes `PENDING`; automatic confirmation becomes `CONFIRMED`. Cancelled appointments are never resurrected. Late, duplicate and excess verified money remains permanent financial evidence marked for review. Refund execution is deferred.

New required deposit bookings receive `min(createdAt + 15 minutes, startAt)`. Rescheduling can shorten a deadline and never extend it. Legacy appointments without deadlines remain for explicit resolution. Expiry uses a separate lease and verifies unresolved intents before any release. Unknown outcomes preserve appointment owned reservations with retries after 1, 5, 15 and 30 minutes, then operator review. A known unpaid expiry atomically records cancellation and deletes only that appointment's BOOKED reservations. Five minute holds retain their separate existing lifecycle.

The dedicated `start:payments-worker` process uses the same Nest application context and opens no HTTP listener. API replicas do not start payment polling. The bounded worker claims durable receipts, resumes abandoned payment operations and reconciles due deposits. It defaults to disabled, avoids overlapping local batches, supports lease recovery and waits for its in flight batch on shutdown. Logs contain sanitized event codes. Lifecycle events retain stable IDs for the Phase 5 notification outbox handoff, without delivering email or claiming an outbox is implemented.

## Database preservation

The approved selection field is nested immutable payment evidence. New online intents require it; existing nullable records are not inferred or backfilled. It needs no index or migration. All 69 managed definitions and all seven migration records and checksums must match preflight and postflight in retaining tests. Migration source and manifests are unchanged. The six earlier digests and migration 0007 digest remain as recorded in the [Phase 1 report](spec-0007-phase-1-implementation.md).

Tests use only `salon_test_002`, require its dedicated URI to differ from `MONGODB_URI`, disable automatic collection and index creation, verify the target before fixtures, and remove only their business and user fixtures. No database reset or destructive collection operation is used.

## Acceptance coverage

| Assigned requirement | Implementation and evidence |
| --- | --- |
| Provider port and adapter, configuration, TEST/LIVE binding | Provider boundary units; adapter request and response validation; disabled defaults and sanitized configuration errors |
| Hosted deposit, immutable integer amounts and email | Retaining initialization, zero required amount, optional deposit, immutable intent snapshot and missing email cases; HTTP rejects client amount, currency and business fields |
| Idempotency, concurrency and ambiguous initialization | Retaining same key replay, competing keys, durable intent and timeout recovery without repeated submission |
| Guest and existing customer ownership | Existing appointment proof verifier and current user/membership checks; retaining missing, revoked and foreign business grant rejection; HTTP origin and cookie CSRF checks |
| Raw timestamped webhook, rotation, dedup and durable acknowledgement | Exact bytes and signature units; shared parser HTTP tests; retaining concurrent receipt dedup before independent verification |
| Authoritative financial evidence and atomic promotion | Retaining mismatched reference, currency, amount, mode and time; automatic and manual confirmation; duplicate success credit once; distinct duplicate and excess money review |
| Safe deadline and uncertainty | Retaining exact deadline, optional absence, provider outage retries, owned reservation release and legacy nullable deadline; reschedule cap in existing controlled writer |
| Cancellation, expiry and rollback | Retaining forced provider barriers against cancellation and expiry; injected failure after transactional financial writes; no cancelled appointment resurrection |
| Existing appointment and authentication behaviour | Existing unit and HTTP suites, Phase 1 payment persistence and connected retaining appointment/authentication journeys |
| Database and scope preservation | Retaining preflight and postflight verify 69 definitions and seven unchanged records; no new migration or dependency; provider requests and emails absent |

## Verification evidence

Completed checks:

| Command or check | Actual result |
| --- | --- |
| `npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=60000` | 230 passed across 33 suites, including dedicated worker shutdown and non overlap coverage. The reported elapsed time includes the long suspended session and is not a performance measurement. |
| Offline HTTP, eleven explicit suite paths | 82 unique tests passed across completed runs. The combined run passed 81 and timed out one existing five second authentication test; its two case suite then passed with `--testTimeout=60000`. All eleven new payment HTTP cases passed. |
| Initial retaining Phase 2A suite | 21 passed with complete own fixture cleanup and unchanged 69 index and seven record postflight. |
| Phase 1 retaining payment regression | Final clean rerun: 16 passed, including unchanged indexes and migration postflight. |
| Final Phase 2A retaining scenarios | 23 unique cases passed across the later run and targeted rerun. The later run passed 20 and failed three during the pause/network interruption; the exact three case rerun passed with complete own fixture cleanup and matching postflight. |
| Connected retaining appointment/authentication journeys | Four unique cases passed: three in the combined run and the discovery, reassignment and completion journey in its clean targeted rerun, with complete fixture cleanup and postflight. |
| Root `npm.cmd run typecheck` and direct frontend TypeScript | Passed after fixing the nullable legacy reference boundary. |
| Backend and frontend production builds, frontend lint | Passed. The dedicated worker JavaScript artifact exists. |
| Final backend lint | Passed with `npm.cmd run lint --workspace=salon-api -- --no-fix` after scoped formatting and explicit type corrections. |
| Local documentation links | 102 relative file targets passed; no missing files. |
| Final read only Atlas audit | `created: 0`, `verified: 69`, seven migration records, zero payment fixtures and zero receipt fixtures. |
| Source preservation | Index manifests, migration source and dependency lockfile match HEAD. `git diff --check` passed. |

The initial focused provider and payment domain check passed 49 cases. Early HTTP fixture failures used a malformed session cookie instead of the existing selector and verifier credential format; the fixture now uses `createOpaqueToken`. An exploratory command also named two nonexistent suite paths; the subsequent explicit list uses the actual repository suites. No passing result is claimed for those attempts.

A later combined retaining run encountered a test timeout and intermittent `EACCES` database connections around a tool runtime replacement. Its old refund fixture also aged beyond the ten minute recent authentication limit during the extended session. The fixture now renews only its own authentication and MFA timestamps before each case, preserving the production security window and the explicit stale proof rejection case. The clean sixteen case Phase 1 rerun passed. Three interrupted Phase 2A cases also passed their targeted rerun. The connected journey also passed its targeted rerun. All 43 unique retaining cases now have passing evidence across the completed runs. The interrupted combined command reported 35 passing and eight failing cases; it remains recorded as failed and is not relabelled as a wholly passing run.

## Reproducible commands

From the repository root, final routine gates were:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=60000
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --runTestsByPath test/app.e2e-spec.ts test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/availability.e2e-spec.ts test/booking.e2e-spec.ts test/appointment-management.e2e-spec.ts test/public-business.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/payments.e2e-spec.ts
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts
```

The retaining commands use the existing guarded test target. From `backend`, set `AUTH_PERSISTENCE_TEST_DATABASE=salon_test_002`, `AUTH_PERSISTENCE_REQUIRED=1` and `NODE_ENV=test`, then run:

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/payments-integration-persistence.e2e-spec.ts test/payments-persistence.e2e-spec.ts test/appointment-integration-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/payments-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=120000 --runTestsByPath test/payments-integration-persistence.e2e-spec.ts --testNamePattern='distinct duplicate|legacy nullable selection|requires email'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-integration-persistence.e2e-spec.ts --testNamePattern='connects discovery'
```

The larger test budgets accommodate the environment without changing provider timeouts, database transaction limits, assertions or production authentication limits. Every provider response in these commands is simulated.

## Corrected implementation defects

The initial promotion call passed its boolean to the history event helper. Type checking caught it and the flag now reaches the appointment counter helper. Provider port exceptions are converted to unknown outcomes, preventing accidental definitive failure classification. Late success retains its reason even when money is also excessive, so late evidence cannot set historical deposit satisfaction or suppress required expiry handling. Transaction IDs already attached to another charge are quarantined before a second financial effect. Explicit raw collection result types and a nullable reference guard remove unsafe inferred values at the driver boundary.

Expiry stops adding provider work after a thirty second processing budget and preserves uncertainty for the remaining attempts. This leaves room to finish the transaction under its sixty second appointment lease. The dedicated worker is started through its own application context, preserving approved process separation from API replicas.

## Changed files

New backend files are `src/payments/payment.config.ts`, `payment.provider.ts`, `paystack.provider.ts`, `paystack.provider.spec.ts`, `payments.service.ts`, `payments.controller.ts`, `payments.module.ts`, `payments.worker.ts`, `payments-worker.main.ts`, `payments.worker.spec.ts`, `test/payments.e2e-spec.ts` and `test/payments-integration-persistence.e2e-spec.ts`.

Updated backend files are the root module, validated environment, shared HTTP setup, rate policies, payment schema and repository, payment unit and fixture data, booking creation and appointment rescheduling. `.env.example` contains disabled payment settings and placeholders. The backend manifest adds the dedicated worker start script. Dependencies and the lockfile are unchanged. Documentation records this increment and the separate Phase 2B handoff.

## Remaining verification and boundaries

No external Paystack request, real transaction, refund execution, production credential, external email, rating, full checkout frontend, commit or push is part of Phase 2A. The default disabled switches are unchanged in local configuration. A [separate Phase 2B checklist](spec-0007-phase-2b-checklist.md) specifies configuration, dashboard setup, callback and webhook URLs, commands, credential handling and required evidence. External TEST verification remains outstanding. All existing production gates remain open, including Phase 5 transactional outbox integration before financial production cutover.
