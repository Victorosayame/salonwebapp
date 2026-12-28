# SPEC 0005 Stage A readiness

**Review date:** 2026-12-27

**Decision requested:** Accept the reconciled SPEC 0005 architecture and authorize Phase 1 catalogue implementation only.

**Implementation status at review:** Not started. See the [Phase 1 implementation report](spec-0005-phase-1-implementation.md) for subsequent results.

## Outcome

The supplied architecture can be reconciled with the repository without a new dependency, identity system, infrastructure component, or unapproved domain collection. The canonical contract is now [SPEC 0005](../specs/0005-services-staff-schedules.md). The supplied [architecture proposal](../specs/0005-services-staff-schedules-architecture.md) is retained as source material and no longer defines implementation behavior.

Phase 1 can proceed after approval. It adds embedded category management, the `services` model, protected catalogue endpoints, three service indexes, and one additive migration. Staff, assignments, schedules, appointments, payments, ratings, notifications, and dashboard work remain deferred.

## Repository audit

### Current implementation

1. The repository is an npm workspace monorepo with `frontend` and `salon-api` workspaces.
2. The Nest application has businesses, users, memberships, authentication, rate limiting, database index deployment, and migration ledger support. It has no service, staff, or schedule module yet.
3. `businesses.serviceCategories` and `businesses.openingHours` already exist as embedded arrays.
4. `memberships.staffProfileId` already exists with partial unique index `membership_business_staff_unique` on `{ businessId: 1, staffProfileId: 1 }`.
5. `AuthenticatedContext` supplies `userId`, `businessId`, `membershipId`, and live roles. `SessionAuthGuard` and `CsrfGuard` are exported by `AuthModule`.
6. The HTTP bootstrap uses `/api/v1`, credentialed CORS, and shared authentication body handling. It does not install a global `ValidationPipe` or a general catalogue exception filter.
7. Production index creation is controlled with `autoIndex: false` and the database CLI. `coreIndexManifest()` and `authIndexManifest()` feed immutable migrations.
8. The refreshed local `main` branch is zero commits behind `origin/main` at commit `6aaaba8`.
9. Before Stage A edits, the only untracked user file was `docs/specs/0005-services-staff-schedules-architecture.md`. It was preserved.

### Baseline invariants

| Item | Verified repository value |
|---|---|
| Managed index definitions | 39 |
| Core migration | `0001-core-indexes` |
| Core checksum | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| Authentication migration | `0002-auth-indexes` |
| Authentication checksum | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |
| Retaining test target | `salon_test_002` |
| Current retaining evidence | SPEC 0004 final acceptance confirms 39 definitions and both records before and after cleanup |

No Stage A command connected to Atlas or changed database state.

## Architectural conflicts and resolutions

| Conflict | Repository evidence | Resolution |
|---|---|---|
| Original SPEC 0005 allowed a profile without a login. | SPEC 0003 and SPEC 0004 already require `staffProfileId` before active STAFF sign in. The new product decision requires an account for every staff member. | A pending profile may exist during invitation preparation, but only an active membership and eligible user can make the profile active or bookable. |
| Original profile duplicated optional `userId`. | Membership already owns `userId`, business roles, status, and unique `staffProfileId`. | Remove profile `userId`. `memberships.staffProfileId` is the sole authoritative link. |
| Original service stored one duration. | New approved decision requires a duration per professional and service. | Remove service duration. Store bounded, unique assignment subdocuments with duration on `staffProfiles`. |
| Supplied proposal suggested a staff assignment entity. | The accepted database design names eleven domain collections and has no assignment collection. | Embed bounded assignments in `staffProfiles`; do not add a collection. |
| Proposed routes used `/business/services` and `/business/staff`. | Existing architecture and API contracts reserve `/admin/services` and `/admin/staff`. | Keep `/admin` routes and add `/admin/service-categories`. Do not add aliases. |
| Stage B says owner authorized endpoints while SPEC 0003 grants managers catalogue access. | SPEC 0003 explicitly allows `MANAGER` catalogue and staff schedule operations, and the task requires preserving authorization policy. | Treat “owner authorized” as protected administrative management. Allow live `OWNER` or `MANAGER` for catalogue actions. Owner only security and ownership operations remain unchanged. |
| Public services were requested before staff eligibility exists. | The supplied architecture requires an eligible assigned professional, but Phase 1 excludes staff and assignments. | Defer public catalogue endpoints to Phase 2. Phase 1 is a protected administrative catalogue slice. |
| Existing index manifests are checksum bound. | Adding a schema to `coreIndexManifest()` would change the applied `0001` checksum. | Add an independent SPEC 0005 manifest and migration `0003-services-staff-schedules`; never modify baseline manifests. |
| The original spec recommended `@js-temporal/polyfill`. | The user forbids an unapproved dependency and Phase 1 performs no timezone conversion. | Add no dependency in Phase 1. Resolve Phase 3 timezone implementation at its approval gate. |
| The API has no global DTO validation pipe. | `configureHttpApplication()` does not install one; authentication uses its accepted validation behavior. | Use a controller scoped strict validation pipe for SPEC 0005. Do not make a global change during Phase 1. |
| `If-Match` and `ETag` are not in current CORS headers. | Shared CORS currently allows content, authorization, and CSRF headers only. | Add `If-Match` to allowed headers and `ETag` to exposed headers without changing origins, credentials, or methods. |

