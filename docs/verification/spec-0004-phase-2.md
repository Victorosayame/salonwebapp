# SPEC 0004 Phase 2 verification

Phase 2 adds the sign-in and session boundary to the NestJS API. It uses the existing global users, scoped memberships and Phase 1 authentication indexes. The public routes are CSRF bootstrap and retrieval, password login, existing-factor TOTP verification, current session and logout. TOTP enrolment, invitation onboarding and email verification workflows are later phases.

The API uses opaque cookies and persists verifier digests. Session validation checks live user, business and membership state, membership history, applicable factor policy, and both expiry deadlines. The browser keeps the CSRF value in memory and sends it with JSON writes from the configured origin. Session credentials stay in HTTP-only cookies.

## Commands

From the repository root:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
git diff --check
```

The focused offline reruns used the following commands from `backend/`:

```powershell
node --experimental-vm-modules ../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/auth/auth.schemas.spec.ts src/auth/csrf.service.spec.ts
node --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --runTestsByPath test/auth.e2e-spec.ts
```

For the authorized Atlas target, configure the dedicated test URI in the local root environment file. Run from `backend/`:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
```

The suites require the URI path and driver database to match the explicit target. Preflight verifies the migration ledger and indexes and proves transaction support before creating fixtures. Cleanup uses run-owned selectors, object IDs, counter keys and audit request IDs. Postflight compares the migration ledger and verifies the indexes again.

## Verification history

- The first network-enabled attempt used the older core test URI. The migration check stopped fixture setup at `salon_test_001` because `0002-auth-indexes` was absent. The retaining suites now require an exact expected name before connecting.
- The first attempt with the dedicated variable stopped at local URI validation. The replacement URI passed local URI and driver validation for `salon_test_002`.
- On `salon_test_002`, the index and counter suite passed both live cases. The initial session suite stopped while seeding an existing TOTP credential because the validator rejected the approved null step. A regression test covers the nullable and fractional values. The validator change leaves the index manifests intact.
- The corrected retaining command passed 10 tests in two suites. It verified password-only and existing-factor sign-in, comparable credential failures, suspended and foreign-only identities, concurrent sign-in, single-use challenge consumption, idle and absolute expiry, logout and revoked-session rejection, and atomic rate limiting. Both suites verified the indexes and matched their postflight migration records to their baselines.
- The backend unit run passed 84 tests in 18 suites before the additional nullable-step regression test. The offline HTTP regression run passed 30 tests in five suites, including the oversized-body case. The workspace production build and frontend ESLint passed. A subsequent backend build passed after the parser error response change.
- Focused reruns passed 10 schema and CSRF unit tests and all 10 Phase 2 HTTP tests. The test suites overlap the broader runs.
- The final workspace typecheck, backend ESLint and backend production rebuild passed. Frontend ESLint, the frontend production build and `git diff --check` also passed.
- Seven sequential Argon2id verifications on local Node 24.21.0 used 19 MiB, two iterations and parallelism one. Median was 257 ms, with a 232–301 ms range during concurrent project checks. Repeat the benchmark in the deployment environment.

Browser behavior across deployed HTTPS origins remains to be verified when frontend authentication is in scope. Phase 2 checks live identity, business, membership and session state on requests. Transactional session revocation on administrative role and status mutations belongs to the later lifecycle work in the readiness plan.
