# SPEC 0004 Phase 3 implementation verification

## Status

Phase 3 implementation verification passed on 2026-12-07. The implementation uses a shared local password policy, the existing Argon2id implementation, a deployment-only owner command, scoped email verification, and invitation onboarding. The retaining HTTP suite exercised the application on pre-migrated `salon_test_002` with an injected mail fake. Production mail delivery and authoritative staff profile linkage remain separate release dependencies.

## Current verification

| Command | Result |
|---|---|
| `npm.cmd run test --workspace=salon-api -- --runInBand` | Passed 92 tests in 19 suites, including eight shared password policy tests. |
| `$env:AUTH_PERSISTENCE_TEST_DATABASE='salon_test_002'; node --env-file=.env docs/verification/phase-3-invitation-probe.cjs` | Passed all ten invitation scenarios. Preflight and postflight verified 39 named indexes and both existing migration records. Cleanup removed only the probe's fixtures. |
| `npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts` | Passed 30 tests in five offline HTTP suites. |
| `npm.cmd run typecheck` | Passed for both workspaces. |
| `node ../node_modules/eslint/bin/eslint.js '{src,apps,libs,test}/**/*.ts'` from `backend/` | Passed. |
| `npm.cmd run lint --workspace=frontend` | Passed. |
| `npm.cmd run build` and `npm.cmd run build --workspace=salon-api` | Both production builds passed, and the API build passed again after the final source corrections. |
| `git diff --check` | Passed. |
| `node backend/dist/auth/provision-owner-command.js` from a noninteractive shell | Exited 1 with the generic failure message before any connection attempt. |

A standalone pseudo-terminal check drove the compiled password prompt with a synthetic fixture value. The prompt returned the expected input length without echoing the value. The retaining HTTP suite exercises the same provisioning function with an injected password reader.

### Retaining application verification

The final Phase 3 suite passed all four tests in 203.096 seconds. Concurrent acceptance admitted one request and rejected the other. The first-session transaction activated the membership once, and the injected verification-issuance failure rolled back acceptance and the initial password write. The suite also covered the first-owner and manager TOTP transitions, expired proofs, superseded challenges, cross-business rejection, staff-profile gating, generic resend rate limits, and post-commit mail failure.

Run from `backend/` with the dedicated URI in the root environment file.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts
```

The Phase 1 and Phase 2 retaining suites passed ten tests in a separate run during this implementation. Earlier attempts encountered transient Atlas DNS and TCP errors. The final Phase 3 suite and the retaining invitation probe both completed cleanup and verified 39 indexes and both existing migration records. Database access was confined to the authorized disposable target.

### Fixture coverage

| Acceptance criteria | Verification |
|---|---|
| P3-1, P3-10 | Concurrent owner provisioning, repeat rejected before reading the password, and stored Argon2id verifies the original password. |
| P3-2 | Unverified login denied, expired email proof rejected, replacement proof confirmed once, and a foreign Origin rejected. |
| P3-3, P3-7, P3-8 | Canonical administration route, authorized role assignment, distinct reissue ID, membership reuse, scoped inventory, revocation and foreign target rejection. |
| P3-4, P3-6 | Concurrent acceptance has one winner, simulated issuance failure rolls back the password and invitation status, and replay and expired proof are denied. |
| P3-5, P3-9 | Owner and manager initial TOTP, recovery code count and replay protection, replacement challenge binding, one receptionist session under concurrent activation, and denial for an invited staff member without a linked active profile. |
| P3-11 | Shared password policy tests cover boundaries, spaces, Unicode, invalid encoding and Argon2id. |

## Checks after the scope change

- `npm.cmd run test --workspace=salon-api -- --runInBand` passed 84 tests across 18 suites.
- `npm.cmd run build --workspace=salon-api` passed. The rebuilt output contains no retired password-check modules.
- `git diff --check` passed. Documentation links and all 11 Phase 3 acceptance-test mappings were checked. Tracked backend source and dependency manifests have no changes from this scope update. No database connection or migration was needed.

## Prior regression evidence

These results were collected before the policy decision. They cover the existing Phase 1 and Phase 2 behavior and do not establish Phase 3 workflow acceptance.

| Command | Result |
|---|---|
| `npm.cmd run test --workspace=salon-api -- --runInBand` | 95 tests passed across 19 suites before the decision, including 11 since-retired scaffolding tests. |
| `npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts` | 30 tests passed in five offline HTTP suites. |
| `npm.cmd run typecheck` | Passed. |
| `npm.cmd run lint --workspace=salon-api -- --no-fix` | Passed. |
| `npm.cmd run lint --workspace=frontend` | Passed. |
| `npm.cmd run build` | Both production builds passed. |

The following command ran from `backend/` with the approved dedicated URI loaded from the local workspace environment. Ten tests passed across both retaining Atlas suites. Setup verified the exact target and existing indexes and migration records. Teardown removed only run-owned fixtures and reverified all 39 indexes and both migration records. Neither the development nor production database was contacted.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
```