No unresolved product or security decision blocks Phase 1 if the resolutions above are accepted. The manager access interpretation and deferral of public catalogue reads are called out for explicit approval because they resolve ambiguous task wording.

## Canonical data changes

### Embedded categories

Extend each category with `description`, `deactivatedAt`, and `version`. Preserve its stable ObjectId. Category changes update the parent business actor metadata and versioned category subdocument. Deactivation with active services returns `409 CATEGORY_HAS_ACTIVE_SERVICES`.

### Services

Add the `services` collection with trusted `businessId`, embedded category reference, stable slug, text, fixed `priceKobo`, buffers, managed URL fields, service deposit override, order, lifecycle, optimistic `version`, schema version, actor ids, and timestamps. A service has no duration and no staff price field.

### Phase 1 indexes

| Name | Keys | Options |
|---|---|---|
| `service_business_slug_unique` | `{ businessId: 1, slug: 1 }` | unique |
| `service_business_active_category_order` | `{ businessId: 1, isActive: 1, categoryId: 1, sortOrder: 1, _id: 1 }` | none |
| `service_business_updated` | `{ businessId: 1, updatedAt: -1, _id: -1 }` | none |

After apply, the expected controlled total is 42 named definitions and three migration records. `0001` and `0002` source definitions and recorded checksums remain unchanged.

### Migration behavior

1. Add a `spec0005IndexManifest()` or equivalently isolated manifest.
2. Add `manageSpec0005Indexes()` without changing the arrays used by the baseline manifests.
3. Append migration `0003-services-staff-schedules` after the two immutable migrations.
4. Verify baseline checksums before considering or applying `0003`.
5. In create mode, create missing service indexes, insert the new record once, and verify all manifests.
6. In verify mode, require all three records and 42 definitions.
7. On replay, verify the recorded checksum and create zero indexes.
8. Never drop or rebuild an existing index automatically.

## Phase 1 API and authorization

### Routes

| Route | Behavior |
|---|---|
| `GET /api/v1/admin/service-categories` | Tenant scoped lifecycle filtered cursor list |
| `POST /api/v1/admin/service-categories` | Create an active embedded category |
| `PATCH /api/v1/admin/service-categories/:id` | Versioned metadata, deactivation, or reactivation |
| `GET /api/v1/admin/services` | Tenant scoped category and lifecycle filtered cursor list |
| `GET /api/v1/admin/services/:id` | Tenant scoped detail and ETag |
| `POST /api/v1/admin/services` | Create a fixed price service under an active category |
| `PATCH /api/v1/admin/services/:id` | Versioned catalogue, deposit, or lifecycle update |

### Boundary rules

1. `SessionAuthGuard` is required for every route.
2. `CsrfGuard` and `@CsrfProtected('session')` are required for every write.
3. The live context must contain `OWNER` or `MANAGER`.
4. The service derives scope and actor from the authenticated context. DTOs do not contain `businessId`, actor ids, version counters, lifecycle timestamps, or schema version.
5. Controller scoped validation rejects malformed ObjectIds, invalid money, invalid deposits, invalid URLs, invalid pagination, and unknown properties.
6. Repositories require `TrustedBusinessContext` and include `businessId` in every service query.
7. Foreign and missing ids use the same safe scoped `404` response.
8. Mutations use `If-Match`; stale writes return category or service `409` version conflicts.
9. Responses use explicit mappers. No Mongoose document or private actor field crosses HTTP.
10. CORS adds only `If-Match` and `ETag` support needed by the version contract.

## Planned implementation files

Expected files may be adjusted to existing naming patterns without changing contracts:

1. `backend/src/services/service.schema.ts`
2. `backend/src/services/service.dto.ts`
3. `backend/src/services/service.validation.ts`
4. `backend/src/services/service.repository.ts`
5. `backend/src/services/service.mapper.ts`
6. `backend/src/services/service.service.ts`
7. `backend/src/services/service.controller.ts`
8. `backend/src/services/services.module.ts`
9. `backend/src/services/*.spec.ts`
10. `backend/test/service-catalogue.e2e-spec.ts`
11. `backend/test/service-catalogue-persistence.e2e-spec.ts`
12. Focused updates to the business schema, business repository or service, application module, shared HTTP CORS configuration, database index management, migration registration, and their tests.

No frontend file is planned for Phase 1.

## Acceptance criteria to tests

