# SPEC 0005 Phase 4 API integration

Phase 4 integrates the accepted catalogue, staff, and scheduling APIs with SPEC 0004 authentication. The managed database baseline is 46 index definitions and five migration records. Phase 4 uses the existing collections and introduces no migration or dependency.

## API inventory and authorization

All routes are relative to `/api/v1`. Owner and manager permissions require a live membership in the resolved business. All management mutations require the session cookie and CSRF proof. Protected responses use `Cache-Control: no-store`.

| Method and path | OWNER | MANAGER | STAFF | Request and result |
|---|---|---|---|---|
| `GET /public/services` and `GET /public/staff` | Public | Public | Public | `cursor`, `limit`. Returns `{ items, nextCursor }`. |
| `GET /public/services/:slug` and `GET /public/staff/:slug` | Public | Public | Public | Valid slug. Returns an allowlisted detail or scoped 404. |
| `GET /admin/service-categories` | Yes | Yes | 403 | `isActive`, `cursor`, `limit`. Includes lifecycle and category version. |
| `POST /admin/service-categories` | Yes | Yes | 403 | Category identity and metadata. Returns 201 and the category ETag. |
| `PATCH /admin/service-categories/:id` | Yes | Yes | 403 | Metadata or lifecycle change, with category ETag in `If-Match`. |
| `GET /admin/services` | Yes | Yes | 403 | `categoryId`, `isActive`, `cursor`, `limit`. Returns managed service DTOs. |
| `GET /admin/services/:id` | Yes | Yes | 403 | Returns scoped service DTO and ETag. |
| `POST /admin/services` | Yes | Yes | 403 | Catalogue identity, category, price in kobo, and optional catalogue settings. Returns 201 and service ETag. |
| `PATCH /admin/services/:id` | Yes | Yes | 403 | Allowed catalogue or lifecycle fields, with service ETag in `If-Match`. |
| `GET /admin/staff` | Yes | Yes | 403 | `status`, `cursor`, `limit`. Returns profiles and bounded assignment summaries. |
| `POST /admin/staff` | Yes | Yes | 403 | Creates a pending profile. Returns 201 and profile ETag. |
| `GET /admin/staff/:id` | Yes | Yes | 403 | Returns scoped profile, assignments, and ETag. |
| `PATCH /admin/staff/:id` | Yes | Yes | 403 | Metadata or lifecycle change using the profile ETag. |
| `PUT /admin/staff/:id/services/:serviceId` | Yes | Yes | 403 | Changes one assignment with explicit `durationMinutes`, optional `isActive`, and the profile ETag. |
| `GET /admin/business/hours` | Yes | Yes | 403 | Returns the local weekly hours, dated closures, timezone, and hours ETag. |
| `PUT /admin/business/hours` | Yes | Yes | 403 | Replaces the weekly hours and dated closures using the hours ETag. |
| `GET /admin/staff/:id/schedule` | Yes | Yes | Linked self | Returns the scoped schedule or `configured: false`, with a schedule ETag. A foreign or unlinked profile is hidden. |
| `PUT /admin/staff/:id/schedule` | Yes | Yes | 403 | Replaces recurring hours, breaks and exceptions using the schedule ETag. |
| `POST /business/memberships/invitations` | Per SPEC 0004 | Per SPEC 0004 | 403 | The existing onboarding entry point. A STAFF invitation requires a same-business `staffProfileId` and the existing proof flow. |

List responses use the default limit of 25 and maximum of 100. Categories, staff and the public directory sort by ascending `sortOrder` and `_id`. The management service list sorts by descending `updatedAt` and `_id`. Cursors are opaque and malformed encoded values return `INVALID_CURSOR`. Invalid DTOs use a domain input code. Invalid or missing proof returns 401 or 403 as appropriate. Versioned writes return 409 for stale ETags, and scheduling rule violations return 422. Valid foreign ObjectIds do not grant access. The configured public business slug and the authenticated membership supply tenant scope.

