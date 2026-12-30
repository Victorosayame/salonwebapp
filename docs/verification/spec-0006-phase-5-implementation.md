# SPEC 0006 Phase 5 integration and concurrency verification

**Status:** Phase 5 integration and concurrency verification complete for development review. Phases 1 through 4 are accepted. Phase 6 final acceptance and production release remain pending.

**Baseline:** `3088cb0`, clean working tree at the start of Phase 5. This phase adds connected API journeys and missing race evidence, and corrects the current permission checks for lifecycle replay, including manager only reschedule overrides. It introduces no feature, schema, index, migration, dependency, payment provider, rating, notification implementation or frontend.

## Evidence reviewed and reused

The governing contract is [SPEC 0006](../specs/0006-appointment-engine-slot-reservations.md), with the [readiness decisions](spec-0006-readiness.md). The [Phase 1 report](spec-0006-phase-1-implementation.md) establishes persistence, lifecycle invariants and the eleven additive index definitions. [Phase 2](spec-0006-phase-2-implementation.md) supplies availability, complete ordered timing and safe public projections. [Phase 3](spec-0006-phase-3-implementation.md) supplies acquisition, holds, grants, rollback, expiry and authoritative writer orderings. [Phase 4](spec-0006-phase-4-implementation.md) supplies management, lifecycle histories, historical serving participants and rescheduling.

The accepted Phase 4 evidence includes 60 retaining cases across four suites, later focused confirmation and completion cases, 178 unit cases and all 81 HTTP cases across full and focused runs. Those accepted results are reused where their code and transaction boundaries are unchanged. This phase does not rerun the entire expensive Atlas matrix to increase counts. New tests address specific gaps, and failed files are rerun after diagnosis.

