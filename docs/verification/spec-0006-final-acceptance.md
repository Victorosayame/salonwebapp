# SPEC 0006 final development acceptance

**Status:** Development complete within the approved appointment backend scope. Final audit of the accepted Phases 1 through 5 baseline, commit `89f4602`. Production release is not approved. SPEC 0007 is not started.

## Audit scope and evidence

The audit maps all 20 canonical criteria and all ten approved policies to implemented contracts and observed verification. Phase 6 adds no functionality, dependencies, schema, indexes or migrations. No application defect requiring a source change was identified. Existing database evidence is reused because application and persistence source are unchanged from the accepted Phase 5 checkout. No Atlas connection or database mutation is performed in Phase 6.

Evidence sources are [readiness](spec-0006-readiness.md), [Phase 1](spec-0006-phase-1-implementation.md), [Phase 2](spec-0006-phase-2-implementation.md), [Phase 3](spec-0006-phase-3-implementation.md), [Phase 4](spec-0006-phase-4-implementation.md) and [Phase 5](spec-0006-phase-5-implementation.md). Those reports retain exact commands, actual results, fixture cleanup and database preflight/postflight evidence. A reused result is historical evidence against unchanged implementation, not a newly executed live test.

Implementation paths below are relative to `backend/src/appointments/`; persistence and HTTP tests are under `backend/test/`. Final command results are recorded separately below. Offline HTTP tests exercise Nest applications and request/response boundaries with test doubles; the accepted connected retaining journeys exercise the assembled modules, real authentication, CSRF, rate limiting and MongoDB transactions. Neither evidence class is represented as a full browser booking journey.

## Complete acceptance mapping

All criteria are satisfied within the approved backend scope, with the explicit registered-account release boundary under AC-1. Phase 6 does not claim optional customer-account login, booking screens or a dashboard release.