Public service projections contain identity, description, imagery, category slug, fixed NGN price, and the range of assignment durations. Public staff projections contain profile identity, biography, specialties, imagery, and active offerings with individual durations. They exclude account and membership identifiers, roles, private absence reasons, actor stamps, and revision fields. Public discovery can list an active professional without a schedule and carries `bookingEligible: false`. The internal dated eligibility check uses effective working windows and the assigned duration plus service buffers. The actual appointment availability API belongs to SPEC 0006.

## Defects corrected

- Express parses JSON before route DTO validation. Malformed JSON on protected catalogue, staff, and schedule routes now uses the matching domain input code and includes the request ID. Oversized bodies use HTTP 413 with `REQUEST_BODY_TOO_LARGE`. Existing authentication parser codes are preserved.
- Staff profile reactivation now takes an actual write on the linked active user document through `UserRepository.lockActiveIdentity` after acquiring the business write and verifying the account. A concurrent global suspension therefore forces retry or revalidation before reactivation. Membership changes already write the business document. This uses the existing transaction retry policy and does not change the profile and membership identifiers or expand managerial permissions.

## Acceptance and evidence

- `backend/test/auth-onboarding-persistence.e2e-spec.ts` runs the existing owner, manager and linked staff onboarding scenarios with the Phase 4 retaining assertions. It compares the two public directory pages, public and managed prices and durations, schedule-based eligibility, and stable identifiers through catalogue and authorization changes.
- `backend/test/service-catalogue.e2e-spec.ts` verifies the error envelope for malformed JSON at all three management domains alongside the existing session, CSRF and CORS checks.
- `backend/test/service-catalogue-persistence.e2e-spec.ts` exercises scoped catalogue changes and concurrent versioned writes using the retaining service harness.
- `frontend/e2e/auth.spec.ts` exercises account and invitation behavior against an API simulation. `frontend/e2e/auth-retaining.spec.ts` uses the built Next.js and NestJS applications and the test mail adapter for the real authentication journeys.

| Acceptance | Evidence |
|---|---|
| AC-01, AC-03, AC-11 | HTTP guards, scope, CSRF and CORS tests. Retaining tests use a genuine owner, manager and linked staff session, exercise malformed requests and reject foreign staff/service IDs. |
| AC-02, AC-06, AC-07 | Retaining public discovery and working-window checks compare the advertised duration against the assigned duration and a real closure boundary. Catalogue price comes from the service record. A live staff profile can appear before schedule setup. |
| AC-04, AC-05 | Existing retaining invitation journey verifies foreign and superseded proofs, concurrent activation, rollback, and one authoritative profile link. |
| AC-08–AC-10, AC-15 | Unit tests exercise interval arithmetic, timezone boundaries and closures. Retaining HTTP checks cover schedule writes, current local effective date, stale ETags, transaction rollback and changes in eligibility. |
| AC-12 | Retaining tests compare stable assignment IDs and exercise catalogue, profile and membership lifecycle changes. Appointment and payment references carry forward to their respective specs. |
| AC-13, AC-14 | Five-record ledger equality and all 46 index definitions checked before and after retaining fixtures. Unit migration replay and regression gates supplement live verification. |

