# SPEC 0006 Phase 4 implementation and verification

**Status:** Phase 4 implemented and verified for development review. Phase 3 remains the accepted baseline pending developer acceptance of this report. No production release is claimed.

## Approved scope and schema additions

The developer approved `scheduleHistory[].staffSnapshot` and `statusHistory[].completionParticipants` before application changes. These strict embedded objects add no collection, index, migration record, dependency or backfill. The baseline remains 57 managed indexes and six unchanged migration records and checksums.

Every newly accepted reschedule records the former profile id, appointment display snapshot, interval and ordered service snapshots in the same transaction. Historical display names come from the appointment's existing snapshot, never today's profile name. Every newly accepted completion records the actual final serving profile, global user and tenant membership. The completion actor is retained separately. The customer and tenant relationships remain on the stable appointment. Participant identifiers are server resolved, never client input.

History is append only. Document validation rejects changes or truncation of stored history. Generic Mongoose updates cannot rewrite history or use update pipelines to bypass this boundary. Controlled management persistence validates the complete candidate then performs a native collection compare and swap under the transaction. Legacy missing fields remain absent, project as null, and do not establish verified rating relationships. No historical identifiers grant current privileges.

## Implemented endpoints and authorization

All routes are under `/api/v1`, use current sessions and trusted tenant context, and return Cache-Control no-store. PATCH operations require existing session CSRF and exact strong `If-Match: "appointment-<eventVersion>"`. Detail and mutation responses return ETag. Unknown fields and client ownership, financial or participant claims are rejected.

| Route | Contract |
|---|---|
| GET /admin/appointments | Status, staffProfileId, from and to, needsReview, limit and cursor. Sort ascending startAt and id. Default 25, maximum 100. |
| GET /admin/appointments/:id | Authorized detail and current event version. Foreign and unrelated assigned staff resources are hidden. |
| PATCH /admin/appointments/:id/status | Target status and controlled reason, optional MANAGER_EXCEPTION notice override. |
| PATCH /admin/appointments/:id/reschedule | New explicit offset startAt and/or specific staffProfileId, optional manager notice override. No service editing. |

OWNER and MANAGER manage lifecycle, no shows and exceptions. RECEPTIONIST retains desk read and reschedule authority but gains no status transition permissions. Assigned STAFF can read their own appointments and start or complete only. CUSTOMER and guest credentials grant no administrative access. Current user and active membership are rechecked; supplied actor roles alone are insufficient. STAFF projections omit customer contact and history participant identities. Desk projections omit raw documents, grant credentials and idempotency digests.

Date filters are paired inclusive from and exclusive to timestamps with explicit offsets and at most 31 days. Opaque cursors bind tenant, current membership, filters, start and id. They cannot change tenant or assignment scope. needsReview filtering additionally requires OWNER or MANAGER and a bounded date range. It derives unresolved visits with lost profile, membership or global account eligibility. PENDING and PENDING_PAYMENT remain identifiable through status filters and require explicit resolution.

## Lifecycle matrix

| From | Destination | Phase 4 rule |
|---|---|---|
| PENDING | CONFIRMED | Owner or manager confirms, required financial conditions satisfied |
| PENDING, PENDING_PAYMENT, CONFIRMED | CANCELLED | Authorized reason, configured cancellation notice or explicit manager exception |
| CONFIRMED | IN_PROGRESS | Owner, manager or assigned staff, at or after scheduled start, serving identity still operational |
| CONFIRMED | NO_SHOW | Owner or manager, server time at or after start plus exactly 15 minutes |
| IN_PROGRESS | COMPLETED | Owner, manager or assigned staff, recorded start required, serving participants resolved and fenced |
| IN_PROGRESS | CANCELLED | Exceptional manager reason and applicable explicit notice exception |
| COMPLETED, CANCELLED, NO_SHOW | None | Terminal |