| Criterion                                                           | Implementation                                                                                                                                    | Verification evidence and acceptance boundary                                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1: shared rules for guest, registered, staff entered and walk in | `booking.service.ts`, public and assisted controllers share resolution, fences and allocator; authenticated CUSTOMER ownership is server resolved | Phase 3 `booking-persistence.e2e-spec.ts` registered customer actor and guest ownership checks; Phase 5 connected HTTP journeys cover guest, STAFF source and WALK_IN. Customer-only sign-in and an account HTTP release remain a separately scoped increment. |
| AC-2: ordered services and immutable snapshots                      | `appointment.schema.ts`, `appointment.domain.ts`, strict hold intent; append-only schedule history                                                | Phase 1 `appointments.spec.ts`, `appointments-persistence.e2e-spec.ts`; Phase 3 ordered SPECIFIC/ANY conversion cases; Phase 4 immutable history and staff reassignment; Phase 5 connected ordered journey retains original prices after catalogue edits.      |
| AC-3: every occupied quarter hour reserved                          | `deriveTiming`, full occupied span allocation in `booking.service.ts`                                                                             | Phase 1 grid/buffer validation; Phase 3 complete slot-set checks; Phase 5 ordered journey checks all seven BOOKED slots after reassignment. Outer buffers and maximum adjacent buffers are included.                                                           |
| AC-4: one owner per staff slot                                      | Unique tenant/staff/slot index in reservation manifest                                                                                            | Phase 1 duplicate reservation rejection and migration replay; Phase 3 competing hold/direct allocation and Phase 5 reclamation races.                                                                                                                          |
| AC-5: exactly one overlapping booking wins                          | Transactional unique-key acquisition and bounded retry                                                                                            | Phase 3 retaining simultaneous direct bookings, competing holds/direct bookings; distinct adjacent intervals and ANY fallback also verified.                                                                                                                   |
| AC-6: appointment and slots commit together                         | Shared ClientSession, transaction callback and conditional ownership writes                                                                       | Phase 3 injected appointment-insert failure rolls back multi-slot allocation and converted ownership; transient and ambiguous commit recovery cases.                                                                                                           |
| AC-7: failed move preserves original                                | `appointment-management.service.ts` validates and replaces slots in one transaction                                                               | Phase 4 retaining replacement conflict and injected move rollback; old appointment, history and complete owned set remain unchanged.                                                                                                                           |
| AC-8: atomic cancellation, preserved history                        | Versioned status event plus deletion of only owned BOOKED rows                                                                                    | Phase 4 cancellation rollback and explicit deposit cancellation; Phase 5 forced cancellation/confirmation and cancellation/rescheduling in both meaningful orders.                                                                                             |
| AC-9: logical expiration and safe reclaim                           | HOLD expiry comparison includes equality; conditional old-owner takeover, BOOKED expiry null                                                      | Phase 3 exact five-minute boundary, expiry/conversion ordering, old release versus new owner; Phase 5 hold-first and booking-first expired-slot reclamation. No reliance on TTL timing.                                                                        |
| AC-10: idempotent retries, conflicting input denied                 | Scoped digest and original input fingerprint; winner recovery                                                                                     | Phase 3 identical create/hold/convert retries, modified intent rejection and ambiguous commit recovery. Phase 5 replay permission regressions prevent success after authority loss.                                                                            |
| AC-11: actor/state/timing restrictions                              | `appointment.domain.ts`, management authorization, ETag/CAS and serving-identity checks                                                           | `appointments.spec.ts`, `appointment-management.spec.ts`; Phase 4 manual confirmation, assigned start/complete, exact no-show grace, suspended serving identity and legacy handling; Phase 5 duplicate and competing lifecycle events.                         |
| AC-12: required deposit blocks confirmation                         | Deposit snapshots, initial PENDING_PAYMENT, schema and transition guards                                                                          | Phase 3 confirmation/deposit retaining cases and Phase 5 deposit journey: counters remain zero, no paid claim, explicit cancellation. Future verified payment promotion belongs to SPEC 0007.                                                                  |
| AC-13: tenant isolation                                             | Trusted business resolution and tenant-scoped references, reads, fences and proofs                                                                | Phase 1 participant checks; Phase 2 foreign service/staff tests; Phase 4 foreign serving membership rejection; Phase 5 actual foreign session and tenant HTTP denials.                                                                                         |
| AC-14: reference alone reveals no appointment                       | `booking.crypto.ts`, masked lookup, safe projections                                                                                              | Phase 3 tenant/purpose/version/expiry tests; Phase 5 reference-only 401, revoked valid proof masked 404, private response and log assertions.                                                                                                                  |
| AC-15: schedule edit cannot commit stale booking                    | Business, user, membership and schedule fences; unresolved appointment impact checks                                                              | Phase 3 real retaining business/staff schedule editor orderings; Phase 4 reschedule versus scheduling edits in both orders; Phase 5 reuses those accepted results. Compatible changes retain appointments; incompatible changes return 409.                    |
| AC-16: original guest grant can be regenerated safely               | Keyring signing from persisted grant metadata, no plaintext storage; original live version 1 replay only                                          | Phase 3 original replay privilege and revoked/expired rejection; Phase 5 grant revocation and secret persistence/log checks. Expiry is not extended by replay or rescheduling.                                                                                 |
| AC-17: conversion binds original held intent                        | Strict immutable `holdIntent`, `holdInputFingerprint`, resolved terms fingerprint and exact group verification                                    | Phase 3 ordered SPECIFIC/ANY reconstruction, altered input/professional denial, changed terms, malformed or missing intent, incomplete group, expiry and rollback. No silent reassignment or changed price.                                                    |
| AC-18: one hold retry key, one group                                | Partial unique anchor key scoped by tenant/actor/operation                                                                                        | Phase 3 competing same-key/different-slot and identical retry cases, unique anchor manifest; conflicts cannot leave a second reservation group.                                                                                                                |
| AC-19: specific or deterministic actual ANY staff                   | Stable sortOrder/profile id, full per-candidate resolution and allocation                                                                         | Phase 2 specific/ANY duration and eligibility tests; Phase 3 competing candidate fallback, preserved ANY winner and suspended winner conversion rejection. No fictitious staff identifier.                                                                     |
| AC-20: staff durations differ, fixed prices survive moves           | Authoritative assignment duration; reschedule refreshes target assignment/duration only                                                           | Phase 2 candidate-specific calculation; Phase 4 reassignment snapshots; Phase 5 real HTTP journey changes catalogue price, then moves to another professional, retaining 10,000 kobo line prices while durations change from 30 to 45 minutes.                 |

## Approved policy reconciliation

