# Database verification for SPEC 0002 and SPEC 0003

For Phase 3 invitation replacement evidence, use the [retaining readiness probe](verification/spec-0004-phase-3-readiness.md#live-readiness-probe). It targets only authorized `salon_test_002`, verifies all 39 named indexes and both ledger records, and removes only exact fixture IDs. It does not run migration creation or collection teardown.

Phase 3 uses the same 39 named indexes and both existing migration records. The `onboardingInvitationId` field is nullable and requires no migration. The [implementation report](verification/spec-0004-phase-3-implementation.md) records the separate retaining HTTP suite and authentication regressions.

Run the Phase 3 application suite from `backend/` using the dedicated URI in the root environment file.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
```

The Phase 3 suite checks the driver database before connecting, verifies the migration ledger and indexes, and uses fixture identities unique to the run. Its cleanup addresses those fixture businesses, identities, sessions, challenges, security events and rate-limit keys.

For the separate authentication migration and guarded counter tests, see the [SPEC 0004 Phase 1 runbook](verification/spec-0004-phase-1.md). The auth suite uses only its dedicated URI opt-in and accepts only an explicitly named disposable database.

For the 2026-12-06 authentication verification, the authorized target is `salon_test_002`. Load `CORE_PERSISTENCE_TEST_MONGODB_URI` from the root `.env` and compare its explicit URI path and driver-selected database to the authorized name. Compare the development database name locally without connecting. Authenticate, list collections successfully, confirm emptiness and verify a read-only transaction before any claim, write probe or migration. If a check fails, stop the live run. The earlier code `8000` collection-list denial was cleared after the credential received scoped `readWrite` access. Leave `salon_test_001` intact.

The Phase 2 auth Jest suites run against a pre-migrated disposable target. They verify retained indexes and migration records and clean up their own fixtures by exact run identifiers. Use the dedicated auth URI and expected database name described in the Phase 2 report. The separate SPEC 0003 core persistence workflow has its own target and must never share the retained authentication target.

The authorized retaining run on 2026-12-06 passed on `salon_test_002`. The target now retains 13 collections, 39 required named indexes, and the two migration records. Cleanup left zero unexpected documents. See the [Phase 1 report](verification/spec-0004-phase-1.md#2026-12-06-authorized-live-run-after-the-access-correction) for checksum and concurrency evidence.

Codex runs routine checks from the repository root and records the results here. Live checks require developer authorization and a dedicated disposable MongoDB target.

## Backend checks

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand
npm.cmd run typecheck --workspace=salon-api
npm.cmd exec --workspace=salon-api -- eslint 'src/**/*.ts' 'test/**/*.ts'
npm.cmd run build --workspace=salon-api
```

## Controlled index deployment

Use the compiled backend from the build above. Confirm the target environment and database before applying indexes. The URI must include the database path and the separate expected name must match it. Use a dedicated deployment credential with permission to list and create indexes on the three collections. Verification needs only index listing access. Keep the URI in your shell or secret store.

```powershell
$env:MONGODB_INDEX_DATABASE = Read-Host 'Exact target database name'
$env:MONGODB_INDEX_URI = [System.Net.NetworkCredential]::new('', (Read-Host 'Index deployment MongoDB URI' -AsSecureString)).Password
npm.cmd run db:probe --workspace=salon-api
npm.cmd run db:indexes:create --workspace=salon-api
npm.cmd run db:indexes:verify --workspace=salon-api
npm.cmd run db:indexes:create --workspace=salon-api
Remove-Item Env:MONGODB_INDEX_URI, Env:MONGODB_INDEX_DATABASE
```

The probe inserts a temporary migration record and aborts the transaction. The Phase 1 build expects 39 indexes: eight core indexes, the unique migration ID index, and 30 authentication indexes. A second create run reports zero created. Verification checks names, ordered keys, uniqueness, partial filters, TTL settings, and both migration checksums. On an empty database verification reports missing migration or index state and exits with status 1.

Creation stops for conflicting definitions, duplicate data, or a changed recorded checksum. Successfully created indexes stay in place after a later failure. Correct the database issue and retry an unrecorded migration. If the migration already ran, a missing index fails verification and requires a reviewed repair. Keep the initial migration definition stable and use a new migration ID for future schema changes. Leave existing indexes in place for rollback unless a separate reviewed change removes one. Command output omits server error text, duplicate values, and the connection URI.

## Isolated persistence integration

For an explicitly authorized run against the existing Atlas cluster, use the empty disposable database `salon_test_001`. The backend already loads the repository root `.env` for development. The integration suite reads only `MONGODB_URI` from that file in this mode and uses the original authenticated connection to select the fixed test database via Mongoose `useDb`. That preserves the URI, including its default authentication database and options. Fixture and cleanup commands use the isolated database handle. The development database must differ from the test target. Atlas must allow network access and the configured credentials must have access to list, create, write and clean up the test database's collections. The deployment and verification CLI retains its separate explicit URI and target-name requirements.

```powershell
$env:CORE_PERSISTENCE_USE_ROOT_ATLAS = '1'
try {
  npm.cmd run test:e2e --workspace=salon-api -- --runInBand core-persistence.e2e-spec.ts
} finally {
  Remove-Item Env:CORE_PERSISTENCE_USE_ROOT_ATLAS
}
```

The integration suite checks all eight core indexes and the migration ledger index. It reruns deployment, expects zero indexes created, and checks that a single checksum-bearing migration record remains. Start the npm workspace command from the repository root. The opt-in flag carries no credentials and belongs in the verification process only.

Alternatively, use an explicit isolated URI for a disposable transaction-capable database, with credentials scoped to that database and the database name in the URI path. A local replica set URI also needs the appropriate replica set options. Select only one mode per run.

```powershell
$env:CORE_PERSISTENCE_TEST_MONGODB_URI = [System.Net.NetworkCredential]::new('', (Read-Host 'Isolated test MongoDB URI' -AsSecureString)).Password
npm.cmd run test:e2e --workspace=salon-api -- --runInBand core-persistence.e2e-spec.ts
Remove-Item Env:CORE_PERSISTENCE_TEST_MONGODB_URI
```

The suite skips when neither mode is configured. It requires a name of the form `salon_test_<runid>`, checks that the selected database is empty, acquires a run marker, and probes an insert and abort inside a transaction before creating indexes or fixtures. Cleanup removes only the run marker, migration ledger and three core collections from the claimed test database. An interrupted run can leave fixtures behind. Inspect the abandoned database before cleaning it up.

## Startup regression

After the integration suite releases the disposable database, set the index command target to that database and apply and verify the indexes. In a dedicated PowerShell window with the isolated URI configured, run:

```powershell
$env:NODE_ENV = 'production'
$env:API_PORT = '4317'
$env:FRONTEND_ORIGIN = 'http://localhost:3000'
$env:DEFAULT_BUSINESS_SLUG = 'demo-salon'
$env:MONGODB_URI = $env:CORE_PERSISTENCE_TEST_MONGODB_URI
if (-not $env:MONGODB_URI) { throw 'Set the authorized isolated URI first.' }
npm.cmd run start:prod --workspace=salon-api
```

Check the listening process from another PowerShell window, then stop the process.

```powershell
Invoke-RestMethod 'http://localhost:4317/api/v1/health/live'
Invoke-RestMethod 'http://localhost:4317/api/v1/health/ready'
Invoke-RestMethod 'http://localhost:4317/api/v1/health'
```

Expect HTTP 200 from all three with the transaction-capable database. Liveness omits database state. Both readiness routes return the same shape and status. If a startup transaction probe fails, readiness stays HTTP 503 until a successful restart. A failed ping also returns 503. The probe issues no explicit collection or index creation commands at API startup.

## Coverage

| Acceptance criteria | Verification |
|---|---|
| SPEC 0002 AC-1, AC-2, AC-5 | `backend/src/database/environment.spec.ts` checks required values, URI validation, typed options, and automatic index settings. The built entry point verifies invalid configuration exits before listening. Successful live startup verifies the configured connection. |
| SPEC 0002 AC-3, AC-4, AC-7 | `backend/src/app.controller.spec.ts` and `backend/test/app.e2e-spec.ts` replace the MongoDB boundary with controlled connection, session, and ping providers. They check distinct routes, alias behavior, cached probe outcomes, and safe failures. The live suite and deploy probe check a real write and abort. |
| SPEC 0002 AC-6, AC-8 and SPEC 0003 AC-9 | `backend/src/database/core-indexes.spec.ts` and `migrations.spec.ts` use a controlled index listing and in-memory ledger to exercise definition comparison, duplicate error redaction, recording, repeated application, checksum mismatch and failed writes. Live verification uses the actual schemas and MongoDB driver. The only new collection is operational migration metadata. |
| SPEC 0003 AC-1 through AC-6, AC-8, AC-10, AC-11 | Business, user, membership and ownership unit tests cover validation, normalization, scope and projection. `backend/test/core-persistence.e2e-spec.ts` uses real collections for provisioning rollback, unique constraints, tenant isolation, last-owner and concurrency rules, and history. |

- SPEC 0003 AC-7, protected HTTP checks within AC-5 and AC-6, and real staff linkage depend on their owning features.
- `backend/test/test-database-name.e2e-spec.ts` exercises the database-name guard without network access.

## Live verification attempt, 2026-12-04

The credential preflight ran without revealing the URI:

```powershell
Test-Path Env:CORE_PERSISTENCE_TEST_MONGODB_URI
```

Result: false in the verification process. The attempt stopped before database name validation, backend startup, or any MongoDB command. The remaining prerequisite is `CORE_PERSISTENCE_TEST_MONGODB_URI` in that process, pointing to an explicitly authorized, empty, transaction-capable `salon_test_<runid>` database with credentials scoped to that database. The startup and health requests, eight live persistence cases, and deployment probe, index verification, migration checksum, and repeat-deployment checks remain blocked. The previously successful offline checks were not repeated.

## Root Atlas verification, 2026-12-04

The root configuration preflight parsed `MONGODB_URI` as an Atlas SRV URI and confirmed its database differs from `salon_test_001`. The opt-in integration command above initially timed out in suite setup and teardown before any test assertions completed. A separate read-only Atlas SRV lookup returned `ETIMEOUT`. No live acceptance criterion is verified by that attempt.

With approved network access, the SRV lookup succeeded. The live retry with `--testTimeout=30000` stopped at connection setup, before the suite could claim the target or issue fixture writes. The read-only driver diagnostic reported `MongoServerSelectionError` with `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` on each replica member. Atlas authentication and test database permissions remain unverified. The environment needs a working TLS connection to the existing Atlas cluster, including applicable Atlas network access and outbound MongoDB connectivity. Live persistence, index and migration checks remain pending.

The backend type check, ESLint, production build and unit command above passed. All 46 unit tests passed. This targeted offline integration command passed all 13 health and database-selection tests:

```powershell
npm.cmd run test:e2e --workspace=salon-api -- --runInBand app.e2e-spec.ts test-database-name.e2e-spec.ts
```

## Prior verification results, 2026-12-04

The [final live run](#final-live-verification-2026-12-05) records the results after the dedicated Atlas user received access to the test database.

| Check | Actual result |
|---|---|
| Backend TypeScript and Nest production build | Passed. |
| ESLint | Passed with zero reported problems. |
| Full backend unit suite | 46 passed across 12 suites. |
| Full backend integration command | 9 passed across the health and isolation guard suites. The 8 live persistence tests were skipped because the isolated URI was unavailable. |
| Compiled startup failure regression | Invalid port and unavailable MongoDB each exited with status 1. The unavailable database message omitted the URI, host and raw driver error. |
| Real startup, deployment probe, index creation and repeated verification | Pending an authorized disposable MongoDB target. |

To reproduce the compiled startup failure regression after building, use a dedicated PowerShell session:

```powershell
$env:NODE_ENV = 'production'
$env:FRONTEND_ORIGIN = 'http://localhost:3000'
$env:DEFAULT_BUSINESS_SLUG = 'demo-salon'
$env:MONGODB_URI = 'mongodb://127.0.0.1:1/salon_test_startup'
$env:MONGODB_AUTO_INDEX = 'false'
$env:MONGODB_SERVER_SELECTION_TIMEOUT_MS = '300'
$env:API_PORT = 'invalid'
node.exe backend/dist/main.js
$LASTEXITCODE
$env:API_PORT = '4317'
node.exe backend/dist/main.js
$LASTEXITCODE
```

Both exits should be 1. The second should report a safe MongoDB connection failure. Port 1 is used as an unavailable local endpoint for this check.

The original TypeScript failure came from empty index arrays inferred as `never[]`. Explicit driver-derived index listing and pending work types corrected it. The Jest ESM loader rejected a runtime named import of Mongoose's `Connection` type. Type-only imports preserved Nest's explicit injection tokens, and explicit string schema types resolved enum decorator reflection under isolated ESM compilation. The lint rerun passed after correcting async mock signatures, assertions, and enum comparisons.

- [x] SPEC 0002 AC-5 and SPEC 0003 AC-9. Confirm startup has automatic indexes disabled and run the create, verify and repeated create commands.
- [x] SPEC 0003 persistence. Check schema validation, identity uniqueness, tenant isolation, provisioning rollback, last owner and concurrent changes, and authorization history.
- [x] SPEC 0002 AC-4 and AC-6. Run the live probe and verify the migration record and idempotency against the disposable database.
- [ ] SPEC 0003 later surfaces. Validate guest behavior, protected HTTP, and real staff linkage after their owning features exist.

## Dedicated Atlas verification, 2026-12-05

The explicitly authorized target was `salon_test_001` on the existing Atlas cluster. A Node preflight loaded `CORE_PERSISTENCE_TEST_MONGODB_URI` from the root `.env`, checked its URI path and driver-selected database against the exact target, and parsed the development URI locally to confirm its database name differed. The preflight did not connect to the development database.

Both read-only attempts reached Atlas with the dedicated credentials and stopped at this operation:

```typescript
await db.listCollections({}, { nameOnly: true, timeoutMS: 5000 }).toArray();
```

Atlas returned code `8000`. The second attempt confirmed the response was a permission denial for `listCollections`, rather than an authentication failure or unsupported command option. Collection listing and document counts could not establish that the database was empty. No database writes, NestJS startup, persistence test cases, index deployment, or migration replay checks ran. Previously successful offline checks were not repeated.

Resume after the dedicated account can list all collections on the exact test database, such as with an Atlas `readWrite` role scoped to `salon_test_001`. The guarded suite and deployment also need privileges for their documented fixture, transaction, index, and cleanup operations. Recheck emptiness before the integration suite, and confirm its cleanup before standalone deployment. All live indexes, transaction probe, migration checksum and idempotency checks remain unverified for this run.

## Final live verification, 2026-12-05

The verification process loaded the dedicated `CORE_PERSISTENCE_TEST_MONGODB_URI` from the root `.env`. It verified the URI path and driver-selected database were both `salon_test_001` and parsed the development URI locally to exclude a name collision. Atlas authentication and the empty database guard passed. The URI was injected only into child process environments. No development or production database connection was opened.

The following commands show the executed order. Jest ran from `backend/`; the deployment CLI and compiled server ran from the repository root. The CLI environment used `MONGODB_INDEX_DATABASE=salon_test_001`, and the production server's `MONGODB_URI` was set to the dedicated test URI. The server used a local ephemeral port.

```powershell
node.exe --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=30000 core-persistence.e2e-spec.ts
node.exe backend/dist/database/index-command.js probe
node.exe backend/dist/database/index-command.js create
node.exe backend/dist/database/index-command.js verify
node.exe backend/dist/database/index-command.js create
node.exe backend/dist/main.js
```

| Check | Observed result |
|---|---|
| Guard and cleanup | Read-only `listCollections` returned zero collections immediately before and after the integration suite. |
| Live persistence | All 8 cases passed in 46.72 seconds. |
| Deployment transaction probe | Insert and abort succeeded; the migration ledger contained zero records immediately after it. |
| Initial deployment and verification | Created 9 required indexes and verified all 9 names, ordered keys, uniqueness, and partial filters. Eight are core indexes and one is the unique migration ID index. |
| Replay | Second deployment created 0 indexes and verified all 9. Exactly one migration record, with a 64-character hexadecimal SHA-256 checksum, remained identical across the replay. |
| Unsafe replay | A temporary in-memory change to the business index manifest produced the expected checksum-mismatch error. The live migration record stayed identical, and the proposed index was absent. |
| Live startup and health | The compiled NestJS process started. HTTP GET requests to `/api/v1/health/live`, `/api/v1/health/ready`, and `/api/v1/health` all returned 200 with the expected safe response fields. |
| Startup transaction probe | Both readiness routes reported MongoDB connected, and the migration ledger was unchanged after startup. |

The verification process stopped NestJS. The disposable database retains the nine deployed indexes and one migration record. The three core collections contain zero documents. Review that state before rerunning the guarded integration suite, which requires zero collections. Previously successful offline checks were not repeated. No defects surfaced. See the [SPEC 0002 report](verification/spec-0002.md) and [SPEC 0003 report](verification/spec-0003.md) for acceptance scope.

The [SPEC 0003 completion audit](verification/spec-0003.md#completion-audit) records subsequent public HTTP and lifecycle regression checks separately from this Atlas run.