PENDING_PAYMENT cannot be promoted by these endpoints. Verified payment evidence and its transitions belong to SPEC 0007. No payment records or financial counters are changed. Optional deposits do not obstruct existing automatic confirmation. No automatic pending expiry, penalty, cancellation or reassignment is introduced.

Ordinary cancellation and moves use current configured cancellation notice against the existing appointment start, with equality allowed. Only owner or manager can submit MANAGER_EXCEPTION. Rescheduling is limited to PENDING, PENDING_PAYMENT and CONFIRMED before their original start. Target eligibility, minimum notice, horizon and effective working windows are revalidated. An approved manager override may bypass notice and horizon, never working hours, eligibility or slot uniqueness.

## Transactions, retry and reservation behavior

Lifecycle transactions take actual business writes, sorted user writes and sorted membership writes. Confirmation, start and completion also fence the serving global user and tenant membership. Suspension prevents a new confirmation while explicit cancellation and reassignment remain available. Rescheduling reuses BookingService's business, sorted users, sorted memberships and schedule fence sequence, with authoritative source reads inside the same session. Schedule ETags are unchanged by internal fencing.

Each effective operation requires the expected eventVersion and advances it once. Its stable event id hashes a canonical array of tenant, actor, membership, appointment, original version, operation and normalized input. An identical authorized retry finds that event before repeating effects. Different stale operations return APPOINTMENT_VERSION_CONFLICT. Replay returns the current authorized view and original event id. Ambiguous results are recovered by authorized event lookup. Driver transient work and commit retry handling remains bounded by the existing five attempt and 15 second booking transaction policy.

The existing status and schedule histories supply transactional business audit evidence: actor, controlled reason, time, version and stable event id. Structured transaction logging continues to allow only request id, operation, attempts and safe result code. No contact, proof or private retry credential is logged, and no notification is delivered inside a transaction.

Cancellation releases only BOOKED rows with the exact tenant and appointment ownership, atomically with status and history. It does not change financial evidence or another appointment's rows. Completion and no show retain occupied capacity, including buffers; no temporary expiry is applied to BOOKED rows.

Rescheduling checks that the complete original reservation set has one group, the correct staff and slots, and no expiration. Shared keys remain. Additional target keys are acquired and obsolete owned keys deleted in the same transaction and existing group. Any conflict, invalid input or failed final appointment write restores all original rows and history. Expired HOLD takeover follows the established conditional ownership and logical expiration implementation.

A time only move preserves every service and staff snapshot. Reassignment refreshes actual staff display, assignment ids and assignment durations while retaining ordered services, historical prices, buffers, deposits, confirmation mode, source, contact and participant ids. Old values are appended to scheduleHistory. Guest grant version and original expiry remain unchanged; no management operation issues or extends a token. Secure grant recovery or renewal remains separate scope.

## Confirmed work and security changes

The Phase 3 reverse impact guard remains authoritative for incompatible business hours, staff hours, breaks, closures, leave and routine profile deactivation. Under the existing business fence, incompatible unresolved appointments cause 409 SCHEDULE_HAS_FUTURE_APPOINTMENTS with a safe generic message. Operators must explicitly resolve visits then retry. Compatible changes retain appointments. No private conflict details are exposed to public callers.

Security suspension, revocation and global deactivation remain immediate. Existing visits and owned reservations remain. The protected review filter derives exceptions for tenant management, which may explicitly reassign or cancel under existing policies. No cross tenant mutation or silent resolution occurs.

## Test implementations and commands

List queries reuse existing tenant, status, staff and time indexes with cursor pagination. Full sort support depends on the selected filters; listing all staff and statuses can require a blocking sort. Date filtering and management review are bounded to 31 days, with a five second aggregate execution limit. Review joins use existing tenant and profile membership indexes and global user ids. Review filtering costs more than ordinary listing and does not introduce a materialized exception collection or new index. Large tenant history should use date and status filters; additional index proposals require separate measurement and approval. Appointment and reservation changes remain bounded by the existing full occupied interval limit and complete slot set validation. A reschedule does not run ANY selection or change the ordered service list.