| Approved policy                                          | Implemented behavior and evidence                                                                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Configurable minimum notice, default zero             | Availability and fenced booking apply server time plus business notice; Phase 2 boundary tests and Phase 3 resolution checks.                                                                                                         |
| 2. Configurable horizon, default 30 days                 | Local business dates, today inclusive, bounded configuration; Phase 2 horizon, midnight and Lagos tests. Not a rolling UTC 30-day shortcut.                                                                                           |
| 3. Five-minute temporary holds                           | Fixed hold deadline, expiry at equality, logical read exclusion and conditional write reclamation; Phase 3/5 retaining ordering evidence.                                                                                             |
| 4. Explicit manual confirmation resolution               | PENDING appointments retain BOOKED rows, appear in management status queries and require explicit confirmation or cancellation. No automatic expiry. Phase 4/5 journeys.                                                              |
| 5. Explicit deposit cancellation until payments          | PENDING_PAYMENT remains visible and owns nonexpiring BOOKED rows. No fabricated payment or expiry window; Phase 3/4/5 evidence.                                                                                                       |
| 6. Assisted cancellation/rescheduling notice             | Configured notice is measured against original start; equality allowed. Recorded Owner/Manager exception; ordinary desk roles cannot replay an old manager override. Phase 4 notice tests and Phase 5 regression.                     |
| 7. Manual no-show after 15-minute grace                  | Owner/Manager action at or after start plus 15 minutes; no automatic penalty. No-show and completion retain occupied capacity. Phase 4 exact boundary and duplicate completion evidence.                                              |
| 8. Signed appointment-bound guest credentials            | Tenant, appointment, purpose, version, expiry and revocation checked; header-only presentation, no reference-only access or mandatory account. Phase 3 crypto and Phase 5 actual HTTP evidence. Possession is not phone verification. |
| 9. Incompatible schedule changes return 409              | Impact checks cover unresolved future/ongoing occupied intervals, including beyond current horizon. No silent cancellation or move; Phase 3/4 editor races.                                                                           |
| 10. Immediate security suspension, preserve appointments | User/membership suspension commits without rewriting appointments; new work fails eligibility and management review derives affected visits. Phase 4 review tests; Phase 5 literal global SUSPENDED and membership races.             |

## Consistency, authorization and concurrency audit

Availability is informational and never allocates capacity. It and booking share ordered timing, staff assignment durations, fixed NGN prices, buffers, resolved deposits and effective working windows. Each ANY candidate is evaluated independently. Availability ignores logically expired HOLD rows; booking must still win conditional reclamation. Appointment-owned rows always have null expiry, including PENDING and PENDING_PAYMENT. Complete ordered sequences include outer buffers and the maximum buffer at each adjacent join.

Every booking transaction revalidates authoritative inputs under the established business, sorted user, sorted membership and selected schedule fences. Business catalogue and scheduling writers participate in that architecture; global account writers conflict on the user record. Accepted retaining evidence covers booking versus booking, closure, staff schedule, assignment removal, duration, price, category, profile status, membership and global suspension in both meaningful orders. Hold conversion/expiry, reclamation/new acquisition, cancellation/confirmation, cancellation/rescheduling and concurrent moves also have accepted retaining evidence. Test doubles are not used to substantiate these MongoDB ordering claims. These tests prove the specified races, not production load capacity or every possible transaction interleaving.

The Phase 5 correction is present in `appointment-management.service.ts`: `assertOperationAccess` follows fresh authority resolution and precedes event lookup in both the normal transaction and uncertain-result recovery. Read access alone cannot replay a former manager status action. A prior notice override still requires current Owner/Manager authority even if the actor retains receptionist desk access. Assigned STAFF can replay only their permitted start/completion operations. Accepted live regressions cover manager-to-STAFF and manager-to-desk reductions; the real HTTP role journey additionally proves old session revocation and denial from a fresh lower-role context. Current assignment and tenant scope still apply to every replay. Replays do not append another event or restore an expired/revoked guest grant.

OWNER and MANAGER manage lifecycle and exceptions. RECEPTIONIST has desk read/reschedule authority, not new status powers. Assigned STAFF reads and starts/completes only its own appointments. Guest proof is not administrative authorization. Protected writes retain session CSRF. Public endpoints use existing rate admission and trusted tenant resolution. Projections omit raw documents, proof metadata, retry digests and unauthorized contact/history fields. Phase 5 connected tests inspect actual HTTP denials, persisted absence of plaintext credentials and redacted logs.

Original service identifiers, names, price, buffer, deposit, confirmation and timezone snapshots survive lifecycle operations. Time-only moves preserve durations; reassignment explicitly records previous snapshots and refreshes only allowed staff/assignment/duration fields. Completion captures authoritative final serving profile, global user and tenant membership in the same transaction, separately from the actor recording it. Prior display names never come from subsequently edited profiles. Legacy missing participant snapshots project safely and cannot establish verified ratings. Historical identifiers never grant current privileges.