| Criterion | Phase 1 evidence |
|---|---|
| `AC-01` | Category and service validator units; create, list, patch, deactivate, reactivate HTTP cases; fixed price and deposit combinations |
| `AC-03` | Same business category checks, valid foreign ObjectId 404 cases, duplicate slug Atlas case, concurrent category or service update case |
| `AC-11` | Unauthenticated 401, missing or invalid CSRF 403, insufficient role 403, owner success, manager success, tenant isolation, private field absence |
| `AC-12` | In place category and service deactivation and reactivation retains `_id`; no delete operation exists |
| `AC-13` | Manifest isolation unit test, exact baseline checksums, 39 to 42 apply, replay zero, changed checksum rejection, Atlas preflight and postflight |
| `AC-14` | Existing auth, core, readiness, frontend, type, lint, build, documentation, and diff regression gates |

The following remain open after Phase 1: staff duration `AC-02`; real onboarding and races `AC-04` and `AC-05`; full eligibility and discovery `AC-06` and `AC-07`; schedule behavior `AC-08` through `AC-10`; appointment and payment historical references within `AC-12`.

## Exact Phase 1 verification commands

### Offline and build gates

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
Remove-Item Env:AUTH_PERSISTENCE_TEST_MONGODB_URI -ErrorAction SilentlyContinue
Remove-Item Env:AUTH_PERSISTENCE_REQUIRED -ErrorAction SilentlyContinue
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

The implementation report must record suite and case counts, not only exit codes.

### Baseline source protection

Capture the pre implementation hashes and compare them after implementation. The later `migrations.ts` diff is expected to append `0003`, so source protection uses unit assertions for the exact `0001` and `0002` ids, manifests, and checksums rather than requiring that whole file to have no diff.

```powershell
git diff --check
git diff -- backend/src/database/core-indexes.ts backend/src/database/migrations.ts backend/src/database/migration-record.ts
npm.cmd run test --workspace=salon-api -- --runInBand --runTestsByPath src/database/core-indexes.spec.ts src/database/migrations.spec.ts
```

### Retaining Atlas gate

Run from `backend/` only after the harness verifies the driver resolved `salon_test_002`, the 39 definition baseline, and the two exact ledger checksums. It must use run specific fixture ids and clean only those fixtures.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue-persistence.e2e-spec.ts
```

Expected live sequence:

1. Confirm exact target and transaction capability.
2. Verify 39 baseline definitions and the two exact records.
3. Insert only run owned business, category, and service fixtures when required.
4. Apply `0003` and observe three created definitions.
5. Verify 42 definitions and three records.
6. Replay and observe zero created definitions.
7. Prove duplicate slug, cross tenant, stale version, transaction rollback, and cleanup behavior.
8. Remove only run owned documents.
9. Verify 42 definitions, all three checksums, and zero run owned fixture residue.

No command may drop a collection, delete a baseline record, access development or production, use `salon_test_001`, or print credentials.

## Stage A verification performed

| Command or check | Actual result |
|---|---|
| `git fetch --quiet` and `git rev-list --count HEAD..origin/main` | Fetch succeeded after the approved repository metadata permission was used. Local `main` was 0 commits behind `origin/main`. |
| `npm.cmd run test --workspace=salon-api -- --runInBand --runTestsByPath src/database/core-indexes.spec.ts src/database/migrations.spec.ts` | Passed 2 suites and 9 tests. No snapshots. |
| `npm.cmd run typecheck` | Passed. The root script ran the available `salon-api` TypeScript check. The frontend has no `typecheck` script, so the direct frontend TypeScript command is included in the Phase 1 gate. |
| Local documentation link scan across all Stage A files | Passed. Every relative Markdown link resolved. |
| `git diff --check` | Passed with line ending notices only. |
| Atlas or migration apply | Not run in Stage A. No database connection or mutation was required for architecture reconciliation. |

Stage A did not run lint or production builds because it changed documentation only. Those commands remain mandatory after Phase 1 code changes.

## Documentation changes in Stage A

1. Canonical SPEC 0005 now records exact models, indexes, routes, validation, authorization, phases, tests, and the SPEC 0006 handoff.
2. Database design now removes service wide duration, requires account linked profiles, and uses embedded assignments.
3. API contracts and SPEC 0006 now accept specific or `ANY` professional selection and source duration from the selected assignment.
4. SPEC 0007 and the documentation roadmap now record future two way ratings, verified guest support, direction privacy, duplicate prevention, and deferred policy decisions.
5. The SPEC 0004 production release gates remain open and unchanged.

## Dependency assessment

Phase 1 uses only installed NestJS, Mongoose, class validation, and test dependencies. No package or lock file change is planned. Phase 3 still needs a separately approved timezone implementation decision. No provider, queue, cache, microservice, customer authentication, or payment dependency is introduced.

## Approval gate

Approval authorizes Phase 1 only with these explicit interpretations:

1. Categories remain embedded in `businesses`.
2. Phase 1 management permits existing `OWNER` and `MANAGER` catalogue roles.
3. Public catalogue reads wait for Phase 2 eligibility.
4. `0003-services-staff-schedules` adds only the three service indexes in Phase 1.
5. No dependency is added.
6. No staff, schedule, appointment, payment, rating, notification, or frontend implementation begins.

If any item is rejected, the canonical specification must be amended before code or Atlas mutation.
