# SPEC 0004 Phase 1 verification

Phase 1 adds security utilities, disposable-test coverage, controlled authentication indexes and a reusable NestJS rate limiter.

## Implementation

- The `salon-api` workspace pins `argon2@0.45.2`, `otplib@13.6.0`, `class-validator@0.15.1`, `class-transformer@0.5.1`, `cookie@2.0.2`, and `ipaddr.js@2.5.0`.
- `backend/src/auth/` contains Argon2id, opaque token, TOTP, AES GCM, validation and cookie helpers plus eight schemas. TOTP matching returns a time step for atomic replay prevention by a future authentication workflow.
- `backend/src/rate-limit/` provides fixed windows, trusted IP prefixes and HMAC subject keys. A future Redis adapter replaces only the injected store and must preserve atomic admission, bucket identity and expiry.
- The approved defaults count every attempt admitted to a bucket. The IP bucket is checked before the account bucket. `AUTH_RATE_LIMIT_POLICIES_JSON` overrides `ipLimit`, `accountLimit`, and `windowSeconds` by policy. The limiter requires `AUTH_RATE_LIMIT_HMAC_KEY` when used. Supply a canonical base64url encoded 32 byte secret. Empty `TRUSTED_PROXY_CIDRS` means use the socket peer.
- `0002-auth-indexes` adds eight auth model manifests and `authRateLimits`. The existing CLI verifies names, ordered keys, uniqueness, partial filters and TTL values. The `0001-core-indexes` checksum definition is unchanged.

## Quality gates

```powershell
npm.cmd ls --workspace=salon-api --depth=0
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test --workspace=salon-api -- --runInBand --runTestsByPath src/database/migrations.spec.ts
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
```

The offline HTTP command uses no auth or core persistence opt-in. For live tests, set `AUTH_PERSISTENCE_TEST_MONGODB_URI` to the explicitly authorized empty `salon_test_<runid>` database, then run:

```powershell
$env:AUTH_PERSISTENCE_REQUIRED = '1'
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --runTestsByPath test/auth-persistence.e2e-spec.ts
```

The live suite checks the exact driver target and target emptiness, claims the database, and probes transactional writes with an abort. It compares migration records on replay and tests concurrency and rollover. Cleanup checks its claim and removes only known fixture collections. See the [database verification runbook](../database-verification.md).

## Live result

The first live run timed out in setup. Read only follow-up on the exact authorised target, `salon_test_001`, confirmed connectivity and found four existing collections: `businesses`, `databaseMigrations`, `memberships`, and `users`. The empty-target guard remains in place. Live authentication index deployment, replay, and concurrent counter verification require an explicitly authorised empty disposable target. No cleanup or authentication migration was run against the existing collections.

The compiled core manifest checksum matched the recorded `0001-core-indexes` checksum on that database in a separate read only query.

### 2026-12-06 authorized target: `salon_test_002`

| Read-only preflight check | Result |
|---|---|
| Load dedicated URI from the root `.env` | Passed. The auth override was absent, so the check used `CORE_PERSISTENCE_TEST_MONGODB_URI`. |
| Require exact database from both URI path and MongoDB driver | Passed: `salon_test_002`. |
| Exclude the development database | Passed by parsing the configured development URI locally and comparing database names. |
| Authenticate and ping | Passed on the network-enabled retry. The initial process stalled after the local target checks and was stopped. |
| List collections | Failed. `listCollections` with `nameOnly: true` returned `MongoServerError`, code `8000`. |
| Confirm the database is empty and verify transaction support | Skipped after the collection listing failure. |

The preflight stopped before any database write. Authentication index deployment, all 39 live index checks (30 auth, eight core and one ledger), migration record and checksum verification on the new target, migration replay, and live rate limit concurrency, expiration and account/IP isolation checks were skipped. No fixtures were created in this run, so cleanup was not required. The check made no connection to `salon_test_001` or to a development or production database.

### 2026-12-06 authorized live run after the access correction

The test URI came from `CORE_PERSISTENCE_TEST_MONGODB_URI` in the root `.env`. The exact path and driver-selected database were `salon_test_002`. Local inspection excluded the development database. A network-enabled, retaining verification harness ran through PowerShell with an inline script piped to `node -`. The harness called the compiled production functions directly following the execution order below. The existing `auth-persistence.e2e-spec.ts` live Jest command was intentionally skipped because its teardown drops the indexed collections. The retaining harness exercised its live migration and counter cases and added endpoint isolation and actual TTL observation.

