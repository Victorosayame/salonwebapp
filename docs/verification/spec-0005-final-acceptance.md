# SPEC 0005 final development acceptance

**Development status:** Complete. Appointment and production release verification remains with the owning specifications.

The acceptance baseline is `be9a50c`, the implementation accepted through Phase 4. The audit compares the [canonical specification](../specs/0005-services-staff-schedules.md) with the [readiness report](spec-0005-readiness.md), [Phase 1 catalogue](spec-0005-phase-1-implementation.md), [Phase 2 staff management](spec-0005-phase-2-implementation.md), [Phase 3 scheduling](spec-0005-phase-3-implementation.md), and [Phase 4 API integration](spec-0005-phase-4-implementation.md). The Phase 4 retaining Atlas and Edge evidence applies to this runtime baseline. Phase 5 adds a focused offline test for the staff reactivation identity write.

## Product and authorization review

| Approved decision | Implementation and boundary |
|---|---|
| Active staff have a login | Login, email verification and invitation activation reuse SPEC 0004. Active operations require an active profile, verified active user, and active same-business STAFF membership referencing the profile through `memberships.staffProfileId`. Pending profiles may be prepared but cannot appear in public discovery. Suspension or revocation removes operational eligibility and revokes affected sessions. |
| One fixed price per service | The catalogue owns NGN integer kobo prices and service buffers. Assignments cannot override price. |
| A specific professional or `ANY` | SPEC 0005 supplies stable public profile IDs and authority to resolve eligibility and duration for each candidate. Requests, selection and reservation are SPEC 0006 work. |
| Business and individual hours | The business stores ISO weekly opening intervals and dated closures. A staff schedule stores weekly hours, breaks, and dated leave or custom hours. Effective windows intersect business and staff hours and subtract exclusions. |
| Owner-managed categories | Categories remain embedded in the business. Owners and managers retain the accepted management permissions. |
| Staff-specific durations | Each bounded assignment stores an explicit duration from 15 to 480 minutes in 15-minute increments. |
| Commission and payroll deferred | These remain outside the implemented scope. |
| Optional deposits, NGN, 15-minute grid, Africa/Lagos | Business defaults and service overrides are persisted and validated. Booking-time policy selection and amount snapshots belong to SPEC 0006. Node `Intl` handles the business IANA timezone. Intervals and service buffers retain the 15-minute grid. |
| Future ratings | Staff profile, membership and assignment identifiers remain stable. Two-way ratings and verified guest submission belong to SPEC 0007. |

