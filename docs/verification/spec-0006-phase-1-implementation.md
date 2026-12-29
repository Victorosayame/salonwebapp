# SPEC 0006 Phase 1 implementation

Phase 1 supplies internal appointment and reservation persistence, lifecycle rules and additive migration support. Stage A and the ten booking policies are accepted. Public booking, availability, management workflows, payments, notifications and ratings remain later work.

## Persistence and invariants

The appointment schema stores tenant and participant references, ordered service and deposit snapshots, normalized contact, guest grant metadata, UTC service and occupied intervals, NGN integer totals, financial counters and event histories. Validation derives full timing using staff assignment durations and the larger adjacent buffer. It checks contiguous zero based sequence, price totals, resolved deposit totals, confirmation obligations and cancellation evidence. Snapshot edits through document saves are rejected. Future controlled staff reassignment must preserve prior values in history and explicitly replace assignment durations.

The domain defines the canonical state transitions, terminal states, deposit dependent initial state and manual no show after 15 minutes. Caller authorization must still prove assigned staff identity. The repository scopes reads and participant checks by business and requires a transaction for expired hold cleanup. This foundation supplies no public write routes and does not claim booking fence coverage yet.

Reservations require aligned UTC slots. HOLD requires proof metadata and an expiry with no appointment owner. BOOKED requires an appointment owner and no expiry. Cleanup filters both tenant and HOLD state and compares expiry with server time, including equality. TTL is eventual backup. Pending manual and deposit appointments remain BOOKED and identifiable by status. No successful payment is fabricated.

## Migration

The additive `0006-appointment-slot-indexes` manifest contains six appointment indexes and five reservation indexes. The appointment indexes cover unique reference, partial unique retry digest, staff schedule, status schedule, registered customer and guest phone. Reservations cover unique staff slot, group, appointment, expiry TTL and partial unique hold anchor. The expected baseline is 57 managed definitions and six migration records. Original manifests and checksums remain unchanged. A `schedule-baseline` verification scope retains the original 46 definition checkpoint.

Migration checksum is `542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407`. Freshly compiled original manifests match all five accepted checksums.

## Test implementations

* `backend/src/appointments/appointments.spec.ts` validates sequence timing, monetary and snapshot invariants, state restrictions, no show grace and reservation ownership.
* `backend/src/appointments/participant.spec.ts` verifies scoped participant rejection.
* `backend/src/database/migrations.spec.ts` retains the earlier checkpoints and verifies eleven additive definitions, six records and zero creations on replay.
* `backend/test/appointments-persistence.e2e-spec.ts` guards the exact authorized target, verifies the 46 definition baseline, applies and replays the migration, tests snapshot rejection and scoped reads, injected transaction rollback, duplicate reservation rejection and expired HOLD cleanup while preserving BOOKED rows. Cleanup deletes only rows with its generated fixture business id.
* Existing onboarding verification now expects 57 definitions and six records, preserving earlier checksum and ledger comparisons.

## Commands

Commands run from the root unless noted otherwise.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/database/migrations.spec.ts src/appointments/appointments.spec.ts src/appointments/participant.spec.ts
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
git diff --check
```

The live commands use existing dedicated credentials from the root environment file. They never use MONGODB_URI for persistence. From `backend` with AUTH_PERSISTENCE_TEST_DATABASE set to `salon_test_002` and AUTH_PERSISTENCE_REQUIRED set to `1`.

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointments-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointments-persistence.e2e-spec.ts test/auth-onboarding-persistence.e2e-spec.ts test/service-catalogue-persistence.e2e-spec.ts --testNamePattern 'retaining appointment|provisions only one owner|links and activates real staff|onboards a manager with TOTP|catalogue retaining'
```

## Defects and verification history

The first live setup timed out. A retry outside the sandbox reached Atlas and verified the 57 definition baseline and replay. The first live snapshot case attempted to save a changed price and correctly failed validation. Review added an explicit snapshot modification guard and changed the assertion to require rejection and an unchanged persisted value. The first full unit run passed 144 cases and failed one old migration expectation. That test now verifies the schedule checkpoint separately before testing the additive migration. Initial lint found inferred model fields lacking types. Explicit Mongoose model types replace them. Final review also added a deposit satisfaction guard for PENDING_PAYMENT to PENDING, with a regression assertion.

Offline HTTP regression passed 48 tests across eight suites. The first focused unit run passed six tests, and a subsequent run passed seven tests across the foundation and participant suites. The initial workspace TypeScript check and production builds passed. Final targeted reruns passed 11 tests across three suites. The final appointment Atlas run passed both cases. In the combined outside sandbox run, onboarding and catalogue passed five selected cases, seven unrelated cases were intentionally excluded by the accepted Phase 4 filter. Its appointment case used the earlier snapshot assertion and failed, then passed in the separate corrected rerun. The final root TypeScript check, backend and frontend ESLint, full production build and backend rebuild passed. No runtime frontend or browser flow was added. The obsolete sandboxed retaining process was stopped after repeated setup timeouts.

## Acceptance boundary and remaining work

Phase 1 covers the persistence and pure rule portions of AC-2, AC-3, AC-4, AC-6, AC-9, AC-11, AC-12, AC-13 and AC-20. It does not close any criterion requiring a complete booking workflow. Tenant participant checks supplement schema validation since MongoDB supplies no foreign keys. Trusted source resolution, real write fences, complete availability, hold token issuance and conversion, retry coordination, management resolution, protected lifecycle actions and rescheduling require later phases. No new dependency was added.

The four SPEC 0004 release gates remain open for trusted HTTPS and accessibility verification, live Resend delivery, audit retention approval and coordinated deployment and rollback rehearsal. No commit or push is performed.


## Verified final baseline

Atlas preflight and postflight on salon_test_002 verified 57 definitions and idempotent replay with zero creations. The first five ledger rows were retained unchanged, followed by 0006-appointment-slot-indexes. The six compiled checksums are recorded here.

| Migration | SHA 256 |
|---|---|
| 0001-core-indexes | 9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc |
| 0002-auth-indexes | e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870 |
| 0003-services-staff-schedules | 131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd |
| 0004-staff-profiles | 6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807 |
| 0005-staff-schedules | b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4 |
| 0006-appointment-slot-indexes | 542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407 |

Changed application files are the appointment and reservation schemas, domain and repository, two appointment unit suites, the index manager, migration runner and migration unit suite. Test additions include the shared fictional appointment fixture and retaining suite. The onboarding retaining assertions now expect the additive baseline. Documentation includes the canonical spec, readiness report, architecture contracts and this implementation report.
