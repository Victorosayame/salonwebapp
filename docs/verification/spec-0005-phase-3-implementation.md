# SPEC 0005 Phase 3 scheduling

## Scheduling contract

The protected schedule API replaces an entire business calendar or staff schedule using the current ETag. Business hours and closures live on the existing business document. A professional has one current schedule. Hours are interpreted in the business IANA timezone, which defaults to `Africa/Lagos`. A recurring replacement is effective on the current business-local date. Future closures, holidays and leave use dated exceptions. Older recurring versions are not retained.

Weekly schedules require the seven ISO weekdays. An empty interval list closes that weekday. Intervals are half-open, align to 15 minutes, and can be adjacent. Only an interval end may use `24:00`. A date can carry one bounded closure or staff exception with multiple intervals. Full-day closures and full days off use empty lists. Time off subtracts its intervals. Custom hours replace the staff member's recurring hours for the date and remain subject to business hours and applicable breaks and closures. Reasons remain on protected staff schedule responses.

The scheduling service intersects working windows and subtracts all applicable exclusions. Its date-specific eligibility check verifies the business, verified user, active STAFF membership, profile, service, category and assignment. It checks that the assigned duration and catalogue buffers fit one continuous effective window. Missing or invalid schedules, nonexistent wall times and ambiguous times fail closed. Node's built-in `Intl` resolves local dates and UTC instants. The public directory stays independent of this dated check. The public Phase 2 `bookingEligible: false` flag continues to signal that customers cannot place appointments through the directory.

## Protected API and storage

| Route | Read | Replacement |
|---|---|---|
| `/api/v1/admin/business/hours` | OWNER or MANAGER. Returns business timezone, seven days, dated closures and ETag. | OWNER or MANAGER with session CSRF. Send `openingHours`, `closures` and `If-Match: "business-hours-<version>"`. |
| `/api/v1/admin/staff/:id/schedule` | OWNER, MANAGER, or linked active STAFF reading their own schedule. Missing setup returns `configured: false` and ETag `"schedule-0"`. | OWNER or MANAGER with session CSRF. Send `timezone`, `effectiveFromLocalDate`, `weeklyRules`, `breaks`, `exceptions` and `If-Match: "schedule-<version>"`. |

Business storage adds `closures` and `hoursVersion` with backward-compatible defaults. Staff schedule storage carries tenant and stable staff IDs, timezone, effective local date, weekly hours, breaks, date exceptions, actor stamps, a client revision and an internal `reservationFence`. The only new managed index is the unique `schedule_business_staff_unique` on ordered keys `{ businessId: 1, staffProfileId: 1 }` in the additive `0005-staff-schedules` migration. No schedule pagination or cross-professional administration query was added that needs a second index.

## Write fence coverage

| Input or mutation | Authoritative writes and required contention |
|---|---|
| Business recurring hours or dated closures | Transaction increments the business's existing internal `catalogueWriteVersion` and writes the new calendar and `hoursVersion` on that same document. |
| Business status | Business status lives on the business document. Provisioning inserts it. A future status editor must update that exact tenant document with a real state write in its transaction. There is no status editing route in this phase. |
| Service pricing, buffers, deposit policy or status | Existing catalogue transaction increments business `catalogueWriteVersion` and saves the service. |
| Category status | Existing catalogue transaction increments business `catalogueWriteVersion` and saves the embedded category. |
| Staff profile status | Staff management writes the business then the profile. Phase 4 reactivation also writes the linked active user before the profile. Invitation activation takes the existing business, identity and membership fences and promotes the pending profile inside the activation transaction. |
| Assignment duration and status | Staff assignment writes the business then saves the staff profile and its embedded assignment. |
| Staff working hours, breaks or leave | Schedule replacement writes the business, then saves the selected staff schedule and increments its ETag revision. |
| Membership suspension or revocation | Authorization lifecycle writes the business and the exact membership, appends authorization history and invalidates sessions. A future booking also takes the existing membership write fence. |
| Global user deactivation | The existing global identity status writer mutates the exact user document and invalidates sessions. When the user owns businesses, it also takes affected business writes in ObjectId order before writing the identity. A staff-only global deactivation may never touch a business or schedule, so the booking must take the selected user write. |

SPEC 0006 must take actual business, selected user, selected membership and schedule writes in that order within the booking transaction. Existing authorization fences increment internal fields on the business and membership, and the existing active identity lock increments the selected user's internal version. The selected schedule must be fenced by a conditional `$inc` on `reservationFence` using its expected revision. Within these writes, re-read all service, configuration, assignment, account and working-hour inputs, and enforce the booking policy and reservations before commit. Use the existing transaction retry policy and resolve write conflicts through fresh validation. A booking fence must leave the schedule and business hours ETags alone.

The business fence groups configuration and eligibility writers for one business, which trades concurrency for simpler correctness. Scheduling writes do not query appointments. SPEC 0006 must verify both commit orderings for schedule and booking races, test deactivation against live booking writes, and define conflict handling for existing confirmed appointments without silently cancelling or modifying them.

## Verification scope

- `backend/src/scheduling/working-time.spec.ts` exercises timezone conversion, midnight, overlaps, adjacent intervals, closed days, full and partial exclusions, duration, and effective working windows.
- `backend/src/database/migrations.spec.ts` checks migration isolation, unchanged staff and earlier checksums, and idempotent replay.
- `backend/test/auth-onboarding-persistence.e2e-spec.ts` reuses the retaining Atlas onboarding journey to exercise operating hours, working hours, fences, stale write rollback, real staff eligibility and the authorization boundary.
- `backend/test/auth-factor-sessions-persistence.e2e-spec.ts` exercises global user suspension and reactivation through the existing authorization lifecycle, including the effects on signed-in sessions.

Production authentication release gates remain open. Public booking transactions, actual appointment availability, and booking-versus-schedule race verification remain in SPEC 0006.

## Verification commands

From the repository root:

```powershell
npm.cmd run typecheck
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

From `backend/` with the dedicated retaining Atlas credential in the repository environment:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
$env:SCHEDULING_PHASE3_ATLAS = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts --testNamePattern 'provisions only one owner|links and activates real staff|onboards a manager with TOTP'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'pages scope, rotates proof, revokes peers'
```

## Verification results

| Check | Result |
|---|---|
| Workspace TypeScript | Passed |
| Backend unit tests | 137 tests passed across 24 suites, including scheduling and migration replay. |
| Offline HTTP regression | 45 tests passed across 8 suites. Covers authentication, password and factor sessions, catalogue, public business, and database target protection. |
| Retaining Atlas scheduling and onboarding | 3 selected journeys passed. 6 cases outside the filter were skipped. The run verified the 45 existing index definitions, retained all four prior ledger records, verified 46 managed indexes after applying the additive migration, and verified replay created zero indexes. Fixture cleanup and postflight verification passed on `salon_test_002`. |
| Retaining Atlas global user and session regression | 1 selected journey passed. 26 cases outside the filter were skipped. The journey verified global suspension and reactivation and the associated session behavior. |
| ESLint | Passed for both workspaces. |
| Production build | Passed for both workspaces. |
| Documentation links and Git whitespace | Passed for modified and new files. |

The additive migration manifest checksum is `b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4`.

## Remaining acceptance criteria

The Phase 3 portion of AC-06 and AC-08 through AC-10, plus AC-15, has automated schedule coverage. SPEC 0006 still owns candidate selection using staff-specific durations (AC-07), booking races against eligibility mutations in both commit orders (AC-10), and the appointment side of stable historical references (AC-12). It also owns conflict handling for confirmed appointments. The SPEC 0004 production authentication release gates remain open.
