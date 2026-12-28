# SPEC 0005 Phase 1 catalogue

**Date:** 2026-12-28

## Implementation

The seven protected category and service routes use the existing live session and CSRF guards and accept active owner and manager roles. The catalogue service applies scope from the authenticated business. Request validation rejects unknown properties. The responses map catalogue fields explicitly and exclude actor and tenant identifiers. Browser clients can send `If-Match` and read `ETag`.

Categories retain their embedded ObjectIds. Services persist one NGN price in safe integer kobo, optional deposit overrides, buffers, and lifecycle state. The same business document write serializes category archiving with service creation and reactivation. Both resources use optimistic versions and preserve IDs when deactivated or reactivated. Older categories use defaults when read, without a bulk backfill.

The controlled index runner adds `0003-services-staff-schedules` from its own three index manifest. The two earlier manifests still produce the same checksums. Existing retaining authentication suites verify the 39 original indexes and compare their ledger snapshots before and after fixture cleanup, allowing the catalogue record to coexist.

The new manifest checksum is `131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd`.

## Test files and criteria

| File | Evidence |
|---|---|
| `backend/src/services/service.schema.spec.ts` | AC-01. Aligned buffers, HTTPS asset references, and integer deposit limits. |
| `backend/test/service-catalogue.e2e-spec.ts` | AC-01, AC-03, AC-11. Nest and Supertest exercise authentication, permissions, scoped lookups, CSRF, strict DTO validation, and CORS. |
| `backend/src/database/migrations.spec.ts` | AC-13. Independent manifest, exact original checksums, 39 to 42 definitions, replay, and altered checksum rejection using an isolated store. |
| `backend/test/service-catalogue-persistence.e2e-spec.ts` | AC-01, AC-03, AC-12, AC-13. Guarded same target migration, fixed pricing, lifecycle, tenant isolation, competing versions, and fixture cleanup on Atlas. |

## Scope after Phase 1

Staff profiles and onboarding, staff service assignments, schedules, public catalogue eligibility, appointments, ratings, and dashboard work remain open. SPEC 0004 production release gates for trusted HTTPS, live Resend, retention approval, and deployment rehearsal remain open.

## Verification commands and results

| Check | Observed result |
|---|---|
| `npm.cmd run typecheck` | Passed after correcting a method decorator placement and a test fixture enum type. |
| `npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json` | Passed. |
| `npm.cmd run build` | Next.js and NestJS builds passed. |
| `npm.cmd run lint --workspace=frontend` | Passed. |
| `npm.cmd run lint --workspace=salon-api -- --no-fix` | Passed on rerun. The NestJS production build also passed again after the lint fixes. |
| `npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000` | All 114 unit tests passed across 22 suites. |
| Focused service schema, index, and migration unit selection | Passed all 20 tests across 3 suites. |
| Offline Supertest regression selection below | All seven preexisting suites passed. The first combined run rejected the catalogue fixture's malformed session cookie in three tests. The corrected catalogue suite passed all four tests on its focused rerun. Combined, 45 distinct HTTP tests passed. |
| Retaining catalogue selection below | First attempt timed out in setup and teardown. Retried with a bounded driver socket timeout, more time for the multi-index hooks, and approved network access. Both tests passed. Verified 42 definitions, the untouched baseline ledger records, the new recorded checksum, zero index creations on replay, and zero run-owned fixture residue. The timed-out run did not produce an attributable first-apply index creation count. |
| Documentation links and `git diff --check` | Passed with Git line ending notices. |

Backend lint initially flagged formatting in the CORS header list and missing types on the duplicate key error and Atlas ledger query. Those findings were corrected without changing endpoint behavior.

From the repository root:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue.e2e-spec.ts
npm.cmd run lint --workspace=salon-api -- --no-fix
```

From `backend/` with the authorized dedicated test credential already in the root environment:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue-persistence.e2e-spec.ts
```