The Phase 3 [write fence matrix](spec-0005-phase-3-implementation.md#write-fence-coverage) remains the reference for catalogue, category, assignment, schedule and authorization writers. Reactivation also takes the selected identity write. ETags track client revisions independently of internal fence increments. Next.js continues to use cookie credentials, `/auth/csrf`, and machine-readable errors. The HTTP CORS checks cover `If-Match` and credentialed requests. A future management client can read the exposed `ETag` headers and supply a fresh session proof for edits. The existing authentication client continues to serve the current account and invitation flows.

## Verification commands

Run these from the repository root.

```powershell
npm.cmd run typecheck
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
$env:NEXT_PUBLIC_AUTH_API_ORIGIN = 'http://localhost:4191'
npm.cmd run build
$env:P6_BROWSER_WEB_PORT = '3195'
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts --reporter=dot
git diff --check
git diff --exit-code -- backend/src/database package.json package-lock.json backend/package.json frontend/package.json
```

Run the guarded retaining test from `backend/`. The Phase 4 lane verifies the existing index and ledger baseline instead of applying migrations. Fixture scope and cleanup use the existing run-tagged harness.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
$env:SPEC_0005_PHASE4_ATLAS = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts --testNamePattern 'provisions only one owner|links and activates real staff|onboards a manager with TOTP'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=90000 --runTestsByPath test/service-catalogue-persistence.e2e-spec.ts
```

Run the retaining Edge suite from the root after building for the loopback test API shown above.

```powershell
$env:NODE_ENV = 'production'
$env:P6_REAL_BROWSER = '1'
$env:P6_BROWSER_WEB_PORT = '3192'
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=.env node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth-retaining.spec.ts
```

## Actual verification results

| Check | Result |
|---|---|
| Workspace TypeScript | Passed. |
| Backend unit tests | 137 passed in 24 suites, including migration replay, scheduling arithmetic, and authorization lifecycle. |
| Offline HTTP | 48 passed in eight suites, including the three malformed JSON regressions and existing authentication, catalogue, public business, and database target checks. |
| Edge with simulated API | All 16 tests passed. The test cases also passed when rerun with `P6_BROWSER_WEB_ORIGIN=http://localhost:3195` against the already running built frontend. The Playwright-managed Windows server took a separate stop to release the first runner. |
| Retaining Edge | Three real Next.js and NestJS journeys passed on `salon_test_002`. They covered email and invite acceptance, TOTP enrolment and replacement, session revocation, password reset, and password change. The browser fixture verified the authentication index baseline and equality of the complete ledger after cleanup. |
| Retaining catalogue | Both cases passed on `salon_test_002`, covering tenant isolation, preserved IDs, one winning concurrent update, replay with zero index creation, and fixture cleanup. |
| Retaining Phase 4 HTTP | All three selected journeys passed on `salon_test_002`. Six cases were outside the filter. Verified real owner, manager, and two linked staff accounts, fixed price with different assignments, cursor traversal, the closure boundary, role and tenant isolation, and stale schedule rollback. All 46 managed definitions and the five original ledger records and checksums passed preflight and postflight. |
| ESLint | The first pass flagged an implicit ObjectId conversion in the new test. After making it explicit, both workspaces passed. |
| Production builds | Next.js and NestJS passed. |
| Git and documentation | Tracked and new file whitespace and local Markdown links passed. Migration sources, dependency manifests and the lockfile have an empty diff. |

The first retaining Phase 4 run passed owner and manager onboarding. The extended staff journey exceeded its original 180-second test deadline. The successful rerun gave that journey 300 seconds and preserved the existing deadlines for the baseline cases.

## Remaining dependencies and handoff

SPEC 0003 same-business STAFF linkage and activation have evidence from real onboarding. Its general business and membership administration routes and protected business deactivation remain outside this slice. Guest booking and appointment history evidence still depend on SPEC 0006. Historical payment references depend on SPEC 0007. See the [SPEC 0003 acceptance report](spec-0003.md).

SPEC 0004's development staff activation dependency has real onboarding evidence. The four production gates remain open: trusted HTTPS browser verification, live Resend delivery, audit retention approval, and coordinated deployment and rollback rehearsal. See the [SPEC 0004 final acceptance report](spec-0004-final-acceptance.md).

SPEC 0006 must take real business, user, membership and schedule writes in the agreed order, revalidate authoritative inputs in the same transaction, and test both commit orders against eligibility changes. It owns slot reservations, actual availability, selection for a specific professional or `ANY`, and conflict handling for existing confirmed appointments. SPEC 0007 owns two-way ratings. SPEC 0005 Phase 5 remains the separate verification and documentation closeout.