The [SPEC 0005 fencing handoff](spec-0005-final-acceptance.md#spec-0006-implementation-handoff), [SPEC 0003 acceptance](spec-0003.md) and [SPEC 0004 acceptance](spec-0004-final-acceptance.md) remain authoritative for catalogue, tenant relationships, session authentication and the four production gates.

## Connected journey coverage

`backend/test/appointment-integration-persistence.e2e-spec.ts` assembles the actual AuthModule, StaffModule, SchedulingModule, AvailabilityModule and BookingModule through the production HTTP setup. Session authentication, CSRF verification, rate admission, repositories, domain calculations and MongoDB transactions are real. No booking, authorization or rate service is replaced with a success stub.

The fixture seeds validated, preauthenticated opaque sessions and encrypted active TOTP records. Password sign in and TOTP issuance are accepted SPEC 0004 evidence, not reimplemented or claimed as newly tested here. Secrets are fixture only and in memory. The management clock seam advances appointment time without changing database or authentication clocks. Catalogue and professional changes in the final journey use their protected HTTP endpoints.

| Journey | Evidence |
|---|---|
| Public service and professional discovery | GET public/services and public/staff return the fixture's actual scoped stable ids. |
| Specific and ANY availability | Both public queries evaluate the same ordered sequence. ANY selects stable professional zero with two 30 minute services; specific professional one resolves two 45 minute services. |
| Ordered multiple services and buffers | Reversed service identifiers retain their original order through availability, hold and conversion. The first before buffer contributes occupied capacity. |
| Temporary reservation creation | A real public hold stores the complete group and returns the actual professional, expiry and signed proof. |
| Verification and conversion | A tampered hold proof is denied. The valid original group converts atomically, and a matching create retry returns the same appointment. |
| Guest access | Reference alone is denied. A signed grant returns only the safe appointment view, with no customer contact or internal history. Revoked versions are hidden by the existing 404 privacy contract. |
| Staff assistance | OWNER creates a WALK_IN appointment through the protected route; ordinary STAFF cannot create through the desk channel. STAFF entered source parity also reuses accepted Phase 3 evidence. |
| Manual and automatic confirmation | Manual guest booking is explicitly confirmed by OWNER. Assisted booking under automatic configuration starts CONFIRMED. |
| Pending deposit handling | REQUIRED creates PENDING_PAYMENT. Confirmation is denied, explicit deposit cancellation releases owned keys, and financial counters remain zero. |
| Cancellation | Protected CSRF and role checks precede cancellation. Owned reservations disappear, and the appointment and immutable evidence remain. |
| Atomic rescheduling | The same appointment moves to a different eligible professional. Durations and assignment identity refresh, while price, service order, buffers and applicable deposit policy remain historical. |
| Completion and no show | Assigned STAFF starts service. A different MANAGER completes it, recording the serving professional separately. Manual no show is denied just before grace and allowed at exactly 15 minutes. Capacity is retained. |
| Historical participants | The old display name survives later profile edits. Completion stores final profile, global user and membership ids, with the different recording actor. No guest user or membership is created. |

The final permission journey additionally changes a real membership through the established scoped MembershipRepository and AuthorizationInvalidation transaction contract, verifies that the old session is revoked, seeds a fresh session against the new authorization history, and verifies that assigned STAFF can read the appointment but cannot replay the former manager's cancellation. It preserves the deferred generic STAFF activation guard and does not introduce a general membership administration endpoint. All security transaction writes, history and audit work use one application MongoClient and session.

## Transaction and fencing review

Acquisition and rescheduling still take business, sorted global user, sorted membership and schedule writes in the approved order. All source and availability decisions use the same transaction session. The business write orders price, category, profile, assignment and schedule changes. The independent global user write is necessary for staff account changes that touch no tenant document. Internal schedule fences do not change client ETags.

The lifecycle compare and swap still matches tenant, appointment id, previous state and eventVersion. Cancellation releases only owned BOOKED rows. Rescheduling retains common keys, acquires additions and releases obsolete owned keys in one transaction. Completion and no show preserve the original capacity. Stable event ids prevent repeated effects. The Phase 5 source correction changes only which currently authorized actors may receive an operation replay, including recovery after an uncertain result.

### Concurrency matrix

| Race | Ordering evidence | Outcome contract |
|---|---|---|
| Booking versus overlapping booking | Reuse Phase 3 simultaneous specific and ANY tests and unique key evidence. Swapping anonymous identical contenders is observationally equivalent. | One owner of each key, adjacent controls succeed. |
| Booking versus business closure | Reuse booking-first and edit-first schedule cases in booking-persistence and both real scheduling writer orderings from Phase 4 management. | Booking reads the new closure or incompatible calendar editing returns 409. |
| Booking versus staff schedule modification | Reuse both staffSchedule orderings in the accepted Phase 3 matrix. | Current working windows or refusal, no stale reservation. |
| Booking versus duration changes | Reuse both duration orderings. | Edit first produces the fresh duration; booking first retains its original snapshot. |
| Booking versus assignment removal | New `fences assignment changes` pair in booking-persistence. | Earlier booking survives a later assignment change; earlier removal prevents new booking. |
| Booking versus price changes | Reuse both price orderings. | Fresh price or preserved original, with integer NGN snapshots. |
| Booking versus category changes | New `fences category changes` pair uses a permitted category name edit and verifies snapshot provenance in both orders. | Fresh category name or unchanged historical category snapshot. Inactive category denial is accepted Phase 2 evidence. |
| Booking versus membership suspension | Reuse both membership orderings with authoritative membership writes. | Immediate suspension, preserved existing visit, no stale new booking. |
| Booking versus global account suspension | New literal userSuspension pair uses UserRepository with no business write for that editor. The test explicitly checks persisted SUSPENDED status in both orders. Accepted DEACTIVATED cases remain separate evidence. | The global account fence orders eligibility independently of tenant writes. |
| Hold expiration versus conversion | Reuse the two accepted conditional ownership write orderings, including equality and MongoDB time. | Conditional conversion wins before expiry, or expired ownership cannot convert. |
| Expired reclamation versus new reservation | New forced hold-first and booking-first takeover cases. Both physical replacement and a possible earlier TTL deletion use the same barrier. | Exactly one fresh group; a stale release cannot delete it. TTL is not the decision authority. |
| Cancellation versus confirmation | New forced first-request and second-request winners. | One lifecycle event, one stale 409, capacity agrees with the final state. |
| Cancellation versus rescheduling | New forced winners in both directions. | One atomic result and no partially moved reservation set. |
| Concurrent rescheduling | New two-reschedules pair forces each different target to win. | One chosen target, one stale 409, one eventVersion increment. |
| Duplicate completion | Reuse accepted Phase 4 simultaneous identical completion evidence and the final role journey. Identical actor, version and input are equivalent under either arrival order. | One completion event with the actual serving participants. |

Lifecycle barriers pause the first request at the final appointment write after its fences and slot effects, then pause the competing transaction after it reads the old appointment. Both transactions are active before the first is released. Assertions require APPOINTMENT_VERSION_CONFLICT for the loser, rather than merely accepting an arbitrary rejection.

Category deactivation itself retains SPEC 0005's CATEGORY_HAS_ACTIVE_SERVICES guard. It is not bypassed to create an impossible editor race. Accepted inactive category tests and the new permitted category edit tests cover their separate contracts. The edit-first low level setup in the established acquisition matrix proves the authoritative writer contract; it is not a claim that a new administrative endpoint exists.

## Authorization, privacy and historical integrity

OWNER and MANAGER retain their approved management actions. Assigned STAFF retain read, start and completion only. The new permission regression verifies an important distinction: appointment read access does not grant permission to replay an old administrative action. Both normal replay lookup and commit recovery now enforce the current operation permission, including manager authority for a replayed notice override. Ordinary receptionist rescheduling permission does not restore a previous manager exception. No role gains privileges.

Real HTTP checks cover foreign tenant sessions, an unrelated STAFF assignment, missing CSRF, purpose and version bound guest proof, and the actual MongoDB rate store. The rate case admits one temporary hold, receives 429 with Retry-After on the next request, and checks that no booking mutation followed the refusal. Each run uses a fixture specific rate HMAC key and removes only the bucket digests it observed.

Logger canaries check that customer name, phone, hold proof, guest proof and private idempotency keys do not appear in controlled transaction logs. Public views omit contact, internal history, grant metadata and replay digests. Persisted appointments contain no plaintext session or guest credential. Active session and membership checks remain authoritative; historical completion ids do not authenticate anyone.

The connected lifecycle preserves original ordered service identities, price, buffers and deposit policy through catalogue edits and reassignment. Only the approved current duration and assignment snapshots change with the selected professional, with prior values retained in scheduleHistory. Completion attributes service to the final professional and their user and membership, and records the manager as actor. Legacy absent evidence remains absent and cannot prove rating eligibility.

## Acceptance criteria mapping

| Criteria | Evidence and boundary |
|---|---|
| AC-1 | Connected guest and assisted HTTP journeys, accepted STAFF source and registered ownership service evidence. A customer only sign in release remains outside current authentication scope. |
| AC-2, AC-3 | Connected ordered service and reassignment journey, accepted schema and complete timing tests. |
| AC-4, AC-5, AC-6 | Unique index baseline, accepted create races and rollback, new takeover and lifecycle orderings. |
| AC-7, AC-8 | Accepted injected rollback and own overlap tests, new competing cancellation and reschedule orderings and connected cancellation. |
| AC-9 | Accepted expiration and conditional conversion orderings, new reclamation races. |
| AC-10, AC-16 | Connected matching create replay, accepted key reuse and grant rotation/revocation cases, new current permission regression. |
| AC-11, AC-12 | Current role/state unit matrix, real protected lifecycle journeys, deposit refusal, exact no show boundary and accepted exceptional notice cases. |
| AC-13, AC-14 | Real tenant and assigned staff guards, CSRF, revoked grants and public projections; accepted foreign service and staff reservation cases. |
| AC-15 | Accepted closure and staff schedule orderings, new category, assignment and literal global suspension coverage. |
| AC-17, AC-18 | Connected tampered proof denial and conversion, accepted held intent, changed terms, fragment and competing idempotency key cases. |
| AC-19, AC-20 | Connected specific and ANY durations, deterministic actual staff selection and reassignment preserving financial terms. |

## Exact implementations and commands

| File | Change |
|---|---|
| backend/test/appointment-integration-persistence.e2e-spec.ts | New connected module and HTTP journeys, real session consumption, CSRF, rate store, history and role revocation integration. |
| backend/test/appointment-management-persistence.e2e-spec.ts | Six forced lifecycle orderings and two current permission replay regressions for status and manager only reschedule overrides. |
| backend/test/booking-persistence.e2e-spec.ts | Assignment and category pairs, literal global suspension pair and expired takeover pair. Existing accepted tests remain intact. |
| backend/src/appointments/appointment-management.service.ts | Shared current operation permission check before both replay paths. No persistence shape change. |

From the root in PowerShell on the existing Node 24 runtime:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/appointments/appointment-management.spec.ts src/appointments/appointments.spec.ts src/appointments/booking.spec.ts src/appointments/availability.spec.ts src/core/transaction.spec.ts
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/booking.e2e-spec.ts test/appointment-management.e2e-spec.ts test/availability.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run typecheck --workspace=salon-api
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
npx.cmd prettier --check backend/src/appointments/appointment-management.service.ts backend/test/appointment-management-persistence.e2e-spec.ts backend/test/booking-persistence.e2e-spec.ts backend/test/appointment-integration-persistence.e2e-spec.ts
git diff --check
```

From backend, with AUTH_PERSISTENCE_TEST_DATABASE set to salon_test_002 and AUTH_PERSISTENCE_REQUIRED set to 1. Existing dedicated credentials are loaded only through the ignored root environment file. Every harness rejects the ordinary application URI and any other database name.

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts --testNamePattern 'Phase 5'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts --testNamePattern 'Phase 5 denies manager override'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts --testNamePattern 'Phase 5 denies'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts test/booking-persistence.e2e-spec.ts test/appointment-integration-persistence.e2e-spec.ts --testNamePattern 'Phase 5|fences (assignment|category) changes'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-integration-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/booking-persistence.e2e-spec.ts --testNamePattern 'Phase 5 gives expired|fences userSuspension changes'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/booking-persistence.e2e-spec.ts --testNamePattern 'fences userSuspension changes'
```

## Actual results and defects

The initial seven selected management cases passed six forced orderings and exposed one real replay authorization defect. A previously authorized manager retained read access after losing management permission and could receive a successful confirmation replay. No additional state mutation occurred, but the operation should have been denied. The shared permission check now runs before ordinary event replay and before recovery replay after an uncertain result. Final review also reproduced the same root cause for a manager notice override after reduction to receptionist desk permissions (the new regression initially failed in 63.104 seconds). The shared check now requires current manager authority for that override even though the actor may still reschedule normally. The corrected case passed in the subsequent focused run, without changing the denied expectation or granting privileges.

The first combined new coverage run passed 15 selected cases and failed one connected privacy assertion, with 55 established cases intentionally filtered out. It completed retaining cleanup. The new test incorrectly expected 401 for a valid signed grant with a revoked stored version. Existing lookup intentionally returns masked 404 BOOKING_NOT_FOUND for that mismatch. The assertion was corrected to the established contract; the application privacy behavior was preserved.

All 20 distinct new retaining cases have passing evidence across focused executions: eight management cases, eight acquisition and editor races, and four connected HTTP journeys. Repeated runs are not added to the distinct case total. The final two replay permission regressions passed in 83.489 seconds, with 27 accepted or already verified cases intentionally filtered out. This includes the additional manager override replay case found during final review. The accepted larger matrices were reused. A separate four case run passed both takeover cases and the suspension pair in 90.495 seconds. The tightened literal suspension pair then passed both cases in 47.154 seconds, with 40 established cases intentionally filtered out and explicit persisted SUSPENDED assertions.

The strengthened four journey run passed its first three cases, including protected catalogue and staff mutations, in a run of 232.363 seconds. Its remaining test setup initially attempted generic STAFF activation, which is deliberately deferred. The setup was changed to the existing scoped security writer contract, retaining the original authorization assertions. A subsequent setup attempt mixed fixture and application MongoClient sessions and was rejected before commit; that fixture transaction was corrected to use only the application client. The final isolated role journey passed in 79.033 seconds, with the other three already passing journeys intentionally filtered out. These were test arrangement corrections, not new authorization features or weakened assertions.

The initial focused unit run passed 40 cases across five suites in 16.365 seconds. Full backend unit regression passed 178 cases across 30 suites in 97.405 seconds. The focused offline HTTP regression passed 33 cases across three suites in 21.552 seconds. Root TypeScript, backend and frontend ESLint, the full production build and final backend type checking passed. Final source formatting and git diff checks passed. The closing root TypeScript, backend ESLint and backend production rebuild passed after the manager override correction. Final documentation checks passed for 89 local links across seven updated documents, and report evidence consistency and git diff checks passed. The closing focused unit rerun passed all 40 cases in 85.187 seconds after the manager override correction.

Automatic approval review initially failed because of a usage limit, and the Atlas command did not execute. After the developer instructed continuation, the same reviewed command ran successfully. No approval check was bypassed. Initial fixture TypeScript and ESLint diagnostics concerned enum typing, callback receiver binding and formatting; they were corrected without weakening checks.

## Database safety

No migration or index deployment is required. Both appointment schemas, all manifest and migration source files, package manifests and the lockfile compare unchanged against the accepted baseline. Fresh compiled hashes for all six manifests match the values in the accepted Phase 4 report. All new runs verify the existing 57 definitions and compare the same six complete migration records and checksums before and after fixture cleanup. Only generated fixture businesses, users, appointments, reservations, session and factor records, and observed fixture specific rate bucket digests are removed. Collections, indexes and the migration ledger are retained. No development or production database is authorized or accessed.

The read only source and checksum commands were:

```powershell
git diff --exit-code -- backend/src/appointments/appointment.schema.ts backend/src/appointments/reservation.schema.ts backend/src/database/core-indexes.ts backend/src/database/migrations.ts package.json package-lock.json backend/package.json frontend/package.json
node -r reflect-metadata -e "const m=require('./backend/dist/database/core-indexes');const h=require('node:crypto');for(const k of ['coreIndexManifest','authIndexManifest','spec0005IndexManifest','staffIndexManifest','scheduleIndexManifest','appointmentIndexManifest'])console.log(k,h.createHash('sha256').update(JSON.stringify(m[k]())).digest('hex'))"
```

The connected journey uses one fixture connection and one application module connection, both explicitly checked as salon_test_002. This lets the actual assembled modules consume the same persisted fixture records. The application connection is closed through the Nest app, and the fixture connection is closed separately. No signing keys or authentication credentials were written to local environment files or documentation.

## Unverified requirements and SPEC 0007 handoff

This verifies backend integration over real HTTP, not a full public booking interface or administrative dashboard. Browser booking and management journeys are not newly claimed. Current directory bookingEligible flags retain their accepted placeholder behavior; the availability endpoint remains authoritative for advisory start calculation. A future interface must resolve that display contract in its own scope.

Customer only sign in has no release contract in the accepted authentication API. Registered customer ownership has accepted service level evidence, but a new customer account HTTP release is not claimed or enabled here. Guest booking remains fully available without creating an account. General protected business and membership administration and business deactivation retain their SPEC 0003 boundaries.

SPEC 0007 must supply verified payment evidence, paymentVersion comparisons, atomic deposit transitions, refund rules, notification event consumption and any rating persistence. Both rating directions must use the same tenant, completed appointment and final serving participant evidence, with current authorization and valid guest or customer proof. The completion actor may be a manager and is not the rated professional. Missing legacy participant evidence must fail verified relationship checks safely. No rating, payment provider or notification implementation was added.

The four SPEC 0004 production gates remain open: trusted HTTPS browser and assistive technology verification, live Resend delivery, audit retention approval, and coordinated deployment and rollback rehearsal. Signing key configuration, retained verification keys, 57 indexes and transaction readiness remain operational requirements. These tests are not production load testing or release approval.

## Phase 6 acceptance requirements

Phase 6 should review the final SPEC 0006 acceptance mapping and accumulated evidence, resolve explicitly scoped remaining interface or optional account obligations, and distinguish development acceptance from the existing production gates. It must confirm the final database baseline, operational signing and rotation configuration, safe deployment and rollback dependencies and the SPEC 0007 participant and payment boundaries. No later phase or numbered specification is started automatically.

No dependency, schema, migration, payment provider, rating, notification or frontend change was introduced. Documentation changes include README.md, docs/README.md, the canonical SPEC 0006, readiness report, API contracts, security architecture and this report. No files were removed. No commit or push was performed.