The [Phase 4 API inventory](spec-0005-phase-4-implementation.md#api-inventory-and-authorization) covers the public, owner, manager and linked-staff surfaces. Protected reads derive the tenant and role from a live session. Writes require session CSRF and apply tenant scope to all target records and references. STAFF may read their own linked active membership's schedule. Another staff profile is hidden. Public queries use the configured active business and allowlist the response. Account identifiers, roles, audit metadata, absence reasons and schedule internals are private. Public directory visibility requires eligible catalogue and staff links but works without a schedule. The internal dated eligibility check additionally requires a valid working window. Actual availability also requires the SPEC 0006 policies and reservation checks.

## Acceptance criteria

| Criterion | Implementation and evidence | Disposition |
|---|---|---|
| AC-01 | `CatalogueController`, `CatalogueService`, category and service DTO/domain validators. Phase 1 schema, HTTP and retaining tests exercise fixed price, deposit overrides, protected lifecycle writes, and repricing validation. Phase 4 exercises live owner and manager catalogue access. | Accepted |
| AC-02 | `StaffService.assign` and `validDuration` store and validate staff-level durations. Phase 4 real staff fixtures offer one catalogue service at one price with two different durations, across public list pages and the detail range. | Accepted |
| AC-03 | Protected lookups scope references by `businessId`. Indexed uniqueness protects tenant slugs, membership links and the single schedule per profile. Embedded category and assignment writes serialize through the business document. Phase 1 and 4 verify scoped reads, foreign IDs, duplicate links, and concurrent writes. | Accepted |
| AC-04 | Existing SPEC 0004 proofs activate the exact linked same-business STAFF membership and pending profile. Phase 2 and 4 retaining journeys cover missing or foreign links, duplicate link rejection, and genuine staff activation. | Accepted |
| AC-05 | Invitation reissue, proof rejection, concurrent activation, injected rollback, profile lifecycle, suspension and revocation exercise the retaining onboarding harness. The final offline test exercises the reactivation identity write order and refusal. | Accepted for SPEC 0005 |
| AC-06 | `DirectoryService` resolves active business, account, membership, profile and active offerings. `SchedulingService.isStaffServiceEligible` adds working windows, duration and buffers. Phase 3 and 4 exercise discovery without a schedule, closure boundaries, and loss of eligibility on suspension or catalogue deactivation. | Accepted for SPEC 0005 |
| AC-07 | Directory responses provide allowlisted profile fields, assignment durations and a service duration range. Phase 4 compares projected durations and the actual closing boundary. | Public projection accepted. Specific and `ANY` booking selection remains with SPEC 0006. |
| AC-08 | `working-time.ts` and scheduling DTOs enforce ISO weekdays, aligned half-open intervals, valid exception dates and non-overlap. Unit tests cover adjacent intervals, closed days and gaps. | Accepted |
| AC-09 | `effectiveWorkingWindows` intersects the two calendars and subtracts breaks, full and partial closures and staff absences. Domain unit tests and the Phase 3/4 retaining eligibility checks cover the resulting windows. | Accepted |
| AC-10 | Schedule and business hours ETags guard replacements. The live tests verify competing schedule updates, a stale response and rollback of the attempted business write. The scheduling, catalogue and authorization writers provide the conflict points described below. | Mutation side accepted. Actual booking races belong to SPEC 0006. |
| AC-11 | Session and CSRF guards, live membership roles, scoped lookups, explicit projections and CORS. Offline HTTP regressions and the Phase 4 retaining role and tenant checks include OWNER, MANAGER, linked and unrelated STAFF, anonymous requests and exclusion of sensitive fields. | Accepted |
| AC-12 | Catalogue, staff and assignment lifecycle changes retain IDs. Authorization changes retain the membership and authorization history. Phase 2 and 4 retaining tests verify stable assignment and profile identity and soft lifecycle behavior. Schedule replacement preserves its document ID and scoped unique relationship. | Accepted for current records. Appointment and payment history verification belongs to SPEC 0006 and 0007. |
| AC-13 | Independent manifests preserve the original index definitions and migration checksums. Unit migration tests cover changed checksum rejection and replay creating zero indexes. Phase 4 verified all 46 definitions and five ledger records and checksums before and after cleanup. | Accepted |
| AC-14 | Phase 4 retaining HTTP and Edge integration plus Phase 5 focused unit coverage, offline HTTP, TypeScript, ESLint, build and documentation checks. | Development gates only. SPEC 0004 production gates remain open. |
| AC-15 | Replacement is effective on the current local date only. Phase 3/4 reject future and retrospective replacements. Scheduling unit tests cover Lagos midnight, UTC conversion, ambiguous wall times and nonexistent times. | Accepted |

## Data and migration baseline

The retained target is `salon_test_002`. The Phase 4 preflight and postflight verified 46 managed definitions and five unchanged ledger records. The two core and authentication migrations accounted for 39 definitions. Catalogue, staff and schedules added 3, 3 and 1 respectively. Phase 5 does not require a new Atlas connection or migration. The source comparison and manifest tests confirm the baseline still applies.

| Migration | Managed total after apply | Manifest checksum |
|---|---:|---|
| `0001-core-indexes` | 9 | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| `0002-auth-indexes` | 39 | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |
| `0003-services-staff-schedules` | 42 | `131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd` |
| `0004-staff-profiles` | 45 | `6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807` |
| `0005-staff-schedules` | 46 | `b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4` |

Stable references are the tenant-scoped `serviceId`, `staffProfileId`, membership ID and embedded assignment ID. Lifecycle or schedule changes update the existing records. SPEC 0006 must snapshot the service identity, name, price, selected assignment duration, buffers, and staff display name to preserve historical appointments. SPEC 0007 must validate payment and rating relationships against the completed or authoritative appointment using tenant-scoped stable IDs and verified guest proof where applicable. A later service or staff edit must not rewrite historical snapshots.

## SPEC 0006 implementation handoff

| Reuse | Responsibility for appointments |
|---|---|
| `SchedulingService.isStaffServiceEligible`, active membership linkage and bounded assignments | The helper currently checks one service at one local start. Within the booking transaction, resolve the selected candidate's active assignment for every ordered service, then calculate the complete occupied interval. For `ANY` try candidates in the approved `sortOrder`, profile ID order. Persist the actual stable profile ID. |
| `effectiveWorkingWindows`, `serviceFitsWindow`, and `localClockInstants` | Reuse the domain rules for local dates, business hours, breaks, closures and leave. Validate explicit booking offsets and check the occupied span against one effective window. Include buffer rules from SPEC 0006. |
| `Business.currency`, `Business.depositSettings`, catalogue `priceKobo`, buffers and `depositPolicy` | Resolve each policy from its override or the business default. Sum the selected services using integer kobo and approved basis-point arithmetic. Snapshot amounts, buffer values and selected assignment durations under the same fences. |
| `fenceBusiness`, `UserRepository.lockActiveIdentity`, `fenceMembership`, schedule revision and `reservationFence` | Use real writes inside slot-creating or moving transactions. The [Phase 3 fence matrix](spec-0005-phase-3-implementation.md#write-fence-coverage) maps every current writer and the exact contended documents. |
| Session and CSRF guards, current membership and trusted tenant context | Reuse these protections for staff booking management. Implement tenant-scoped guest access according to SPEC 0006. |
| `DirectoryService` and public read DTOs | Use for discovery. Availability and holds must validate authoritative transactional booking inputs. |

1. In hold creation, direct booking, hold conversion, and rescheduling, acquire writes in this order. Lock the active business document, selected active user, selected same-business membership, and selected schedule. Use stable ObjectId ordering when locking multiple documents of one type. The existing auth helpers increment internal versions. Conditionally increment the schedule's `reservationFence` on its scoped ID and expected revision. Booking fence writes leave schedule and business-hours ETags alone.
2. Re-read and validate authoritative business, account, membership role and profile link, assignment, service, category, price, deposit and schedule data in the same session. Check active status, booking policy, duration, windows and reservation state. Staff-only global status changes can write the user without touching the business, so the selected user write is required. Business status, settings and future eligibility writers must keep using a shared real write on the authoritative document.
3. Claim or move the complete 15-minute slot set within the same transaction using the SPEC 0006 unique reservation keys. Use the existing transaction retry policy and validate against fresh state on retry. After a slot conflict aborts an `ANY` attempt, start a fresh transaction for any next candidate. Prove both commit orders for competing catalogue, schedule and authorization changes. Verify that an incompatible schedule change never silently cancels, moves, or rewrites a confirmed appointment.

Before appointment write enablement, SPEC 0006 still needs conflict handling for confirmed appointments, explicit booking offset acceptance for ambiguous local times, pending-payment expiry policy, and customer-initiated cancellation and reschedule details. Existing holds use the five-minute policy in SPEC 0006. Overnight intervals, recurring schedule history, future-dated recurring replacements, exception-retention policy, image storage, and broader dashboard workflows remain outside this development slice.

## Remaining cross-specification obligations

- SPEC 0003's same-business staff linkage and operational access have evidence through real onboarding. General protected business and membership administration, protected business deactivation, guest identity behavior, and end-to-end historical reference checks retain their existing status. [SPEC 0003 acceptance](spec-0003.md)
- SPEC 0004's staff activation dependency has development evidence. Trusted HTTPS browser verification, live Resend delivery, audit retention approval, and coordinated deployment and rollback rehearsal all remain open. [SPEC 0004 acceptance](spec-0004-final-acceptance.md)
- SPEC 0007 owns payments, notifications and two-way ratings. Ratings require verified completed appointments, one rating per direction, private tenant-scoped staff-to-customer ratings, and verified guest participation without customer accounts. Moderation, publication, submission windows and aggregates still require SPEC 0007 decisions. [SPEC 0007 roadmap](../specs/0007-payments-reviews-notifications.md)

## Verification

Reused evidence comes from the named phase reports above, which record exact Atlas and browser commands. In the latest accepted Phase 4 run, the three onboarding journeys, two catalogue cases, 16 simulated Edge tests and three retaining Edge journeys passed. Phase 5 runs the local gates below against the audit checkout. The two new cases in `backend/src/staff/staff.service.spec.ts` assert business → selected user → profile writes and verify that a failed identity fence leaves the profile inactive. They do not simulate MongoDB races.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
node -r reflect-metadata -e "const manifests=require('./backend/dist/database/core-indexes'); const {createHash}=require('node:crypto'); for(const name of ['coreIndexManifest','authIndexManifest','spec0005IndexManifest','staffIndexManifest','scheduleIndexManifest']) { const data=manifests[name](); console.log(name,createHash('sha256').update(JSON.stringify(data)).digest('hex')); }"
git diff --check
git diff --exit-code be9a50c -- backend/src/database package.json package-lock.json backend/package.json frontend/package.json
```

| Phase 5 check | Actual result |
|---|---|
| Backend unit tests | 139 passed across 25 suites, including both reactivation fence cases and the existing migration and scheduling suites. |
| Offline HTTP regression | 48 passed across 8 suites. |
| TypeScript, ESLint, production builds | Passed in both workspaces. |
| Migration baseline | All five checksums computed from the fresh build. No database source, package manifest, or lockfile diff against `be9a50c`. The latest live verification remains the Phase 4 preflight and postflight. |
| Documentation and Git checks | Acceptance IDs, local document links and whitespace checks passed. |

The audit found no application defect requiring a runtime change. Phase 5 changed the acceptance documentation and added the focused offline regression test. It made no database writes and reused the accepted Atlas and browser evidence.