| File | Coverage |
|---|---|
| backend/src/appointments/appointment-management.spec.ts | Exact ETags, notice equality, complete role/state matrix, strict completion evidence, history immutability and legacy hydration |
| backend/test/appointment-management.e2e-spec.ts | Session, CSRF, typed inputs, ETags, bounded pagination and participant, financial and tenant manipulation rejection |
| backend/test/appointment-management-persistence.e2e-spec.ts | Real listing and assignment scope, confirmation, explicit deposit cancellation, notice, overlap and reassignment, original names, rollback, competing lifecycle writes, completion evidence, exact no show boundary, security exceptions, foreign membership rejection, both closure fence orderings and legacy records |

From the root in PowerShell:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/appointments/appointment-management.spec.ts src/appointments/appointments.spec.ts src/appointments/booking.spec.ts
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/appointment-management.e2e-spec.ts test/booking.e2e-spec.ts test/availability.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/appointment-management.e2e-spec.ts
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/appointments/booking.spec.ts
npm.cmd run typecheck
npm.cmd run typecheck --workspace=salon-api
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
npx.cmd prettier --check backend/src/appointments/appointment-management*.ts backend/src/appointments/appointment.schema.ts backend/src/appointments/booking.service.ts backend/src/appointments/booking.module.ts backend/test/appointment-management*.ts
git diff --check
```

From backend with AUTH_PERSISTENCE_TEST_DATABASE set to salon_test_002 and AUTH_PERSISTENCE_REQUIRED set to 1, loading only the existing dedicated URI from the ignored root environment file:

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts test/booking-persistence.e2e-spec.ts test/availability-persistence.e2e-spec.ts test/appointments-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts --testNamePattern 'confirms manually|rejects confirmation'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointment-management-persistence.e2e-spec.ts --testNamePattern 'attributes manager completion'
```

The retaining harness rejects the ordinary application URI and any target other than salon_test_002. It verifies 57 definitions before and after, compares all six ledger rows, and cleans only generated fixture business and user ids. It never drops collections or indexes. A test deliberately corrupting a fixture membership's business restores that test owned record in finally before cleanup.

The manifest and migration source comparison returned exit 0, with no changes to package manifests or the lockfile. Fresh compiled manifest hashes match the accepted baseline:

| Manifest | SHA 256 |
|---|---|
| coreIndexManifest | 9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc |
| authIndexManifest | e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870 |
| spec0005IndexManifest | 131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd |
| staffIndexManifest | 6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807 |
| scheduleIndexManifest | b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4 |
| appointmentIndexManifest | 542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407 |

```powershell
git diff --exit-code -- backend/src/database/core-indexes.ts backend/src/database/migrations.ts package.json package-lock.json backend/package.json frontend/package.json
node -r reflect-metadata -e "const m=require('./backend/dist/database/core-indexes');const h=require('node:crypto');for(const k of ['coreIndexManifest','authIndexManifest','spec0005IndexManifest','staffIndexManifest','scheduleIndexManifest','appointmentIndexManifest'])console.log(k,h.createHash('sha256').update(JSON.stringify(m[k]())).digest('hex'))"
```

## Actual verification results and corrected defects

The first focused HTTP run passed 31 cases across management, booking and availability. The initial restricted Atlas attempt timed out in setup and supplies no transactional evidence. The first outside sandbox management run passed 16 cases and failed one legacy hydration case against the old currency default, then completed retaining cleanup. The corrected expanded retaining run passed all 60 cases across four suites in 982.042 seconds: 20 management, 34 booking, four availability and two persistence cases. All retaining preflight, postflight and fixture cleanup checks passed. The later added confirmation suspension case was separately verified below, so all 21 current management cases have retaining evidence across these runs. Two final confirmation cases passed in 69.908 seconds, with 19 unrelated cases intentionally filtered out. The final manager completion and historical access case passed in 68.104 seconds, with 20 unrelated cases filtered out. It proves that historical participant evidence remains intact while current suspension denies access.

