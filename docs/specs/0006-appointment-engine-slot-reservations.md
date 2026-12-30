# SPEC 0006: Appointment Engine and Slot Reservations

**Date:** 2026-11-30
**Status:** Development complete. Phases 1 through 5 accepted; Phase 6 final development audit complete. All 20 acceptance criteria are mapped to evidence within the approved backend scope. Production release gates remain open. [Final acceptance and SPEC 0007 handoff](../verification/spec-0006-final-acceptance.md).
**Architecture decision:** Stage A, the Phase 3 hold anchor additions and the two Phase 4 history snapshots are approved. See the [readiness report](../verification/spec-0006-readiness.md).
**Depends on:** SPEC 0002, SPEC 0003, SPEC 0004 and SPEC 0005

## Summary

Create guest, account, staff entered, and walk in appointments without double booking a professional. Every occupied 15 minute interval becomes a slot reservation. Appointment and reservation changes run inside MongoDB transactions, and the unique slot index decides concurrent conflicts.

## Objective

The public channel uses `ONLINE` for guests and authenticated customers. The protected channel records staff entries as `STAFF` or `WALK_IN`. Source never grants a role. Use the configured business horizon (default 30 days) and timezone (default `Africa/Lagos`). The directory alone cannot establish availability.

Implement an appointment lifecycle and database enforced reservation model that remains correct during simultaneous booking, cancellation, rescheduling, temporary hold, and retry requests.

## Scope

1. `appointments` and `slotReservations` schemas.
2. Guest and registered customer appointments.
3. Online, staff entered, and walk in sources.
4. One or more ordered services per appointment.
5. Manual and automatic confirmation.
6. Optional and required deposit states.
7. Temporary holds, creation, cancellation, rescheduling, no show, and completion.
8. Immutable service, staff, timezone, price, duration, buffer, and deposit snapshots.
9. Fixed 15 minute reservation intervals.
10. Idempotency and transaction retry behavior.
11. Specific professional selection or deterministic `ANY` eligible professional assignment.

## Non goals

1. No variable slot interval.
2. No group appointments or parallel service resources.
3. No room, chair, or equipment capacity model.
4. No waitlist.
5. No recurring appointments.
6. No automated payment gateway success handling.
7. No automated WhatsApp messaging.
8. No customer initiated reschedule or cancellation policy beyond the backend contract.

## Data models

### Appointment

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Existing active business |
| `reference` | string | yes | Random, nonsequential, public safe identifier |
| `idempotencyKey` | string or null | conditional | Required for public and retryable creates |
| `idempotencyFingerprint` | string or null | conditional | SHA 256 of normalized create input |
| `source` | enum | yes | `ONLINE`, `STAFF`, or `WALK_IN` |
| `overrideReasonCode` | string or null | conditional | Required when an authorized staff source bypasses public notice or horizon rules |
| `customerUserId` | ObjectId or null | no | Same business customer membership when present |
| `customerSnapshot` | object | yes | Name, phone E164, optional normalized email |
| `guestAccessVersion` | integer or null | conditional | Required for guest access and increased for revocation |
| `guestAccessExpiresAt` | Date or null | conditional | Required for guest access, 30 days after appointment end |
| `staffProfileId` | ObjectId | yes | Active and eligible staff profile |
| `staffSnapshot` | object | yes | Display name |
| `services` | array | yes | Nonempty ordered service snapshots |
| `startAt` | Date | yes | UTC service start |
| `endAt` | Date | yes | UTC service end |
| `occupiedStartAt` | Date | yes | UTC start including first buffer |
| `occupiedEndAt` | Date | yes | UTC end including final buffer |
| `timezone` | string | yes | Business timezone snapshot |
| `status` | enum | yes | Current lifecycle state |
| `confirmationModeSnapshot` | enum | yes | `MANUAL` or `AUTOMATIC` |
| `subtotalKobo` | integer | yes | Sum of snapshot prices |
| `depositPolicySnapshot` | object | yes | Mode, amount type, source, and value |
| `depositRequiredKobo` | integer | yes | Calculated integer amount |
| `paidKobo` | integer | yes | Successful charge total, starts at zero |
| `refundedKobo` | integer | yes | Successful refund total, starts at zero |
| `paymentVersion` | integer | yes | Starts at zero and increases with financial writes |
| `currency` | string | yes | `NGN` |
| `eventVersion` | integer | yes | Monotonic lifecycle event version |
| `statusHistory` | array | yes | Event id, version, status, time, actor type, actor id, and reason code |
| `scheduleHistory` | array | yes | Event id, version, prior staff, interval, and changed time |
| `scheduleHistory[].staffSnapshot` | strict object | new reschedules | Previous appointment displayName, captured atomically and immutable |
| `statusHistory[].completionParticipants` | strict object | new completions | Server resolved serving staffProfileId, staffUserId and staffMembershipId, separate from the event actor |
| `cancelledAt` | Date or null | no | Required for cancelled state |
| `cancellationReasonCode` | string or null | no | Controlled code |
| `createdByUserId` | ObjectId or null | no | Null for unauthenticated public booking |
| `updatedByUserId` | ObjectId or null | no | Last authenticated actor when present |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

