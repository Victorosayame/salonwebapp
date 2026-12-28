# SPEC 0005 Phase 2 staff management

**Implementation date:** 2026-12-28

**Verification resumed:** 2026-12-29

## Implementation

Staff profiles start pending. An owner or manager uses the existing invitation route to bind a pending profile to a same business STAFF membership. The membership retains the sole authoritative profile ID. Resend and reissue preserve that link and keep the existing proof invalidation rules. Successful password, email, and TOTP proofs activate the profile and membership and issue the first session in one transaction.

Profile deactivation hides the professional from the directory. It preserves the account, membership, profile and assignment IDs. Membership suspension and revocation use the existing authorization lifecycle and session invalidation. Direct administrative activation cannot bypass the invitation flow.

Assignment writes use the current profile ETag. Embedded assignments preserve the same relationship ID across updates, retain at most 100 relationships per profile, and accept durations from 15 through 480 minutes in increments of 15. An assignment takes no price. Public prices come from services in integer kobo. The catalogue write counter serializes assignment writes with service and category state changes.

The existing browser invitation form loads pending profiles when STAFF is selected and sends the selected profile ID with the invitation. The staff management API remains the entry point for creating a pending profile.

## API

| Surface | Contract |
|---|---|
| `GET /api/v1/admin/staff` | Owner or manager list with status, cursor and limit. |
| `POST /api/v1/admin/staff` | Owner or manager creates a pending profile. Session and CSRF are required. |
| `GET /api/v1/admin/staff/:id` | Scoped detail and profile ETag, including embedded assignments. |
| `PATCH /api/v1/admin/staff/:id` | Metadata and post-onboarding profile lifecycle, with `If-Match: "staff-profile-<version>"`. |
| `PUT /api/v1/admin/staff/:id/services/:serviceId` | Assignment update with `durationMinutes`, optional `isActive`, and the current profile ETag. |
| `POST /api/v1/business/memberships/invitations` | Existing role policy and proof workflow, with required `staffProfileId` only when the invitation includes STAFF. |
| `GET /api/v1/public/staff[/:slug]` | Safe directory projection with active offerings, assignment durations, and `bookingEligible: false`. |
| `GET /api/v1/public/services[/:slug]` | Active catalogue entries with eligible staff, fixed price, and minimum and maximum assigned duration. |

## Persistence and migration

Migration `0004-staff-profiles` has three named indexes on `staffProfiles`.

| Index | Ordered keys |
|---|---|
| `staff_business_slug_unique` | `{ businessId: 1, slug: 1 }`, unique |
| `staff_business_status_order` | `{ businessId: 1, status: 1, sortOrder: 1, _id: 1 }` |
| `staff_business_assignment_status` | `{ businessId: 1, "serviceAssignments.serviceId": 1, status: 1 }` |

The 42 named definitions and the three applied migration checksums remain the baseline. The new manifest takes the managed total to 45. The checksum for `0004-staff-profiles` is `6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807`. No new dependencies or deployment services are required.

## Verification coverage

- `backend/src/staff/staff-profile.schema.spec.ts` covers duration boundaries and cursor validation.
- `backend/src/database/migrations.spec.ts` covers the additive manifest, original checksums, and replay.
- `backend/test/auth-onboarding-persistence.e2e-spec.ts` uses the retaining HTTP harness and a capture mail adapter. The Phase 2 case covers invite linkage, proof replacement, duplicate linkage, assignment races, activation rollback, successful concurrent activation, public discovery without schedules, lifecycle and session revocation.
- `frontend/e2e/auth.spec.ts` exercises staff profile selection and verifies that the original invitation route receives the selected ID.

## Observed results

The backend unit suite passed all 123 tests across 23 suites. The selected offline HTTP regression suites passed all 45 tests across eight suites. TypeScript, ESLint, and both production builds passed. The invitation form also passed a subsequent frontend lint and production build, including Next.js TypeScript validation. Relative documentation links and `git diff --check` passed.

Both selected Edge tests passed against the loopback build with the simulated API. They covered the new pending profile selection and the existing administration session revocation contract.

The first retaining pass verified the 42-index baseline, the additive fourth migration, all 45 managed definitions, zero creations on replay, and fixture-only cleanup. Both selected cases passed, including real staff activation. Seven other cases were outside that run's filter.

The expanded retaining run encountered an Atlas connection denial following an interrupted run. Owner setup timed out, the remaining cases could not use its authenticated session, and postflight cleanup was unverified for that attempt. The same finalized suite was retried with the dedicated Atlas target.

The finalized Atlas retry passed all three selected cases. It verified owner provisioning, manager authorization, a foreign profile and foreign service rejection, an inactive service rejection, assignment contention, duplicate linkage rollback, reissue proof rejection, real staff activation after an injected rollback, profile archive and reactivation, public discovery without schedules, membership suspension and revocation, session invalidation, and unchanged migration state after run-owned fixture cleanup. Six unrelated cases were outside this filter.

A read-only follow-up found one synthetic business from the interrupted run. A transaction matched its exact randomized slug, verified its only membership belonged to a run-tagged test user with no other membership, then removed nine directly attributable fixture records. The postflight query found zero businesses with that exact fixture identity. The recovery transaction only changed fixture documents.

## Dependency status and remaining evidence

The retaining staff journey supplies SPEC 0003's pending same business profile linkage and activation evidence and closes the staff onboarding dependency identified by SPEC 0004's development acceptance report. Other open criteria in those specifications retain their existing status. Phase 2 does not verify schedule-based eligibility, reservation-aware availability, or staff self-service schedule reads. Production authentication release gates remain open.

Phase 3 still owns schedule eligibility. SPEC 0006 owns actual appointment availability and the specific and any professional reservation flows. SPEC 0004 production gates for trusted HTTPS, live Resend, retention approval, and coordinated release remain open.

## Verification commands

Run the offline suites and quality checks from the repository root:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
$env:NEXT_PUBLIC_AUTH_API_ORIGIN = 'http://localhost:4191'
npm.cmd run build --workspace=frontend
$env:P6_BROWSER_WEB_PORT = '3194'
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts --grep 'staff invitation submits|projected membership ID'
```

The first browser attempt used a build without an API origin. The loopback build addressed that setup error. When the managed web server did not return after the tests ran, the same build was exercised with a separately started server. Run these commands in separate terminals from the repository root:

```powershell
node node_modules/next/dist/bin/next start frontend --hostname localhost --port 3195
```

```powershell
$env:P6_BROWSER_WEB_ORIGIN = 'http://localhost:3195'
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts --reporter=list --grep 'staff invitation submits|projected membership ID'
```

Run the retaining HTTP cases from `backend/` using the dedicated test URI from the root environment:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
$env:STAFF_PHASE2_ATLAS = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts --testNamePattern 'provisions only one owner|links and activates real staff'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts --testNamePattern 'provisions only one owner|links and activates real staff|onboards a manager with TOTP'
```