The initial full unit regression passed 176 cases across 30 suites; final focused runs passed 25 cases across three suites and all 13 booking credential cases, including the added signing configuration gate. The full HTTP regression passed 79 cases across 11 suites in 192.873 seconds. The final management HTTP suite passed all 11 cases in 27.412 seconds, including two additional impossible calendar date cases. Together these runs cover all 81 current HTTP cases. Root TypeScript, backend and frontend ESLint, full production builds and the final backend rebuild passed. The final backend lint run had no warnings. Prettier source checks passed. Final local documentation links passed (68 links across nine files), and git diff --check passed. The final full unit rerun passed all 178 cases across 30 suites in 118.612 seconds, including both additional history and signing guard tests. No new browser interface was introduced or browser production gate claimed. The closing request validation, backend TypeScript, ESLint, production rebuild and Prettier checks all passed after the final strict date validators. No checks remain running.

Legacy hydration exposed an existing Mongoose interaction between strict immutable fields and constant defaults. An isolated reproduction confirmed that a constant immutable NGN default made an existing document fail validation. The currency default now applies only to new records, preserving existing values and immutable validation. Focused legacy tests and retaining persistence must verify the corrected behavior. Final request review also added strict ISO calendar validation to prevent impossible dates from rolling into the following month. Initial TypeScript diagnostics caught nested Mongoose document array types; explicit plain history types now preserve the correct data shape. Initial lint diagnostics identified formatting and an unsafe catch type, corrected without weakening rules.

## Acceptance and remaining Phase 5 and Phase 6 work

Phase 4 targets AC 7, 8, 11 and 20 and lifecycle portions of AC 2, 6, 10, 12, 13 and 15. Completion proof supplies the future SPEC 0007 relationship boundary, not rating functionality. The recorded verification supports Phase 4 development review; it does not accept the complete numbered specification or close production release gates automatically.

The repository does not yet define separately approved Phase 5 and Phase 6 implementation scopes. They require explicit assignment. The integration handoff includes client consumption of the protected management contracts and any separately approved guest grant renewal or recovery flow. The final acceptance handoff includes complete SPEC 0006 criterion mapping, the full customer and operator journey, and coordinated release evidence with the existing SPEC 0004 gates. No full administrative dashboard, public booking frontend, payment provider, refund handling, ratings or notification delivery has been implemented here. Guest grant recovery and policy changes require their owning scope. Existing directory bookingEligible flags remain unchanged. Later financial writes must preserve paymentVersion comparisons and verified evidence, and future ratings must reject missing legacy participant proof.

Signing key configuration remains required before enabling booking writes. No actual key was added to environment files or documentation. All four SPEC 0004 production release gates remain open: trusted HTTPS browser and assistive technology verification, live Resend delivery, audit retention approval, and coordinated deployment and rollback rehearsal. No commit or push was performed.

## Changed files

| Area | Paths |
|---|---|
| New management application and unit coverage | backend/src/appointments/appointment-management.controller.ts, appointment-management.dto.ts, appointment-management.service.ts, appointment-management.spec.ts |
| Existing application and credential coverage | backend/src/appointments/appointment.schema.ts, booking.service.ts, booking.module.ts, booking.spec.ts |
| New HTTP and retaining coverage | backend/test/appointment-management.e2e-spec.ts, appointment-management-persistence.e2e-spec.ts |
| Architecture and specification contracts | docs/architecture/api-contracts.md, database-design.md, security.md, system-architecture.md; docs/specs/0006-appointment-engine-slot-reservations.md, 0007-payments-reviews-notifications.md |
| Status and evidence | README.md, docs/README.md, docs/verification/spec-0006-phase-4-implementation.md |

Booking credential tests cover missing signing configuration for management writes. No package manifest, lockfile or migration file changed. No files were removed.
