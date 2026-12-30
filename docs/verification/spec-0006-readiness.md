# SPEC 0006 appointment readiness

**Stage A · 29 December 2026 · Accepted, Phase 1 authorized**

The reservation model fits the accepted stack. **Keep appointment writes disabled.** The main unresolved risk is what happens when a conflicting change commits *after* a booking. A write fence orders transactions. It cannot decide what the second transaction should do about a confirmed visit.

This review covers checkout `a97fe62` and the [canonical specification](../specs/0006-appointment-engine-slot-reservations.md). It uses recorded evidence only. No Atlas connection, probe, migration, application change or runtime test took place. The ten booking policy decisions were approved for Phase 1. Other recommendations remain proposals until their owning phase.

## Current evidence and gaps

| Evidence | Consequence for SPEC 0006 |
|---|---|
| [Business and identity acceptance](spec-0003.md), `backend/src/businesses/business.schema.ts` | Trusted active business, embedded hours, categories, booking and deposit settings already exist. Manual confirmation, zero notice, zero cancellation notice and a 30 day horizon are schema defaults. Horizon range is 1 to 365 days. General settings and membership administration remain incomplete. Close AC-7 with unchanged guest identity counts and test the appointment part of AC-8. |
| [Authentication acceptance](spec-0004-final-acceptance.md), [security](../architecture/security.md) | Reuse live sessions, tenant membership, CSRF, trusted ingress and RateLimitService. Add booking policies, token key configuration and browser header allowlisting in `http/application-setup.ts`. Customer registration and a customer dashboard are separate work. Prove the authenticated path with a real eligible CUSTOMER session before claiming support. |
| [Catalogue and scheduling handoff](spec-0005-final-acceptance.md#spec-0006-implementation-handoff) | DirectoryService can expose a professional without a schedule. `SchedulingService.isStaffServiceEligible` evaluates one service. Neither checks a complete sequence or reserves capacity. Existing hours, profile and authorization writers lack appointment impact handling. |
| [Database design](../architecture/database-design.md), `backend/src/core/transaction.ts` | The session helper delegates retry to driver `withTransaction`. It supplies no explicit small attempt cap or application backoff. Verify the installed driver's behavior against the canonical retry requirement before enabling writes. Avoid nested retries. |
| [Future payments and ratings](../specs/0007-payments-reviews-notifications.md) | No payment evidence writer yet. Required deposits can leave slots occupied indefinitely. The one direction review draft cannot represent both rating directions. No payment, review or notification collections in this stage. |

The root README introduction predates the accepted modules. Use the numbered acceptance reports and current source for implementation status. [Business goals](../product/business-requirements.md) and [journeys](../product/user-journeys.md) require low friction guest access and the same conflict protection at the desk.

## Decision record

The developer approved the ten booking policies recorded below and in the approval section. Additional technical choices remain bounded by the owning implementation phase.

| Question | Recommendation and reason | Alternative |
|---|---|---|
| Minimum notice and horizon | Honour stored minutes, including zero. Require start at or after now plus notice, within N local dates counting today. This matches a calendar picker. | Configure 60 minutes for preparation, or define horizon as a rolling N day interval. |
| Hold lifetime | Keep the approved five minutes from server time, fixed on retry. It bounds abandoned capacity. | Ten minutes requires amending the spec. |
| Manual expiry | Keep explicit resolution with no timer so a delayed review cannot discard a request. Surface overdue work to operators. | Cancel transactionally at the earlier of 24 hours and start, with a reason and event. |
| Required deposit expiry | Keep explicit cancellation until verified evidence exists. Prefer NONE or OPTIONAL for demos. | Approve a separate 30 minute payment window with an atomic expiry action and late payment handling in SPEC 0007. |
| Cancellation and moves | Keep customer changes assisted only. For ordinary desk requests apply configured cancellation notice to both, measured against original start with equality allowed. Allow owner or manager exceptions with a recorded reason. | Approve distinct cutoffs, for example 120 minutes for moves. Customer routes require separate authorization rules. |
| No show and completion | Recommend manual no show after 15 minutes of grace, no automatic penalty. Keep original capacity through occupied end for no show and early completion to protect buffers. | Permit no show any time strictly after start and release remaining capacity explicitly. |
| Guest verification | Keep the approved signed grant. For changed end times recommend version rotation with verified handoff to the guest, no renewal by replay. Decide secure issuance for desk bookings and recovery before enabling those grants. | Add verified contact challenge for recovery or sensitive actions in a separately approved flow. Never use reference or phone alone. |
| Conflicting future work | Reject incompatible operational edits until explicit resolution, including pending visits to prevent later invalid confirmations. Security suspension must remain immediate. | Allow an acknowledged operational exception with a visible resolution queue and retained reservations. |
| Repeated local time | Require matching explicit offset and keep the existing rejection of any ambiguous segment. | Approve offset disambiguation only after extending and testing the whole interval resolver. |
| Stale terms | Reject conversion if price, duration, buffers, deposit or confirmation terms changed. Require a fresh preview. For direct booking consider a server quote digest to detect changes since preview. | Approve a time limited guaranteed quote with stored terms. Current direct input cannot prove what the customer saw. |

Also approve action permissions below, booking rate budgets, request and candidate limits, guest key rotation operations and audit retention. Bound work without silently skipping eligible professionals. No new dependency is proposed.

## Persistence and deployment proposal

Use the [field tables](../specs/0006-appointment-engine-slot-reservations.md#data-models) with strict Mongoose schemas, UTC BSON dates, scoped ObjectIds and timestamps. Keep appointments indefinitely through application lifecycle changes. Retention of personal data requires separate review.

* `appointments` owns a random reference, scoped retry digest and fingerprint, source and override reason, optional customer link, contact snapshot, grant version and expiry, actual staff profile and display name, ordered service lines, timezone, service and occupied boundaries, confirmation mode, status, cancellation details, actor ids, totals, counters and append only histories. Start financial counters and paymentVersion at zero. Propose eventVersion 1 on creation, one increment and stable event id per accepted change. Record actor, time, reason, prior schedule and replaced snapshot values. Keep the completion event linked to the actual serving profile and its then linked user and membership ids for later proof.
* Each line preserves service and embedded assignment ids, sequence, name, category, NGN priceKobo, assignment minutes, both buffers and resolved deposit source, mode, type, value and calculated kobo. Resolve service override before business default. Percentage amounts use integer division of `priceKobo * basisPoints + 5000` by 10000, rounded down after adding the half kobo adjustment. Use exact integer intermediates and reject unsafe persisted totals. Validate fixed amounts against price. Sum prices and only required deposits. REQUIRED outranks OPTIONAL then NONE. Catalogue edits never reprice prior visits.
* `slotReservations` owns one row per UTC quarter hour with business, profile, slotStartAt, random reservationId and state. HOLD has null appointmentId, digest, fingerprint, version, common expiry and one earliest anchor. BOOKED has appointmentId and no expiry date. Retain converted anchor metadata for replay. Infer group from owned rows or retain reservationId on the appointment for diagnostics. Never expose internal digests.

Propose one isolated `0006-appointment-slot-indexes` manifest in the existing index manager and migration ledger. All keys below ascend except marked descending. B means leading `businessId`.

| Collection | Keys and options |
|---|---|
| appointments | Unique (B, reference). Unique (B, idempotencyKey) only for string digests. |
| appointments | (B, staffProfileId, startAt, status), (B, status, startAt), (B, customerUserId, startAt descending), (B, customerSnapshot.phoneE164, startAt descending) |
| slotReservations | Unique (B, staffProfileId, slotStartAt), (B, reservationId), (B, appointmentId) |
| slotReservations | Unique (B, holdIdempotencyKey) where isHoldAnchor is true and key exists. Single field TTL (expiresAt) with expireAfterSeconds 0. |

Six plus five gives **57 managed definitions and six records** if approved. Preserve all [46 definitions and five checksums](spec-0005-final-acceptance.md#data-and-migration-baseline) byte for byte. No backfill, drop, syncIndexes or old manifest edits. Verify options, names, partial filters, ledger and transaction readiness before traffic. Refuse drift. On rollback disable access and keep rows, indexes and ledger. Older schedule writers without impact checks must stay disabled while bookings exist.

## Availability and selection

1. Resolve trusted business and current IANA zone (default Africa/Lagos). Limit a query to 31 local dates and intersect with configured horizon. Validate grid, explicit offset matching the zone, local date, notice and elapsed time. No overnight spans. Only authorized STAFF source or WALK_IN with controlled reason may override public notice or horizon.
2. Require active business, verified active user, active same business STAFF membership linked by staffProfileId, active profile, configured schedule and active assignment for every active service and category. Specific means exactly one. For ANY sort by sortOrder then ObjectId ascending. Evaluate each candidate independently with its own 15 to 480 minute assignment durations. Never substitute on specific failure.
3. Sum durations plus the larger adjacent after and before buffer at every join. Subtract first before from start and add last after to end. For example, 10:00, durations 30 and 45, internal buffers 15 and 30, outer buffers 15 each, gives service end 11:45 and nine slots from 09:45 up to 12:00 exclusive.
4. Reuse `scheduling/working-time.ts` effectiveWorkingWindows, localClockInstants and serviceFitsWindow with the aggregate span. Intersect business hours and staff weekly or custom hours, subtract breaks, dated closures and leave. Every boundary must be continuous and fit one effective window. Reject gaps, offset mismatch and off grid instants.
5. Exclude live holds, booked keys and overlapping occupying appointments using `oldStart < newEnd && oldEnd > newStart` on occupied boundaries. Include earlier starts crossing the query boundary. If ownership and expected slots disagree, fail closed and report integrity issues. Adjacent endpoints are free. Availability is advisory. Persist and return the first successful actual profile. After a lost slot race abort and try the next eligible candidate in a fresh transaction. Return 409 only on exhaustion, 503 on unresolved infrastructure or work limits.

## Transactions and writer coverage

Use `runTransactionWithRetry` with one session for every authoritative read and write. Keep external delivery outside the callback. Previews can fail fast. Repeat all decisions on each transaction attempt with fresh server time. Validate the live actor before replay and fence applicable actor and customer identities alongside the target when their authority matters. Deduplicate and sort same type ids by ObjectId. Never depend on an unchanged save to create contention.

| Order for hold, direct create, conversion and move | Shared writers and checks |
|---|---|
| 1. fenceBusiness on active trusted business | catalogueWriteVersion contends with service price, buffers, policy, status, embedded categories, profile and assignment writes, business hours and closures. Future settings or status edits must write this same document. |
| 2. UserRepository.lockActiveIdentity | Verify selected active user and verification state. Global account deactivation for a staff only account can bypass every other fence. |
| 3. fenceMembership | Require current active STAFF role and exact tenant, user and profile link. Suspension, revocation, role and link changes contend here. Recheck authenticated actor permissions. |
| 4. Conditional schedule write | Match scoped schedule id, profile and expected revision, increment reservationFence. Zero matches invalidates the attempt. Hours and schedule ETags stay unchanged. For moves order involved schedules consistently. Allow authorized rescue from an inactive old profile without waiving target checks. |
| 5. Appointment and keys | Revalidate full inputs and availability inside the session. Compare status and expected eventVersion on changes. Check exact affected row counts. Commit slots, snapshots, history and event together. |

See [existing writer coverage](spec-0005-phase-3-implementation.md#write-fence-coverage). The business write serializes many operations per salon. Measure contention before changing it. Reuse acquisition checks for promotion to confirmed where eligibility must still hold, excluding the appointment's own keys. Cancellation must still work after staff suspension.

**Reverse ordering.** If an edit wins, booking retries against fresh values or refuses. If booking wins, hours, closure, break, leave and profile deactivation writers must inspect affected scoped future and ongoing visits under their shared write before commit. Compare full occupied spans to proposed windows, including appointments beyond today's booking horizon. Recommend `409 SCHEDULE_HAS_FUTURE_APPOINTMENTS` for incompatible schedule changes, analogous protected conflict for deactivation, and no change to either record. Permit compatible edits. Operators explicitly reschedule or cancel then retry. Price or duration edits preserve existing snapshots. Holds revalidate on conversion.

**Security exception proposed.** Never delay account disablement or membership revocation to resolve bookings. Preserve appointments and reservations. Derive a tenant scoped manager exception list from active visits with lost eligibility, including global user changes. Require explicit reassignment or cancellation and block new work on the disabled identity. Do not expose other tenants or write their records from a tenant route. Decide how operators see and acknowledge exceptions before enabling this path.

### Replay, holds and failure recovery

* Require Idempotency-Key with at least 128 random bits and at most 128 characters. Validate encoding and decoded length. Store a server digest scoped by tenant, operation and guest or authenticated actor. SHA 256 a fixed order canonical array of source, scope, normalized contact, applicable override and ordered services, original choice and UTC start, or reservation id and submitted token digest for conversion. Never key ANY replay on the eventual assignee.
* Look up the scoped create winner before requiring current catalogue or live hold. Same input returns original assignment and result without another event. Different input returns 409 IDEMPOTENCY_CONFLICT. Keep original creation evidence through moves. For holds distinguish the original request digest from the resolved fingerprint binding actual profile, ordered assignments, timing and complete ordered slot set. Propose storing both and enough normalized intent on the anchor to reconstruct conversion from token and reservation id. A hash alone cannot recover service ids. Bind agreed terms if stale quote protection is approved.
* Direct creation allocates an appointment id and group, claims every BOOKED key and inserts the appointment atomically. Hold acquisition inserts every HOLD row with one anchor. Equal live retry returns the same group and expiry, even for ANY. Different input conflicts even across unrelated slot sets. A retained consumed anchor returns 409 HOLD_ALREADY_CONSUMED. Release checks signed group proof and deletes only that group's HOLD rows.
* Verify hold HMAC over business, reservation id, fingerprint, version and expiry. Under fences require exactly the expected keys, anchor, same group, state and unexpired terms. Recheck server time at the conditional conversion write, require expiresAt greater than now on every row, set BOOKED and appointmentId, clear expiry and keep the anchor. Abort on any mismatch. Define this conditional write as the proposed expiry decision point, including commits that finish later.
* At equality expiry wins. TTL may delete individual rows late or early relative to a retry. Reclaim expired HOLD rows transactionally by scoped group, including an expired same key anchor elsewhere. Never convert fragments. Recheck uniqueness after abort. Expired keys may be reused once the anchor is gone. Test delete and reacquisition of the same unique key on the target engine before relying on it. If unsupported, propose conditional takeover of expired rows with exact ownership checks and atomic cleanup of leftovers.
* Cancellation and moves can remove a consumed anchor. Canonical protection lasts while retained. Decide whether a longer replay window needs a durable consumed key on the appointment and another partial index before changing the 11 index proposal. A converted token can never convert twice.
* Only transient transaction labels retry work. Unknown commit retries commit, then resolve by scoped winner lookup. No fresh ANY selection on ambiguity. Return 503 with same key retry if unresolved. Classify duplicate keys by index after abort, replay anchor or appointment winners, handle slot collisions separately. Never retry denied, invalid or stale operations. PATCH retries reload eventVersion and history before further action.

## Lifecycle and SPEC 0007 boundary

| From | Allowed destination or action | Reservation effect |
|---|---|---|
| New | Unmet required deposit gives PENDING_PAYMENT in either mode. Otherwise MANUAL gives PENDING and AUTOMATIC gives CONFIRMED. | All three own BOOKED rows. A HOLD is separate. |
| PENDING_PAYMENT | Verified satisfaction gives PENDING or CONFIRMED by captured mode. Authorized cancellation or approved expiry gives CANCELLED. | Retain until cancellation. No TTL. |
| PENDING | Authorized confirmation gives CONFIRMED. Authorized cancellation or approved expiry gives CANCELLED. | Retain until cancellation. |
| CONFIRMED | Start gives IN_PROGRESS, authorized cancellation gives CANCELLED, authorized action after start gives NO_SHOW. | Cancellation releases all owned keys. See no show decision. |
| IN_PROGRESS | Finish gives COMPLETED. Exceptional manager cancellation with reason gives CANCELLED. | Preserve completion evidence. Release on cancellation. |
| COMPLETED, CANCELLED, NO_SHOW | Terminal. No corrections or further moves. | No implicit refund or history deletion. |

Propose moves only before start in the first three reserving states, retaining state and deposit obligations. Time changes preserve snapshots. Staff changes replace display, assignment ids and durations using active target assignments. Recalculate spans, preserve prices, buffers, service identities, confirmation and deposits. Keep intersecting keys, delete old difference, insert new difference in the same group. Any failure restores the original. Service changes require rebooking. Cancellation records actor, reason, time and event and releases only owned rows. No generic status setter.

SPEC 0007 owns verified evidence, paymentVersion comparisons, refunds and resulting deposit transition in one transaction. Race against expiry on the same appointment and expected state. Never revive a cancelled visit or accept browser payment claims. Stable lifecycle event ids allow one future intent per event, channel, template and recipient using snapshot contact. Skip missing email or disabled delivery. Delivery follows commit. SPEC 0006 emits history only.

Future ratings require the same business and COMPLETED appointment, final serving profile and completion event. Validate customer ownership or signed guest proof for customer to staff, and authenticated assigned staff identity for staff to customer. The customer subject can be appointment scoped for a guest. No merging by phone. One integer 1 through 5 per appointment per direction. Staff to customer stays private. Publication, moderation, windows, aggregates, guest proof renewal and indexes belong to SPEC 0007.

## HTTP and identity contracts

Use [API conventions](../architecture/api-contracts.md) under `/api/v1`. Reject client tenant, role, prices, duration and payment claims. Validate all inputs. Public scope uses configured active business. Session scope must match. Apply current session and CSRF guards on cookie writes, including optional authenticated booking. Never downgrade failed ownership to a guest grant.

| Method and path | Contract |
|---|---|
| GET /public/availability | Ordered serviceIds, local date range and exactly one of staffProfileId or staffSelection ANY. Return advisory starts and actual candidate timing without absence details. |
| POST /public/appointment-holds | Idempotency-Key, ordered ids, selection and offset start. Return actual profile, reservationId, occupied span, signed proof and expiry. |
| DELETE /public/appointment-holds/:reservationId | X-Booking-Hold-Token and scoped group. Return release acknowledgement. |
| POST /public/appointments | ONLINE, Idempotency-Key, contact and either direct intent or reservationId with X-Booking-Hold-Token. Return reference, actual professional, status, interval, safe service lines, totals, required deposit and guest proof when eligible. |
| GET /public/appointments/:reference | X-Appointment-Access-Token or current authenticated owner. Return limited status and appointment summary. |
| GET /admin/appointments and /admin/appointments/:id | Protected list and detail. Scope before pagination. Sort startAt then _id, opaque cursor, limit default 25 maximum 100. |
| POST /admin/appointments | STAFF or WALK_IN, retry key, same booking inputs and controlled override when applicable. |
| PATCH /admin/appointments/:id/status or /admin/appointments/:id/reschedule | If-Match `"appointment-<eventVersion>"`, target and reason or new start or profile. Return updated DTO, event id and version, ETag. |

OWNER and MANAGER administer appointments. RECEPTIONIST has desk create, read and reschedule within SPEC 0003. Recommend owner and manager confirmation, cancellation and exceptions, assigned STAFF read, start and finish only, manager or owner no show. Recommend start at or after scheduled start and completion only after recorded start. Deny other transitions pending approval. CUSTOMER can access only their own eligible appointments.

Guest name and normalized E.164 phone required, email optional. Never create a user or membership. Registered ownership comes from an active same business CUSTOMER membership. HMAC guest proof binds business, appointment id, version and expiry 30 days after end. Start version 1, increment for revocation. Replay can issue only a live unchanged original version 1 grant. Use configured key id and server keyring, separate token purposes and retain old verification keys through expiry. Proof of possession does not verify a phone number. Return tokens only to the intended caller, submit in headers, never URLs. Redact credentials, contact and notes. Disable caching of private responses.

Use stable code, safe message and requestId. Cover 400 malformed, 401 missing or invalid proof, 403 denied, 404 hidden resource, 409 slot, replay, transition or version conflicts, 422 invalid policy or timing, 429 with Retry-After and 503 unavailable. Rate limit availability, holds, release, creation and lookup. Keep missing and foreign guest references indistinguishable.

## Proposed phases and acceptance

1. Resolve the decision table, authority matrix, retry bounds, hold intent storage and reverse writer behavior. Freeze DTOs and deterministic time tests.
2. Build pure appointment rules and schemas, additive manifest and retaining verification under `backend/src/appointments`, `backend/src/database` and `backend/test`. Prove migration replay and rollback before traffic.
3. Integrate scheduled availability, fences and writer impact checks across scheduling, staff and auth. Exercise direct creation, holds, release and conversion with real transactions behind disabled routes.
4. Connect both channels, guest and account proofs, lifecycle and moves through shared HTTP setup. Verify protection, concurrency and regression gates. Record acceptance before enabling writes. No SPEC 0007 implementation.

### Test matrix

Use Jest with fake clocks and injected failures, Supertest through production bootstrap, then real retaining transactions. Reuse `backend/test/transaction-barrier.ts` with independent sessions and controlled pauses before contention. Force each commit order separately without waiting for a blocked writer to commit while holding its lock. Inspect persisted rows and history after both settle.

| Canonical criteria | Required evidence |
|---|---|
| AC-1, 2, 3, 19, 20 | Guest, CUSTOMER, desk and walk in parity. Lagos midnight, horizon, offset gaps and repeats, breaks, closure, leave, buffers, exact endpoints, fixed price with differing durations, specific refusal and deterministic ANY tie and fallback. |
| AC-4, 5, 6 | Simultaneous identical and partial overlaps on one profile give one winner and one 409 with distinct keys. Race direct against hold and hold against hold. Adjacent, different profile and different tenant controls succeed. No orphan rows. |
| AC-7, 8, 11 | Cancel versus move and move versus move on one ETag give one event and one stale loser. Cover own overlap, target conflict, reassignment and rollback after each delete, insert and event write. Verify every permitted and forbidden transition, time and role. |
| AC-9, 17, 18 | Conversion versus expiry, release, reclaim and second conversion before, at and after deadline. Delayed TTL, missing anchor or sibling, altered intent, same key competing across disjoint slots. Exactly one owner, no expired conversion or booked TTL. |
| AC-10, 16, 18, 19 | Matching and changed retries, original ANY winner, consumed hold, lost response, transient work retry, unknown commit, revoked or rotated grant. Inject failure between slots and appointment. No duplicate events or partial state. |
| AC-12 | All deposit modes crossed with both confirmation modes, mixed lines, half kobo rounding, unsafe totals and spoofed evidence. No unverified promotion. Simulate trusted future evidence and expiry contention at domain boundary only. |
| AC-13, 14, 16 | Foreign tenant and unrelated staff on every path, CSRF, CORS, invalid sessions, reference alone, expired proof, rate limits and log redaction. No guest identity inserts. Preserve history and completed participant evidence through soft deactivation. |
| AC-15, 2, 20 | Both orders for booking versus hours, schedule, closure, category, service price, buffer, deposit, assignment duration and removal. New values or refusal when edit wins. Intact snapshots and explicit impact handling when booking wins. Booking leaves calendar ETags unchanged. |
| AC-13, 15, 19 | Both orders versus profile deactivation, membership suspension, revocation and staff only global user disablement. Repeat on hold, conversion and move. No stale authorization or silent changes. Assert final manager visibility under proposed policy. |

### Planned commands only

From the root in PowerShell on Node 24. The three `appointments*` test paths below are future suites. Run after those files exist. No runtime commands were run for Stage A.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/appointments/appointments.spec.ts src/database/migrations.spec.ts
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/appointments.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
node -r reflect-metadata -e "const m=require('./backend/dist/database/core-indexes'); for(const k of ['coreIndexManifest','authIndexManifest','spec0005IndexManifest','staffIndexManifest','scheduleIndexManifest']) console.log(k,require('node:crypto').createHash('sha256').update(JSON.stringify(m[k]())).digest('hex'))"
git diff --check
```

**Separate future live authorization required.** Only on an explicitly named disposable transaction capable target with the accepted baseline. Never infer authorization from a prior target. Supply isolated credentials and matching MONGODB_INDEX_URI, MONGODB_INDEX_DATABASE and AUTH_PERSISTENCE_TEST_DATABASE in a dedicated shell. Compare compiled hashes to the linked five values first. Require an independent original 46 definition and five record preflight in the future suite before deployment. Stop on any failed command or unexpected difference. Even probe performs an aborted write.

```powershell
if (!$env:AUTH_PERSISTENCE_TEST_DATABASE -or $env:AUTH_PERSISTENCE_TEST_DATABASE -cne $env:MONGODB_INDEX_DATABASE) { throw 'Target mismatch' }
$env:AUTH_PERSISTENCE_REQUIRED = '1'
Push-Location backend
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointments-persistence.e2e-spec.ts --testNamePattern 'original baseline preflight'
Pop-Location
npm.cmd run db:probe --workspace=salon-api
npm.cmd run db:indexes:create --workspace=salon-api
npm.cmd run db:indexes:verify --workspace=salon-api
npm.cmd run db:indexes:create --workspace=salon-api
Push-Location backend
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/appointments-persistence.e2e-spec.ts test/auth-onboarding-persistence.e2e-spec.ts test/service-catalogue-persistence.e2e-spec.ts --testNamePattern 'retaining appointment|provisions only one owner|links and activates real staff|onboards a manager with TOTP'
Pop-Location
npm.cmd run db:indexes:verify --workspace=salon-api
```

Reserve the pattern `retaining appointment` for all future appointment persistence cases. Run the catalogue suite unfiltered as well from the root.

```powershell
Push-Location backend
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=90000 --runTestsByPath test/service-catalogue-persistence.e2e-spec.ts
Pop-Location
```

Extend the onboarding harness's fixed 46 checks to assert the original subset plus the exact approved additions. Compare names, options, all checksums and unchanged prior ledger rows before and after each run. Require zero creations on replay, no skipped required cases and fixture scoped cleanup including appointment and slot rows. Preserve indexed collections and ledger. Do not run destructive legacy suites. Record actual results separately.

**Release remains open.** Preserve all [SPEC 0004 gates](spec-0004-final-acceptance.md#production-release-gates) including trusted HTTPS browser and assistive technology verification, live Resend delivery, audit retention approval and coordinated deployment and rollback rehearsal. Stage A ends with architecture and policy review.

## Approved Phase 1 direction

Stage A and all ten booking policies were accepted by the developer. Honour configurable notice (default zero), horizon (default 30 days), five minute holds, explicit manual and deposit resolution, assisted cancellation and moves under configured notice, manual no show after 15 minutes, signed tenant and appointment bound guest grants with purpose, expiry and revocation, 409 for incompatible changes to unresolved visits, and immediate security suspension with existing visits preserved for management review. Expired holds are reclaimable without TTL. Appointment reservations never expire through hold cleanup. Payments remain unverified until SPEC 0007 evidence exists. Preserve complete ordered snapshots and never silently move or cancel appointments. Phase 1 implements persistence and domain foundations only.

## Phase 2 implementation

Advisory availability and deterministic professional selection are implemented. The [Phase 2 report](spec-0006-phase-2-implementation.md) records the request contract, technical limits, unchanged 57 index baseline and Phase 3 handoff. Appointment and reservation writes remain outside Phase 2.

## Phase 3 implementation

The developer approved holdInputFingerprint and strict immutable holdIntent on new hold anchors. Phase 3 implements transaction fenced holds, direct and assisted booking, conversion, guest proof and verified lookup. New anchors preserve ordered original service intent and the SPECIFIC or ANY choice, while the existing staffProfileId remains actual ownership. Legacy holds missing intent fail safely. Changed resolved terms require reconfirmation. No new index, collection, backfill or migration record is introduced. The [Phase 3 report](spec-0006-phase-3-implementation.md) records actual verification and the remaining Phase 4 management responsibilities.

## Phase 5 integration verification

The developer accepted Phases 1 through 4 as the baseline. Phase 5 verifies the connected implemented APIs and adds outstanding concurrency and current permission replay evidence without adding features or changing persistence. The [Phase 5 report](spec-0006-phase-5-implementation.md) distinguishes new retaining cases from reused accepted evidence, records the corrected replay authorization defect, and preserves the 57 definition and six migration record baseline. The four SPEC 0004 production gates and separately scoped interface and optional account releases remain pending.

## Phase 6 final acceptance

Phases 1 through 5 are accepted. The [final development acceptance](spec-0006-final-acceptance.md) maps all 20 criteria and ten approved policies, records final offline checks and unchanged database manifests, and hands off SPEC 0007 payment, rating and notification dependencies. Application source remains unchanged from the accepted Phase 5 commit. No additional Atlas run is required. The appointment backend is development complete; production release and separately scoped interfaces remain open. SPEC 0007 is not started.