| Operation executed by the retaining runner | Observed result |
|---|---|
| MongoDB `ping`, `listCollections`, and a snapshot read with abort | Passed. The authorized database started with zero collections. |
| Compiled `probeTransactions(connection)` | A real write and abort succeeded. The probe left zero migration documents before deployment. |
| Compiled `deployDatabaseIndexes(db, 'create', 'spec0004-phase1-002')` and separate `manageAuthIndexes`, `manageCoreIndexes` and `manageMigrationIndex` verification | Created and verified 39 named indexes: 30 auth, eight core, and one ledger. Names, ordered keys, uniqueness, partial filters, and applicable TTL and other options matched the manifests. |
| `deployDatabaseIndexes` in `verify` mode and then a second `create` | Both checks verified 39 indexes. Replay created zero indexes and left the two ledger documents identical. |
| `recordMigration` with the live ledger as a read source and a changed in-memory candidate checksum for each migration | Both rejected the changed checksum before the apply or insert hook. Stored checksums and index definitions were preserved. |
| `MongoRateLimitStore.admit` with 24 parallel calls across two store instances | Five admitted and 19 denied. The shared persisted bucket count was five. The expired fixed window denied admission and the next window admitted it. |
| `RateLimitService.enforce` backed by the live MongoDB store | Endpoint separation, case-normalized account isolation across networks, and IP prefix isolation across accounts all passed. Rejections returned 429 with a positive integer `Retry-After`. |
| Poll the exact TTL fixture by its bucket identity | The MongoDB TTL monitor removed the expired document without manual deletion. |
| Remove only run-owned counter identities and the run-created claim collection; count retained documents | Passed. The final target retained 13 collections, both migration records, and zero unexpected documents. All rate limiter fixtures were absent. |
| `node backend/dist/database/index-command.js verify` with guarded child-process environment for `salon_test_002` | Passed after cleanup. Output: `Verified 39 required indexes. Created 0.` |

| Migration | Verified SHA-256 checksum |
|---|---|
| `0001-core-indexes` | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| `0002-auth-indexes` | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |

## Offline results

### Authorized verification rerun

- `npm.cmd run test --workspace=salon-api -- --runInBand` passed 70 tests in 16 suites.
- `npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts` passed 20 tests in four suites with live opt-ins cleared.
- `npm.cmd run typecheck`, `npm.cmd run lint --workspace=salon-api -- --no-fix`, `npm.cmd run lint --workspace=frontend`, and `npm.cmd run build` passed.
- `git diff --check` passed.

### Rerun on 2026-12-06

| Command | Result |
|---|---|
| `npm.cmd run test --workspace=salon-api -- --runInBand` | 70 tests passed across 16 suites, including offline migration and index verification. |
| `npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts` | 20 tests passed across four suites with live database options disabled. |
| `npm.cmd run typecheck` | Passed. |
| `npm.cmd run lint --workspace=salon-api -- --no-fix` | Passed. |
| `npm.cmd run lint --workspace=frontend` | Passed. |
| `npm.cmd run build` | Passed for both workspaces. Next.js also ran its frontend TypeScript check. |
| `npm.cmd run test --workspace=salon-api -- --runInBand --runTestsByPath src/database/core-indexes.spec.ts src/database/migrations.spec.ts` | Nine tests passed across two suites. The compiled manifests separately reported 30 auth and eight core indexes. This is offline evidence. |
| `git diff --check` | Passed. |

### Initial implementation checks

| Check | Observed result |
|---|---|
| Dependencies and Node compatibility | Node 24.21.0 loaded the compiled auth helpers and the Argon2 native module. All six direct manifest and lockfile pins match. |
| Backend unit run | 69 passed across 16 suites. The subsequent focused crypto and schema rerun passed 8 tests and the migration rerun passed 4 tests, including separate auth migration and replay. These reruns overlap the full suite. |
| Offline HTTP | 20 passed across four suites on rerun with a 30 second test timeout. The first run under concurrent build load timed out on an existing health test. |
| TypeScript and builds | Backend typecheck, frontend explicit TypeScript check, workspace production build and final backend production rebuild passed. |
| ESLint | Backend no-fix rerun and frontend lint passed. |
| Compiled manifest | Nine auth collections and 30 named indexes. |
| Whitespace | `git diff --check` passed. |