## SPEC 0003 dependency disposition

| Dependency                                            | Evidence-supported disposition                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-7 guest activity without account creation          | Closed for the implemented guest appointment journey: Phase 3 persistence and Phase 5 real HTTP assert unchanged global user and tenant membership counts while contact snapshots are persisted. No identity is inferred or merged by phone.                         |
| AC-8 preservation of future appointment references    | Appointment portion closed: Phase 4/5 retain appointment, previous professional and completion participant snapshots through catalogue edits and security suspension. Payment references remain SPEC 0007. General protected business deactivation remains deferred. |
| AC-6 protected business and membership administration | Appointment tenant/role boundaries verified. Original general business/settings/membership administration routes are still deferred; do not close the entire SPEC 0003 criterion.                                                                                    |
| Staff identity linkage and last-owner safeguards      | Reuse accepted SPEC 0005 staff linkage and SPEC 0003/0004 ownership evidence. Phase 6 adds no role activation or grant workflow.                                                                                                                                     |

See the narrowly updated [SPEC 0003 acceptance ledger](spec-0003.md) and [SPEC 0005 final handoff](spec-0005-final-acceptance.md). This audit does not declare all remaining SPEC 0003 administration complete.

## Final verification commands and actual results

Commands run from repository root unless stated otherwise. No environment file, database command or retaining suite is invoked in Phase 6. The retained live commands and their results remain in the phase reports above.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/booking.e2e-spec.ts test/appointment-management.e2e-spec.ts test/availability.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
```

| Newly executed Phase 6 check        | Actual result                                                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full backend unit regression        | 178 tests passed across 30 suites, 201.819 seconds. Includes authentication, catalogue, staff, scheduling, migration and appointment domain regressions.                              |
| Focused appointment HTTP regression | 33 tests passed across three suites, 56.710 seconds. Exercises request validation, public/private projections, guards and lifecycle/availability HTTP contracts without Atlas.        |
| Root TypeScript                     | Both workspaces passed, exit 0.                                                                                                                                                       |
| Backend and frontend ESLint         | Correct workspace invocations passed, exit 0. Backend ran with --no-fix.                                                                                                              |
| Root production build               | Next.js production build and Nest build passed, exit 0. Frontend generated all 16 static pages.                                                                                       |
| Database manifest/source comparison | All six freshly compiled SHA-256 values match the accepted ledger; application, schema, migration and dependency files compare unchanged against 89f4602. No live database operation. |

An initial root `npx.cmd eslint "backend/{src,apps,libs,test}/**/*.ts"` failed to find the workspace config. The corrected workspace lint command above passed; no application or lint configuration was changed to address that invocation error. Node emitted the existing experimental VM modules notice during Jest. No test failure or confirmed application defect was found in Phase 6.

Read-only source and checksum checks use:

```powershell
git diff --exit-code 89f4602 -- backend frontend package.json package-lock.json
node -r reflect-metadata -e "const m=require('./backend/dist/database/core-indexes');const h=require('node:crypto');const {MigrationRecordSchema}=require('./backend/dist/database/migration-record');let count=MigrationRecordSchema.indexes().length;for(const k of ['coreIndexManifest','authIndexManifest','spec0005IndexManifest','staffIndexManifest','scheduleIndexManifest','appointmentIndexManifest']){const v=m[k]();count+=v.reduce((n,x)=>n+x.indexes.length,0);console.log(k,h.createHash('sha256').update(JSON.stringify(v)).digest('hex'));}console.log('managed index definitions including migration ledger',count);if(count!==57)process.exit(1)"
git diff --check
```

Manifest arrays group definitions by collection: the six arrays contain 17 groups and 56 application indexes; the separately managed migration-ledger index brings the baseline to 57. Initial diagnostics printed 17 groups and then 56 application indexes. The corrected command includes the ledger and passed with 57. These were counting-command corrections, not a manifest discrepancy.

Documentation consistency passed for 112 local links and anchors across eleven documents, with all 20 ordered criteria and ten policies present. Git whitespace and source comparison checks passed. A broad Markdown formatting probe reported layout differences across the touched documents. Existing document layouts were preserved to keep the audit focused; the new final report was formatted and checked independently. The repeatable documentation commands are:

```powershell
npx.cmd prettier --write docs/verification/spec-0006-final-acceptance.md
npx.cmd prettier --check docs/verification/spec-0006-final-acceptance.md
@'
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const report = 'docs/verification/spec-0006-final-acceptance.md';
const files = [...new Set([...cp.execFileSync('git', ['diff', '--name-only', '--', '*.md'], {encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean), report])];
let links = 0;
for (const file of files) {
  for (const match of fs.readFileSync(file, 'utf8').matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = match[1].replace(/^<|>$/g, '');
    if (/^[a-z]+:/i.test(target)) continue;
    const [name, anchor] = target.split('#');
    const dest = name ? path.resolve(path.dirname(file), decodeURI(name)) : path.resolve(file);
    if (!fs.existsSync(dest)) throw new Error(file + ': missing ' + target);
    if (anchor && dest.endsWith('.md')) {
      const headings = [...fs.readFileSync(dest, 'utf8').matchAll(/^#{1,6}\s+(.+)$/gm)].map(x => x[1].trim().toLowerCase().replace(/[`]/g, '').replace(/[^\p{L}\p{N}_\-\s]/gu, '').replace(/\s/g, '-'));
      if (!headings.includes(decodeURI(anchor))) throw new Error(file + ': missing anchor ' + target);
    }
    links++;
  }
}
const text = fs.readFileSync(report, 'utf8');
const criteria = [...text.matchAll(/^\| AC-(\d+):/gm)].map(x => Number(x[1]));
if (criteria.length !== 20 || criteria.some((x,i) => x !== i+1)) throw new Error('AC mapping incomplete');
if ([...text.matchAll(/^\| \d+\. /gm)].length !== 10) throw new Error('Policy mapping incomplete');
console.log(`${links} local links and anchors passed across ${files.length} documents; 20 criteria and 10 policies mapped.`);
'@ | node
```

## Database baseline

The accepted retaining preflight and postflight preserve **57 managed index definitions and six complete migration records**. Phase 6 source comparison and freshly compiled manifest digests corroborate unchanged definitions, rather than claiming a new physical Atlas observation. The original 46 definitions and five checksums remain included. No new migration, schema change, backfill or collection is proposed.

| Migration                     | SHA-256 manifest checksum                                          |
| ----------------------------- | ------------------------------------------------------------------ |
| 0001-core-indexes             | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| 0002-auth-indexes             | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |
| 0003-services-staff-schedules | `131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd` |
| 0004-staff-profiles           | `6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807` |
| 0005-staff-schedules          | `b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4` |
| 0006-appointment-slot-indexes | `542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407` |

## Signing and operational requirements

Configure `GUEST_ACCESS_TOKEN_CURRENT_KID` and `GUEST_ACCESS_TOKEN_KEYS_JSON` through deployment secret management. The current id must exist in a keyring of at most eight entries. Each id is one to 64 URL-safe characters and each value is canonical base64url encoding of exactly 32 random bytes. Both absent leaves booking writes unavailable; partial or malformed configuration fails startup. Do not put real keys in the repository, reports or logs. Authentication TOTP keys are a separate configuration.

Rotate by deploying the new key alongside retained verification keys, then selecting its current id across all serving instances. Retain prior keys for every unexpired grant they signed, including long-horizon appointments: guest expiry is the original scheduled end plus 30 days, not 30 days after issuance. Replays and management moves do not extend that expiry. Revocation uses stored access version, not broad key deletion; premature key removal invalidates otherwise valid credentials. Signing must be coordinated with deployment and rollback. Configured writes also require successful 57-index/six-migration verification and the aborted transaction readiness probe. Trusted HTTPS, secure logs and controlled secret access remain deployment requirements, not newly certified by this audit.

## SPEC 0007 implementation handoff

### Payments

Use immutable integer-kobo NGN line totals and resolved deposit snapshots from the appointment, not today's catalogue. `paidKobo`, `refundedKobo` and `paymentVersion` are reserved materialized counters, currently zero. PENDING_PAYMENT owns its slots until explicit cancellation; no payment deadline or automatic cleanup is implied. Required deposits block confirmation. Future verified evidence must atomically insert payment evidence, compare/update counters and paymentVersion, append the stable lifecycle event and promote to PENDING for manual mode or CONFIRMED for automatic mode. Use the same ClientSession and existing retry/idempotency rules; never invoke a provider inside the transaction or trust a browser redirect.

Cancellation preserves financial history. Future refunds are separate append-preserving records against successful charges and must not count the original charge twice or revive a cancelled appointment. Reconcile late payment evidence and concurrent cancellation explicitly. Provider choice, webhook contracts, reconciliation, deposit payment windows and late evidence, permitted manual methods, refund cutoffs/approval and retention require SPEC 0007 decisions or their existing approvals. No payment is represented as verified by the current appointment API.

### Two-way ratings

Require the same tenant, COMPLETED appointment and recorded completion event. `statusHistory[].completionParticipants` supplies the actual serving staff profile, global user and business membership; the event actor can be a different manager. Customer identity comes from authenticated appointment ownership or a valid signed appointment-bound guest grant. A guest can remain an appointment-scoped subject; do not fabricate an account or merge identities by phone. Apply current authorization separately from historical relationships. Missing legacy completion evidence fails verification safely, without reconstruction from current staff records.

The approved direction is integer stars from one to five, at most one rating per appointment per direction; staff-to-customer stays private and tenant scoped. SPEC 0007 must reconcile its draft schema, indexes, routes and criteria before implementation. Public visibility, moderation, submission windows, comments, aggregates and retention remain unresolved. Reconcile guest proof lifetime and secure renewal/recovery with the chosen rating window; management moves do not extend an existing grant. No rating functionality or new guest privileges are provided here.

### Notifications

Committed appointment history supplies stable event ids, contiguous event versions, timestamps and actors. Creation, confirmation, cancellation, rescheduling, start, completion and no-show are possible source transitions; SPEC 0007 must approve the actual customer/staff notification trigger and template matrix. Rescheduling appends a same-status event linked to schedule history, so comparing status alone misses it. A replay response may pair an original event id with today's view/version: consume the persisted original event and its version/time rather than generating another notification from that response.

Create durable notification intent with the originating transaction, or define durable reconciliation from committed history; current SPEC 0006 supplies history, not an outbox or delivery worker. Deduplicate by source event, channel, template and recipient. Delivery follows commit and failure must not roll back appointment/payment work. Existing SPEC 0007 lease/retry defaults remain its starting contract; provider exactly-once delivery is not established by event deduplication alone.

The existing `backend/src/auth/onboarding-mail.ts` port accepts a closed `AuthMailMessage` union and an idempotency key. Authentication has disabled and configured Resend delivery paths. Appointment templates are not part of that union: extend an approved mail boundary in SPEC 0007 instead of claiming appointment delivery exists. Sender/provider configuration, contact minimization, disabled/missing-email behavior, template/trigger approval and notification retention remain handoff work. Guest credentials remain header-only; do not silently introduce credential URLs or place tokens in general notification payloads.

The [canonical SPEC 0007](../specs/0007-payments-reviews-notifications.md) remains unstarted. Its earlier one-direction review draft is explicitly not deployable.

## Remaining limitations and release gates

Development acceptance is for the appointment backend and accepted connected API journeys. Full booking/calendar screens, a customer-only authentication release, general business/membership administration, payment/provider verification, refunds, ratings, notification intent/delivery and production load testing are not claimed. Public directory `bookingEligible` retains the accepted placeholder contract; availability is the authoritative advisory endpoint. A future frontend increment must reconcile that display contract. These boundaries do not weaken transactional booking revalidation.

All four [SPEC 0004 production release gates](spec-0004-final-acceptance.md#production-release-gates) remain open: trusted HTTPS browser and assistive technology verification; live Resend delivery; production audit retention approval; coordinated deployment and rollback rehearsal. Signing-key configuration is an operational prerequisite, not a closed release gate. No files were removed, no commit or push was performed, and no later specification was implemented.

## Files changed and next task boundary

Created `docs/verification/spec-0006-final-acceptance.md`. Updated `README.md`, `docs/README.md`, the canonical SPEC 0006, the SPEC 0007 dependency handoff, `docs/verification/spec-0003.md`, `docs/verification/spec-0006-readiness.md`, and the four architecture documents: `system-architecture.md`, `database-design.md`, `api-contracts.md` and `security.md`. Eleven documentation files are affected. Application code, test implementations, package manifests, lockfile, schemas, migration source and accepted phase reports are unchanged.

The next work requires a separate assignment. SPEC 0007 can use this handoff to reconcile its remaining policies and two-way rating architecture before its implementation. The existing production release gates remain independently tracked; this audit does not authorize or begin their deployment work.