Each service snapshot contains `serviceId`, `staffServiceAssignmentId`, `name`, `priceKobo`, `durationMinutes`, `bufferBeforeMinutes`, `bufferAfterMinutes`, `categoryName`, and sequence. Duration comes from the selected professional's active assignment. Name, fixed price, buffers, category, and deposit policy come from the service. Snapshot values are immutable after creation.

### Slot reservation

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Appointment business |
| `staffProfileId` | ObjectId | yes | Appointment staff |
| `slotStartAt` | Date | yes | UTC instant aligned to a 15 minute boundary |
| `reservationId` | string | yes | Random value shared by one reservation group |
| `state` | enum | yes | `HOLD` or `BOOKED` |
| `appointmentId` | ObjectId or null | conditional | Required for `BOOKED`, null for `HOLD` |
| `holdIdempotencyKey` | string or null | conditional | Required for a public hold |
| `holdRequestFingerprint` | string or null | conditional | Hash of normalized service, staff, start, and occupied slot input |
| `holdInputFingerprint` | string or null | conditional | Immutable server SHA 256 of normalized original input and actor scope, required on new HOLD anchors |
| `holdIntent` | strict object or null | conditional | Immutable ordered serviceIds, original SPECIFIC or ANY selection, requestedStaffProfileId only for SPECIFIC, and UTC service startAt, required on new HOLD anchors |
| `holdTokenVersion` | integer or null | conditional | Required for a signed hold token |
| `isHoldAnchor` | boolean | yes | True only on the earliest slot in a hold group |
| `expiresAt` | Date or null | conditional | Required for `HOLD`, null for `BOOKED` |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

## Relationships

The developer approved the Phase 4 additions `scheduleHistory[].staffSnapshot` and `statusHistory[].completionParticipants`. Each newly recorded reschedule stores the prior appointment display snapshot in the same transaction, alongside the prior profile, interval and service assignment snapshots. Never reconstruct past names from the current profile. Each newly recorded completion stores a strict object of `staffProfileId`, `staffUserId` and `staffMembershipId`, resolved from the final appointment assignment and authoritative same business staff membership and user records. The event actor remains the person recording completion and need not be the serving professional. History is append only. Legacy missing evidence remains missing, requires no backfill and cannot establish verified future rating relationships. Historical identifiers never grant current authentication or authorization. These additions change no index or migration record.

The actual professional is the existing slot reservation staffProfileId. holdIntent does not duplicate an assigned professional. Its requestedStaffProfileId is a preference that must match that owner for SPECIFIC. The requested service start can differ from the first occupied slot because of buffers. Only anchors carry original intent metadata. All sibling rows share the resolved holdRequestFingerprint, ownership group, version and expiry. Legacy holds lacking required intent cannot convert and require a new hold. No backfill or index migration accompanies these approved additions.

