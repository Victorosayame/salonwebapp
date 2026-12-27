# SPEC 0004 Phase 4 implementation and verification

**Date:** 2026-12-07  
**Scope:** Password recovery and authenticated password changes. See the [accepted Phase 4 specification](../specs/0004-phase-4-password-recovery-and-changes.md) and [verification plan](spec-0004-phase-4-readiness.md).

Phase 4 backend implementation and the requested automated gates passed. The feature is tracked in SPEC 0004. Production recovery is still gated on sender and browser delivery checks.

## Implementation

| Area | Implementation |
|---|---|
| HTTP | Four JSON POST endpoints under `/api/v1/auth`. The public routes implement the generic recovery response and optional explicit proof verification. Signed in change checks the existing session, Origin and CSRF and clears both auth cookies after the commit. |
| Proof and transactions | Reuse the existing selector and verifier format, Argon2id, user document write lock and reset slot. Reset persists the verified email and verification timestamp snapshots against the global user. Verify leaves proof state intact. Reset and change revoke sessions and outstanding proofs across businesses within their password write transaction. Change fences current authorization rows and consumes a fresh TOTP step when required. |
| Rate limiting | Reuse MongoDB counters. The two reset proof routes share budgets. The case sensitive selector is represented as hex before the limiter normalizes its subject. Application admission precedes credential work. |
| Mail and audit | The existing DI token is now an abstract auth mail port. The Resend adapter uses Node's built in HTTPS transport. Password messages use bounded post-commit delivery, a safe idempotency key and sanitized audit events. The mutation success event is part of its transaction. |
| Persistence | Two fields on new documents in the existing reset collection. No new package, collection, index, migration or backfill. |

The production switch `AUTH_PASSWORD_RECOVERY_ENABLED` defaults to `false` and requires the configured Resend adapter to enable it in production. The recovery response floor uses `AUTH_PASSWORD_RECOVERY_RESPONSE_MS`, with a default of 1,800 ms. The first retaining sample showed eligible requests at 1,356–1,552 ms and absent requests at 824–852 ms, including the shared admission overhead. That sample motivated raising the initial 350 ms floor. A follow-up sample measured 2,224–2,269 ms for eligible requests and 2,266–2,472 ms for absent requests. These are small diagnostic samples. The floor cannot eliminate timing differences when eligible transaction latency exceeds it.

## Verification commands

Run from the repository root:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-password.e2e-spec.ts test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
git diff --check
```

The retaining tests ran from `backend/` against the explicitly authorized `salon_test_002` target. The commands load the dedicated test URI from the ignored root environment. They do not use the application URI to connect.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-password-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-password-persistence.e2e-spec.ts
```

## Results

| Gate | Observed result |
|---|---|
| Backend unit tests | Passed 99 tests in 20 suites. |
| Offline HTTP | Passed 36 tests in six suites, including all four Phase 4 routes. |
| Retaining Atlas suite and existing auth regressions | Passed 16 tests in three suites on the network-enabled run. |
| Final Phase 4 retaining rerun | Passed all eight Phase 4 tests, including the authorization rechecks and timing sample, after the response floor change. The initial combined run included six Phase 4 cases, so its count overlaps this rerun. |
| Phase 3 retaining regression | Passed four tests on the network-enabled run. |
| Typecheck and ESLint | Both workspace checks passed. |
| Production builds | Next.js and NestJS passed using the root build command. A separate NestJS build also passed. |
| Documentation and Git | Passed `git diff --check` and checked 50 local links, four endpoint contracts and all 15 acceptance mappings. Package and migration definitions matched HEAD. |

The initial retaining runs timed out in setup while resolving the Atlas SRV record. A network-enabled DNS check returned three members and a guarded read-only ping succeeded on `salon_test_002`. The passing retaining runs used the authorized network path. Initial local failures were corrected in the test harness and linted code before rerunning the gates.

## Runtime evidence

| Criteria | Exercised behavior |
|---|---|
| P4-1, P4-12 | Exact generic `202` across account eligibility and simulated delivery failure, delayed transport independence, same selector budget on the two proof endpoints, malformed proof network admission, numeric retry header and failed store response. |
| P4-2 through P4-5 | Redacted delivery data, issued reset snapshots and expiry, stale slot rotation, repeated `204` verification with unchanged MongoDB proof, scanner style GET and HEAD causing no credential operation, and stale email verification rejection. |
| P4-6 through P4-8 | Existing local policy and reuse denial, injected rollback leaves proof, prior hash and sessions usable, concurrent reset consumes once, cross-business revocation leaves unrelated sessions and TOTP intact, and fresh login still requires TOTP. |
| P4-9 through P4-11 | Session, Origin, CSRF and TOTP checks, current and other session revocation, reset versus change and TOTP completion races, and denial after live user, membership, business or session state changes. Phase 3's existing invitation and TOTP suite passed separately. |
| P4-13, P4-14 | Config validation, mocked Resend HTTPS requests and retry classification, post-commit notices, sanitized delivery failure, response stability, and atomic success event. |
| P4-15 | The retaining harness verified 39 exact index definitions and two migration checksums before fixtures and compared the full ledger after run owned cleanup. Compiled manifests reproduced the recorded core and auth SHA-256 values. |

## Production dependencies

1. Configure the verified Resend sender domain, restricted sending key, sender address and matching HTTPS frontend origin. Disable message tracking on the auth sending domain. Run inbox delivery smoke checks against representative recipient domains.
2. Deploy the frontend reset landing page and verify that a link preview or automatic page load makes no proof request. Verify that the password change client clears its in-memory CSRF value after `204`.
3. Calibrate the response floor with representative production database and ingress timings. Confirm the 180 day audit retention policy and monitor failed security notices.

This phase adds no durable mail queue. If the process exits after commit, an undelivered reset can be replaced by another forgot password request. A security notice can be lost in that window.

The retaining races cover competing password mutations and the TOTP completion path that issues a session. This run did not separately time a production ingress or exercise a real Resend inbox. The later client checks remain open by scope.