1. One appointment belongs to one business and one staff profile.
2. One appointment contains one or more service snapshots.
3. One appointment owns many booked slot reservations through `appointmentId` and `reservationId`.
4. One temporary hold owns many hold slot reservations through `reservationId`.
5. One appointment may link to one registered user or contain only a guest contact snapshot.
6. Payment records link to an appointment in SPEC 0007.
7. SPEC 0007 requires completed appointment proof for each rating direction. Preserve the final assigned profile, customer ownership or signed guest proof, and completion event. A manager recording completion does not become the rated professional.

## Indexes

### Appointments

1. Unique `{ businessId: 1, reference: 1 }`.
2. Partial unique `{ businessId: 1, idempotencyKey: 1 }` where the key is a string.
3. `{ businessId: 1, staffProfileId: 1, startAt: 1, status: 1 }`.
4. `{ businessId: 1, status: 1, startAt: 1 }`.
5. `{ businessId: 1, customerUserId: 1, startAt: -1 }`.
6. `{ businessId: 1, "customerSnapshot.phoneE164": 1, startAt: -1 }`.

### Slot reservations

1. Unique `{ businessId: 1, staffProfileId: 1, slotStartAt: 1 }`.
2. `{ businessId: 1, reservationId: 1 }`.
3. `{ businessId: 1, appointmentId: 1 }`.
4. TTL `{ expiresAt: 1 }` with `expireAfterSeconds: 0`.
5. Unique partial `{ businessId: 1, holdIdempotencyKey: 1 }` where `isHoldAnchor` is true and the key exists.

The appointment interval index supports schedules and search. It does not prevent interval overlap.

## Validation rules

1. Every business, staff, service, and optional user reference belongs to the same business.
2. Staff must have an active account, active same business `STAFF` membership, active profile, configured schedule, and active assignment for every selected service.
3. Selected services are ordered and nonempty.
4. Assignment durations and service buffers align to 15 minutes.
5. Appointment and occupied boundaries align to 15 minutes.
6. Appointment time must fall inside the resolved business and staff schedule. Within the same transaction, acquire the business document, verified user, active membership and selected staff schedule write fences in that order. Re-read and revalidate all authoritative booking inputs under those writes before reserving slots.
7. Booking notice, horizon, and cancellation rules use the appointment timezone snapshot.
8. `subtotalKobo` equals the sum of snapshot prices.
9. Deposit amount uses the service override or business default and integer arithmetic.
10. Guest name and phone are required. Email is optional.
11. A public reference alone cannot read an appointment.
12. A guest access token is HMAC signed from business id, appointment id, access version, and expiry. It is required with the reference for guest lookup or review and expires 30 days after appointment end.
13. A hold token is HMAC signed from business id, reservation id, fingerprint, version, and expiry. It is sent only in a header.
14. All slots from `occupiedStartAt` inclusive to `occupiedEndAt` exclusive are reserved.
15. History entries are append only.
16. The client generates public idempotency keys from at least 128 random bits and sends at most 128 characters. Validate the encoding and decoded length. For unauthenticated create retries this key is a private replay credential. Redact it from logs and persist only a server derived digest. For authenticated requests, include the authenticated actor and operation in the scope of the stored key so only that actor can replay it.

For multiple services, resolve each service policy from its override or the business default. The appointment policy is `REQUIRED` when any service is required, `OPTIONAL` when none is required and at least one is optional, and `NONE` otherwise. `depositRequiredKobo` is the sum of required service deposit amounts. Each percentage amount is calculated from that service price.

Optional deposits never block automatic confirmation. Authorized `STAFF` and `WALK_IN` sources may bypass public notice and booking horizon rules only with a controlled override reason. They never bypass business hours, staff schedule, service eligibility, or slot conflict rules.

## Professional selection

1. A request supplies either one specific `staffProfileId` or `staffSelection: "ANY"`, never both.
2. A specific selection validates only that professional.
3. `ANY` loads eligible profiles through a stable order of `sortOrder` then profile `_id`, calculates each candidate using that profile's assignment durations, and chooses the first candidate whose full occupied slot set can be acquired.
4. The selected stable `staffProfileId` is persisted and returned. `ANY` is never stored as a fake ObjectId.
5. A duplicate slot conflict for one `ANY` candidate may advance to the next eligible candidate within a bounded candidate set. The request returns `409 BOOKING_SLOT_UNAVAILABLE` only after no eligible candidate can acquire the requested time.
6. The idempotency fingerprint includes the original selection mode. A replay returns the originally assigned professional and never reallocates to another one.

## Appointment lifecycle

| Current state | Allowed next state | Trigger |
|---|---|---|
| New request | `PENDING` | Manual confirmation with no unmet required deposit |
| New request | `PENDING_PAYMENT` | Required deposit is not yet verified |
| New request | `CONFIRMED` | Automatic confirmation and every required deposit condition satisfied |
| `PENDING` | `CONFIRMED` | Authorized confirmation |
| `PENDING` | `CANCELLED` | Authorized cancellation or expiry policy |
| `PENDING_PAYMENT` | `PENDING` | Deposit verified but manual confirmation remains |
| `PENDING_PAYMENT` | `CONFIRMED` | Deposit verified and automatic confirmation applies |
| `PENDING_PAYMENT` | `CANCELLED` | Payment window or authorized cancellation |
| `CONFIRMED` | `IN_PROGRESS` | Authorized staff starts service |
| `CONFIRMED` | `CANCELLED` | Authorized cancellation |
| `CONFIRMED` | `NO_SHOW` | Authorized action after scheduled start |
| `IN_PROGRESS` | `COMPLETED` | Authorized staff completes service |
| `IN_PROGRESS` | `CANCELLED` | Exceptional manager action with reason |

`COMPLETED`, `CANCELLED`, and `NO_SHOW` are terminal in the initial release. Corrections require an explicit later administrative rule, not direct status mutation.

Pending and pending payment appointments continue to reserve their slots until an explicit cancellation or approved expiry process releases them.

## Slot derivation

The first service begins at `startAt`. Each later service begins after the prior service duration plus the larger of the prior after buffer and the next before buffer. `endAt` includes these internal transition intervals. The occupied interval begins at `startAt` minus the first before buffer and ends at the final service end plus its after buffer.

For every 15 minute instant from `occupiedStartAt` inclusive to `occupiedEndAt` exclusive, create one slot reservation. The number of documents is the occupied duration divided by 15.

## Temporary hold flow

The [SPEC 0005 handoff](../verification/spec-0005-final-acceptance.md#spec-0006-implementation-handoff) lists the verified catalogue, staff eligibility and scheduling components available for reuse, plus the transaction responsibilities and appointment decisions still open.

Use the [write fence coverage matrix](../verification/spec-0005-phase-3-implementation.md#write-fence-coverage) for hold, conversion, direct creation and rescheduling. All listed fences are actual MongoDB writes. Apply the same order, with any same-type documents sorted by ObjectId, and rely on the established transient transaction and ambiguous commit retry handling. Client schedule ETags do not change when a booking advances an internal fence. Before enabling the booking engine, define how incompatible confirmed appointments are reported and resolved. Schedule mutations must never silently cancel, move, or rewrite a confirmed appointment.

1. Validate catalogue, the specific or `ANY` staff selection, assignment durations, schedule, notice, and horizon.
2. Derive every slot key.
3. Start a transaction.
4. Take the approved business, user, membership, and schedule writes in order and revalidate the held inputs.
5. Reclaim only expired `HOLD` rows where `expiresAt <= now`. A missing or partial group cannot convert. Never reclaim a `BOOKED` row through hold expiry.
6. Insert all `HOLD` slot records with one reservation id, idempotency key, exact request fingerprint, token version, and expiry. Mark only the earliest slot as the idempotency anchor.
7. Commit and return the reservation id, reproducible signed token, and expiry.

Holds last five minutes from the server clock and retries preserve the original expiry. TTL cleanup is a backup. Conversion requires the signed token, business, reservation id, expiry, and exact booking request fingerprint. A retry with the same key and fingerprint returns an existing live hold. A retained consumed anchor returns `409 HOLD_ALREADY_CONSUMED`. An expired group can be removed in the transaction and the key reused once the anchor is gone. Different input with the same live key returns `409 IDEMPOTENCY_CONFLICT`. If the unique anchor insert loses a race, read the winner after abort and apply the same replay rules.

## Appointment creation transaction

For direct creation:

1. Validate all source records outside the transaction for fast feedback.
2. Start a transaction and read the source records needed for authoritative snapshots, including the selected professional's active assignments.
3. Take the approved business, user, membership, and schedule writes in order and revalidate the current booking inputs.
4. Delete matching expired holds.
5. Generate the appointment ObjectId in application memory.
6. Insert all `BOOKED` slot reservations with that appointment id.
7. Insert the appointment with fingerprint, payment counters, event version, snapshots, and initial event id.
8. Commit.

For hold conversion:

Reconstruct ordered intent from the stored anchor. Never substitute a professional, infer missing service input or accept client supplied prices. Compare current resolved terms with the original resolved fingerprint under the transaction fences. Changed authoritative terms return 409 HOLD_TERMS_CHANGED and require reconfirmation through a fresh hold. The conversion write checks expiry against fresh server time and MongoDB $$NOW. A successful BOOKED conversion clears the expiry for every row.

1. Start a transaction.
2. Verify the signed token and load every hold record through the reservation id.
3. Confirm the full expected slot set, exact request fingerprint, and unexpired `HOLD` state.
4. Take all required writes in the approved order and revalidate the current booking inputs and schedule.
5. Create the appointment.
6. Change all hold records to `BOOKED`, set appointment id, and clear expiry. Retain the request fingerprint and idempotency anchor for safe replay lookup.
7. Commit.

A duplicate unique slot key maps to `409 BOOKING_SLOT_UNAVAILABLE`.

## Cancellation transaction

1. Validate actor, policy, and current state.
2. Start a transaction.
3. Update the appointment to `CANCELLED` and append history.
4. Delete every booked slot reservation for the appointment.
5. Append a stable cancellation event id for later notification integration.
6. Commit.

Payment refund policy is separate. Cancelling an appointment never silently changes a successful payment.

## Rescheduling transaction

1. Validate actor, policy, source records, new schedule, and service eligibility. A time only change preserves every snapshot. A staff change preserves service identity, fixed price, buffers, deposit, and confirmation snapshots but resolves fresh durations and assignment ids from the target professional.
2. Derive old and new service timing and slot sets. When staff changes, recompute `endAt`, occupied boundaries, and each duration snapshot from the target assignments.
3. Start a transaction.
4. Load the appointment in its expected current state.
5. Take all required writes for the target professional in the approved order and revalidate the target booking inputs and schedule.
6. Delete only old slot keys outside the new set.
7. Insert only new slot keys outside the old set. Keep keys already owned by this appointment and group new slots under the existing reservation id.
8. Append the old interval and staff to schedule history. Preserve the previous staff display name, assignment ids and durations when replacing them.
9. Update current interval and actor metadata. When staff changes, update the staff display snapshot, assignment ids, duration snapshots, and derived interval while retaining the fixed service price snapshots.
10. Append a stable reschedule event id for later notification integration.
11. Commit.

If a new slot insert conflicts, the transaction aborts. The old appointment and old reservations remain unchanged.

Changing selected services is not a reschedule. It requires a separately specified appointment edit or cancellation and rebooking flow.

## Transaction retry and idempotency

1. Retry the full transaction only for errors labeled transient by MongoDB.
2. Retry commit for an unknown commit result.
3. Use bounded exponential backoff with a small maximum attempt count.
4. Reuse the same idempotency key and operation input for every retry.
5. Hash the canonical create input with SHA 256 using a fixed JSON array order. Include source, actor or guest scope, normalized contact, and either the ordered service ids, original staff selection mode and value, and UTC start, or the reservation id and digest of the submitted signed hold token. Authenticate the actor before replay. Check an existing appointment before requiring an unconsumed hold or rereading the catalogue.
6. Return the existing appointment when its scoped key and fingerprint match. Guest grants start at version `1`. Replay may sign the original grant only while its stored version is `1` and it remains unexpired. Revocation increments the version and replay omits the token. Rotation may change the token bytes while preserving the original grant. After a duplicate appointment key or an ambiguous commit, look up the winner before returning an error. If the outcome is still unknown, return `503` and require the same key on retry.
7. Return `409 IDEMPOTENCY_CONFLICT` when the key exists with different canonical input.
8. Do not retry validation, authorization, invalid state, or duplicate slot errors.
9. Log request id, operation name, attempt count, and safe error code. Do not log customer contact or tokens.

## API contracts

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/v1/public/availability` | Return advisory candidate starts for a specific professional or `ANY` eligible professional |
| `POST` | `/api/v1/public/appointment-holds` | Use `Idempotency-Key`, accept a specific professional or `ANY`, and return the actual selected professional, reservation id, signed token, and expiry |
| `DELETE` | `/api/v1/public/appointment-holds/:reservationId` | Release using `X-Booking-Hold-Token` |
| `POST` | `/api/v1/public/appointments` | Use `Idempotency-Key`, optional hold token header, specific professional or `ANY`, and create an appointment with the actual selected profile |
| `GET` | `/api/v1/public/appointments/:reference` | Use `X-Appointment-Access-Token` or authenticated ownership |
| `GET` | `/api/v1/admin/appointments` | Paginated business schedule |
| `GET` | `/api/v1/admin/appointments/:id` | Protected appointment detail |
| `POST` | `/api/v1/admin/appointments` | Create staff entered or walk in appointment |
| `PATCH` | `/api/v1/admin/appointments/:id/status` | Apply a valid transition using `If-Match: "appointment-<eventVersion>"` |
| `PATCH` | `/api/v1/admin/appointments/:id/reschedule` | Atomically change staff or time using `If-Match` |

## Security requirements

1. Rate limit public availability, hold, create, and lookup routes.
2. Business scope comes from trusted context.
3. Public lookup requires a valid signed guest access token or authenticated ownership beyond the reference.
4. Guest and hold token secrets remain server only. Tokens travel in headers, never route paths or logs.
5. Signed tokens include a configured key id. Rotation uses the new current key and retains old verification keys until their guest and hold tokens expire. Appointment access revocation increases `guestAccessVersion`.
6. Validate every referenced document inside the same business.
7. Customer contact appears only in protected responses and minimal verified public responses.
8. Role policy controls status transitions and rescheduling.
9. CSRF protection applies to cookie authenticated writes.
10. Logs omit contact details, hold tokens, and unrestricted notes.
11. Error responses do not reveal whether a customer identity exists.
12. An idempotent lifecycle replay and transaction result recovery must check the actor's current permission for the operation, not only appointment read access. A prior management event does not restore a removed role.

## Acceptance criteria

1. **AC-1:** Guest, registered, staff entered, and walk in appointments use the same validation and reservation rules.
2. **AC-2:** An appointment supports one or more ordered services and stores immutable service and staff snapshots.
3. **AC-3:** Every occupied 15 minute interval has one slot reservation.
4. **AC-4:** The unique `{ businessId, staffProfileId, slotStartAt }` index allows only one concurrent owner of a slot.
5. **AC-5:** Exactly one of two simultaneous overlapping booking transactions succeeds.
6. **AC-6:** Appointment and slot writes commit or abort together.
7. **AC-7:** A failed reschedule leaves the original appointment and reservations unchanged.
8. **AC-8:** Cancellation releases reservations atomically and preserves appointment history.
9. **AC-9:** Expired temporary holds cannot convert, and their slots can be reclaimed without waiting for TTL cleanup.
10. **AC-10:** Idempotent retries return one appointment and reject key reuse with different input.
11. **AC-11:** Status transitions reject invalid actor, state, and timing combinations.
12. **AC-12:** Required deposits prevent automatic confirmation until verified successful payment evidence exists.
13. **AC-13:** Cross business identifiers cannot read, change, or reserve another business resource.
14. **AC-14:** Public appointment lookup does not expose customer data through a reference alone.
15. **AC-15:** A concurrent schedule edit and booking cannot both commit against stale schedule state.
16. **AC-16:** An idempotent replay regenerates the original guest access response without storing plaintext token material.
17. **AC-17:** Hold conversion rejects any service, staff, time, or occupied slot input that differs from the held intent.
18. **AC-18:** One public hold idempotency key can identify only one reservation group, even when competing requests target different slots.
19. **AC-19:** A specific selection uses only that professional, while `ANY` selects one eligible professional deterministically and persists the actual stable profile id.
20. **AC-20:** Two professionals may contribute different duration snapshots for the same fixed price service, and changing staff during reschedule recomputes durations without changing price snapshots.

## Testing requirements

1. Unit test interval, service sequence, snapshot, subtotal, deposit, and slot derivation.
2. Unit test every allowed and rejected state transition.
3. Unit test manual and automatic confirmation with each deposit mode.
4. Integration test appointment and slot creation in a real transaction capable MongoDB test environment.
5. Run simultaneous overlapping create requests and prove one success and one `409`.
6. Run simultaneous hold requests and prove one success.
7. Test expired hold cleanup before TTL removal.
8. Test hold conversion with valid, invalid, expired, and reused tokens.
9. Test cancellation rollback after an injected failure.
10. Test reschedule success, conflict rollback, and overlap with some existing own slots.
11. Test transient transaction retry and unknown commit result handling.
12. Test idempotent replay and conflicting key reuse.
13. Test every cross business repository and HTTP path.
14. Test public lookup privacy and rate limit behavior.
15. Test the same idempotency key with matching and different canonical fingerprints, including unknown commit response recovery.
16. Test signed guest and hold token expiry, version revocation, header transport, and log redaction.
17. Test multiple service timing with adjacent buffers of different sizes.
18. Test booking against a simultaneous schedule edit and a stale schedule version.
19. Test simultaneous hold requests that reuse one idempotency key for matching and different slot sets.
20. Test specific and `ANY` selection, deterministic ordering, bounded fallback after a slot race, and idempotent replay preserving the original professional.
21. Test two profiles with different assignment durations for one service and a staff changing reschedule that recalculates timing while preserving price.
22. Test actual booking transactions against business closure, catalogue and assignment changes, membership suspension and revocation, and global user deactivation. Exercise both commit orderings and prove retries read current eligibility. Also verify that schedule edits do not silently affect confirmed appointments.

## Dependencies

1. SPEC 0002 connection, transaction, migration, and index foundation.
2. SPEC 0003 business settings, users, and memberships.
3. SPEC 0005 services, staff eligibility, and schedule calculation.
4. SPEC 0007 later consumes appointment event ids and adds payment evidence and notification integration. It is not a prerequisite for the appointment engine.

The appointment engine can create `PENDING_PAYMENT` before gateway integration exists. It must not pretend that an unverified payment succeeded. SPEC 0006 owns appointment events but does not create notification records.

## Implementation sequence

1. Implement appointment value objects, snapshots, interval derivation, and state machine.
2. Implement appointment and slot schemas with all indexes.
3. Implement transaction and idempotency helpers with bounded retries.
4. Implement a thin direct guest appointment path through validation, transaction, and response.
5. Add temporary holds and hold conversion.
6. Add registered, staff entered, and walk in sources through the same use case.
7. Add status transition and cancellation use cases.
8. Add rescheduling with atomic old and new slot replacement.
9. Add protected list, detail, and verified public lookup routes.
10. Add concurrency, rollback, idempotency, state, security, and HTTP tests.
11. Apply indexes before enabling booking traffic.

## Important tradeoffs

Fixed intervals create more documents than one appointment record, but they let MongoDB enforce staff slot uniqueness. The approach limits the first release to durations and buffers aligned to 15 minutes.

Transactions require a replica set deployment and careful retry handling. They keep appointments and their reservation keys consistent through cancellation and rescheduling.

## Deferred decisions

1. Appointment payment expiry duration. Pending payment appointments retain their slots until explicitly cancelled while no expiry policy is configured.
2. Customer initiated cancellation and reschedule policy details.
3. Future weighted, preference based, or load balancing rules beyond the accepted stable `sortOrder` and profile id `ANY` policy.
4. Canonical guest customer profiles and contact merging.
5. Variable interval, resource, group, and multi staff appointments.

## Renumbering history

This specification was previously SPEC 0012. It supersedes the former SPEC 0006 booking engine placeholder and retains its fixed 15 minute reservations, transaction behavior, temporary holds, cancellation, rescheduling, idempotency, and simultaneous request test requirements.

## Approved Phase 1 direction

Stage A and all ten booking policies were accepted by the developer. Honour configurable notice (default zero), horizon (default 30 days), five minute holds, explicit manual and deposit resolution, assisted cancellation and moves under configured notice, manual no show after 15 minutes, signed tenant and appointment bound guest grants with purpose, expiry and revocation, 409 for incompatible changes to unresolved visits, and immediate security suspension with existing visits preserved for management review. Expired holds are reclaimable without TTL. Appointment reservations never expire through hold cleanup. Payments remain unverified until SPEC 0007 evidence exists. Preserve complete ordered snapshots and never silently move or cancel appointments. Phase 1 implements persistence and domain foundations only.

Phase 1 evidence is in the [implementation report](../verification/spec-0006-phase-1-implementation.md). Its original foundation-only boundary is superseded by the final acceptance report above.

Phase 2 implements advisory availability and deterministic professional selection. The public endpoint accepts ordered `serviceIds`, inclusive `fromDate` and `toDate` and a specific profile or `staffSelection=ANY`. It evaluates full service timing, calendars, logical hold expiry, BOOKED rows and appointment overlaps. It never acquires slots. [Phase 2 evidence](../verification/spec-0006-phase-2-implementation.md) records the contract, technical limits and Phase 3 handoff. Transactional booking was subsequently verified in Phases 3 through 5 and audited in Phase 6.

Phase 3 adds transaction fenced direct and assisted creation, temporary holds and conversion, purpose scoped guest grants and verified lookup. [Implementation and verification report](../verification/spec-0006-phase-3-implementation.md). Appointment management and the remaining lifecycle actions belong to Phase 4. Booking signing configuration, index verification and transaction readiness are required before enabling writes.

Phase 4 implements protected listing and detail, manual confirmation, explicit pending resolution, cancellation, assisted rescheduling, start, completion and manual no show. The approved history objects preserve prior staff display snapshots and authoritative completion participants. Event versions and stable operation events prevent duplicate effects; reservation replacement and history commit together. Security exception review derives lost eligibility without delaying suspension. Financial snapshots, guest grant expiry and the four SPEC 0004 production release gates remain preserved. [Phase 4 implementation and verification](../verification/spec-0006-phase-4-implementation.md). Later integration and final acceptance require explicit Phase 5 and Phase 6 assignment.

Phase 5 verifies connected HTTP journeys across discovery, availability, holds, conversion, guest access and management using real session, CSRF and rate services on the retaining test database. It adds missing ordered race evidence, preserves all accepted schemas and database definitions, and corrects lifecycle replay permission checks after a role reduction. Accepted earlier evidence is reused rather than repeating the entire Atlas matrix. [Phase 5 integration report](../verification/spec-0006-phase-5-implementation.md) records exact fresh and reused evidence, remaining optional account and interface boundaries, and the Phase 6 acceptance handoff. No SPEC 0007 feature is implemented.

Phase 6 completes the final development acceptance audit against unchanged application source at `89f4602`. The [final report](../verification/spec-0006-final-acceptance.md) maps all 20 criteria and ten policies, records fresh offline verification and reused live evidence, and hands off payments, two-way ratings and notifications. Registered customer ownership uses the common booking service; a customer-only sign-in release and full booking frontend remain separately scoped. All 57 indexes, six migration checksums and four SPEC 0004 production gates are preserved. SPEC 0007 is not started.
