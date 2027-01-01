# Database Design

## Stage A acceptance and Phase 1 authorization (2026-12-31)

The developer explicitly accepted Stage A, policies D1 through D11 and the nineteen-index additive plan. The consolidated decision report in the conversation is the approval record. Phase 1 alone is authorized: payment/event/refund persistence, financial invariants, internal atomic counter foundations, deposit expiry persistence and migration 0007 (12 indexes, total 69; seven ledger records). Online collection, provider calls, actual payments/refunds, operational expiry, review implementation, notification workers and checkout UI remain deferred. Reviews add four indexes only in Phase 4; notifications add three only in Phase 5.

Acceptance clarifications: providerPaidAt is verified provider occurrence time, receipt receivedAt is arrival time and verifiedAt/history at is local verification/processing time. Late verification never resurrects cancelled/expired appointments. Historical deposit satisfaction is separate from gross collected, successful refunded, reserved refunds and net retained amounts. Uncertainty is not definitive failure. Refund initiation and replay require current OWNER authority and backend verified password/TOTP reauthentication within ten minutes.

Review-only proof never grants appointment management or payment access. Missing email leaves required deposit and confirmation obligations intact; it does not auto-confirm a booking. Online BALANCE/FULL enum values authorize no collection route. Timestamped webhook mode is explicitly approved without automatic legacy downgrade. Notification cleanup must not reopen historical delivery: originating operation replays return existing outcomes without re-enqueue, and automated recreation of purged historical intents is prohibited. Any future archive replay requires a separately approved deduplication strategy before use. This is the replay boundary accompanying the 30/90 day terminal-state retention policy.

All four SPEC 0004 production gates remain open. Dedicated retaining database authorization is limited to salon_test_002, using existing dedicated credentials and fixture-only cleanup. No production/development database access, new dependency, commit or push is authorized.

## Summary

The platform uses MongoDB Atlas through Mongoose. Application data uses shared collections, with `businessId` on every business owned document. The first release serves one salon, but the data model can support more salons without moving records into new collections.

The booking engine reserves fixed 15 minute staff slots inside MongoDB transactions. A unique index makes concurrent use of the same slot fail at the database boundary.

## Approved decisions

1. Use shared collections for all businesses.
2. Store business ownership in `memberships`, not in global `users`.
3. Use ObjectId values for document identity and references.
4. Store money as integer kobo and currency as `NGN`.
5. Store instants as UTC BSON Date values.
6. Resolve local schedules through the business IANA timezone, initially `Africa/Lagos`.
7. Use a fixed booking interval of 15 minutes.
8. Use transactions for appointment and slot reservation changes.
9. Keep financial history and appointment snapshots after catalogue changes.
10. Deactivate referenced records instead of deleting them.

## Tenant model

### Rationale

Shared collections keep infrastructure and maintenance costs low for the first salon. A separate database per salon would provide a stronger administrative boundary with more provisioning and migration work. Separate collections per salon would avoid mixing records in one collection but would multiply index definitions and collection maintenance. Shared collections accept larger compound indexes and put isolation responsibility on the API. A future rollout can add trusted hostname resolution and membership selection without changing where tenant data lives.

An appointment overlap query can show which times look available. Two requests may still see the same time as free before either writes. Fixed 15 minute slots turn each overlap into a duplicate key that MongoDB can reject. The cost is more reservation records, aligned service timing, and a deployment that supports transactions.

`businesses` is the tenant root. Every other business owned collection starts common query indexes with `businessId`. The API must obtain the active business from trusted server context. It must never accept a client supplied `businessId` as proof of access.

Users are global identities. Memberships grant a user roles in one business. This allows one user to join more than one business later without duplicating credentials.

MongoDB does not provide row level tenant security. Tenant isolation therefore depends on backend guards, business scoped repository methods, compound indexes, and tests that attempt cross business access.

## Collection set

The initial application collections are:

1. `businesses`
2. `users`
3. `memberships`
4. `services`
5. `staffProfiles`
6. `staffSchedules`
7. `appointments`
8. `slotReservations`
9. `payments`
10. `reviews`
11. `notifications`

Authentication sessions belong to SPEC 0004. Migration metadata may use an internal `databaseMigrations` collection. Neither changes the approved business domain collection set.

## Shared field conventions

| Field | Type | Rule |
|---|---|---|
| `_id` | ObjectId | Generated by MongoDB |
| `businessId` | ObjectId | Required on every business owned document |
| `createdAt` | Date | UTC instant from Mongoose timestamps |
| `updatedAt` | Date | UTC instant from Mongoose timestamps |
| `createdByUserId` | ObjectId or null | Required for protected manual writes where an actor exists |
| `updatedByUserId` | ObjectId or null | Updated for protected manual writes where an actor exists |
| `schemaVersion` | integer | Starts at `1` where data migrations may change shape |

Mongoose schemas use explicit collection names, `strict: "throw"`, timestamps, explicit indexes, and typed response mappers. Production must disable automatic index creation. Deployment scripts create and verify indexes before application code depends on them.

## Businesses

`businesses` stores public identity and the settings that apply to one salon.

| Field | Type | Required | Notes |
|---|---|---|---|
| `name` | string | yes | Trimmed display name |
| `slug` | string | yes | Lowercase public identifier |
| `status` | enum | yes | `ACTIVE` or `INACTIVE` |
| `timezone` | string | yes | Valid IANA timezone, default `Africa/Lagos` |
| `currency` | string | yes | `NGN` in the first release |
| `contact` | object | yes | Public phone, optional email, WhatsApp number, and configured address |
| `branding` | object | yes | Public logo and image URLs, colours, and display text |
| `serviceCategories` | array | yes | Embedded category subdocuments with stable ObjectId, name, slug, description, order, lifecycle, deactivation time, and optimistic version |
| `openingHours` | array | yes | Weekly business opening intervals in local wall clock time |
| `closures` | array | yes | Bounded business-local date closures. Empty intervals mean all day. |
| `hoursVersion` | integer | yes | Zero for the initial hours, incremented when hours or closures change |
| `bookingSettings` | object | yes | Confirmation mode, notice limits, booking horizon, cancellation rules, and `slotIntervalMinutes: 15` |
| `depositSettings` | object | yes | Default deposit policy and allowed manual methods |
| `notificationSettings` | object | yes | Enabled channels and sender configuration references |

Indexes:

1. Unique `{ slug: 1 }`.
2. `{ status: 1 }` for operational lookup.

At least one active owner membership with an active user must exist for an active business. SPEC 0003 defines the shared business write that serializes changes to this invariant.

## Users and memberships

`users` stores global identities. It does not contain business roles.

| User field | Type | Required | Notes |
|---|---|---|---|
| `displayName` | string | yes | Private identity display name |
| `emailNormalized` | string or null | conditional | Lowercase email when supplied |
| `phoneE164` | string or null | conditional | Normalized international phone when supplied |
| `passwordHash` | string or null | no | Argon2id hash for password accounts |
| `status` | enum | yes | `ACTIVE`, `SUSPENDED`, or `DEACTIVATED` |
| `emailVerifiedAt` | Date or null | no | UTC instant |
| `phoneVerifiedAt` | Date or null | no | UTC instant |
| `lastLoginAt` | Date or null | no | UTC instant |

At least one of `emailNormalized` or `phoneE164` is required for a persisted user. National phone input uses Nigeria as the default region and persists canonical E.164 through `libphonenumber-js`. Partial unique indexes enforce uniqueness for each populated identity. Guest bookings do not create a user.

`memberships` links a global user to a business.

| Membership field | Type | Required | Notes |
|---|---|---|---|
| `businessId` | ObjectId | yes | Tenant owner |
| `userId` | ObjectId | yes | Global user |
| `roles` | enum array | yes | One or more of `OWNER`, `MANAGER`, `RECEPTIONIST`, `STAFF`, `CUSTOMER` |
| `status` | enum | yes | `INVITED`, `ACTIVE`, `SUSPENDED`, or `REVOKED` |
| `staffProfileId` | ObjectId or null | no | Required when staff access is tied to a profile |
| `invitedByUserId` | ObjectId or null | no | Audit actor |
| `activatedAt` | Date or null | no | UTC instant |
| `revokedAt` | Date or null | no | UTC instant |
| `history` | array | yes | Append only role and status events with event id, prior values, new values, actor, reason, and UTC time |

Indexes:

1. Unique `{ businessId: 1, userId: 1 }`.
2. `{ businessId: 1, status: 1, roles: 1 }`.
3. Partial unique `{ businessId: 1, staffProfileId: 1 }` when `staffProfileId` exists.

Active roles grant the union of their permissions. An inactive membership grants none. An active membership containing `STAFF` must link to one active staff profile in the same business.

### Phase 4 password persistence design

Use the existing global `passwordResetTokens` collection with `auth_reset_selector_unique`, `auth_reset_user_active_unique` and `auth_reset_expiry_ttl`. The proposed email proof binding adds fields to new reset documents only. The service enforces expiry even while TTL cleanup is pending. Password mutations use the existing user write lock and session and challenge indexes for account wide revocation. The baseline remains 39 named indexes and two migration records. See the [Phase 4 data model and rollout plan](../specs/0004-phase-4-password-recovery-and-changes.md#database-and-rollout-plan).

## Services

`services` stores the live catalogue. Appointments store snapshots and never depend on current service values for historical totals.

| Field | Type | Required | Notes |
|---|---|---|---|
| `businessId` | ObjectId | yes | Tenant owner |
| `categoryId` | ObjectId | yes | Refers to an embedded business category |
| `name` | string | yes | Trimmed display name |
| `slug` | string | yes | Lowercase business scoped slug |
| `description` | string | yes | Length limited public text |
| `priceKobo` | integer | yes | Zero or greater |
| `bufferBeforeMinutes` | integer | yes | Zero or positive multiple of 15 |
| `bufferAfterMinutes` | integer | yes | Zero or positive multiple of 15 |
| `imageUrls` | string array | yes | Managed storage URLs, no binary data |
| `depositPolicy` | object | yes | `INHERIT`, `NONE`, `OPTIONAL`, or `REQUIRED`, plus fixed kobo or basis points when needed |
| `sortOrder` | integer | yes | Business controlled order |
| `isActive` | boolean | yes | Public availability flag |
| `deactivatedAt` | Date or null | no | Soft deletion record |
| `version` | integer | yes | Optimistic update version |

Indexes:

1. Unique `{ businessId: 1, slug: 1 }`.
2. `{ businessId: 1, isActive: 1, categoryId: 1, sortOrder: 1, _id: 1 }`.
3. `{ businessId: 1, updatedAt: -1, _id: -1 }`.

## Staff profiles and schedules

`staffProfiles` represents the business owned public and operational profile for a professional. A pending profile may exist during invitation preparation, but every active professional requires an active same business membership and login account. The membership `staffProfileId` is the authoritative profile and account link.

| Field | Type | Required | Notes |
|---|---|---|---|
| `businessId` | ObjectId | yes | Tenant owner |
| `slug` | string | yes | Public business scoped slug |
| `displayName` | string | yes | Public professional name |
| `bio` | string | yes | Length limited public profile |
| `specialties` | string array | yes | Display and search labels |
| `serviceAssignments` | subdocument array | yes | Bounded unique service relationships with stable id, duration, lifecycle, and version |
| `imageUrl` | string or null | no | Managed storage URL |
| `sortOrder` | integer | yes | Public order |
| `status` | enum | yes | `PENDING`, `ACTIVE`, or `INACTIVE` |
| `deactivatedAt` | Date or null | no | Soft deletion record |
| `version` | integer | yes | Optimistic update version |

Indexes:

1. Unique `{ businessId: 1, slug: 1 }`.
2. `{ businessId: 1, status: 1, sortOrder: 1, _id: 1 }`.
3. `{ businessId: 1, "serviceAssignments.serviceId": 1, status: 1 }`.

Each assignment has one same business `serviceId`, an explicit `durationMinutes` from 15 through 480 in 15 minute steps, lifecycle fields, and a stable subdocument ObjectId. Price never appears on an assignment. One profile contains at most one assignment for a service. The existing partial unique membership index `{ businessId: 1, staffProfileId: 1 }` prevents two memberships from claiming one profile.

Public discovery resolves the active profile, verified user and active STAFF membership, plus at least one active assignment whose service and category are active. This does not require a staff schedule. A valid configured schedule and working window are prerequisites for Phase 3 booking eligibility. SPEC 0006 checks occupied duration and reservation state to determine actual availability.

`staffSchedules` contains one schedule per staff profile. Weekly hours, breaks, days off, and date exceptions are embedded because they are loaded and changed as one bounded schedule.

| Field | Type | Required | Notes |
|---|---|---|---|
| `businessId` | ObjectId | yes | Tenant owner |
| `staffProfileId` | ObjectId | yes | Staff profile in the same business |
| `timezone` | string | yes | Must match the business timezone in the first release |
| `weeklyRules` | array | yes | Day number and nonoverlapping local time intervals |
| `breaks` | array | yes | Recurring local time intervals by day |
| `exceptions` | array | yes | Local date with `DAY_OFF`, `CUSTOM_HOURS`, or `TIME_OFF`, with intervals where applicable |
| `effectiveFromLocalDate` | string | yes | `YYYY-MM-DD` business local date |
| `version` | integer | yes | Increased for optimistic concurrency |
| `reservationFence` | integer | yes | Increased by booking transactions to contend with schedule edits |

The unique index is `{ businessId: 1, staffProfileId: 1 }`. Phase 3 schedule replacements write both the business and schedule documents, incrementing the schedule revision. SPEC 0006 takes actual writes on the business, selected user, membership and schedule before revalidating the booking inputs and claiming slots. The booking write increments `reservationFence` separately from the schedule revision. SPEC 0006 must protect existing confirmed appointments before enabling appointment writes.

## Appointments

An appointment is the canonical booking record for online bookings, staff created bookings, and walk ins.

| Field | Type | Required | Notes |
|---|---|---|---|
| `businessId` | ObjectId | yes | Tenant owner |
| `reference` | string | yes | Random public reference, not sufficient alone for access |
| `idempotencyKey` | string | conditional | Required for public and retryable create operations |
| `idempotencyFingerprint` | string or null | conditional | SHA 256 of the normalized create input |
| `source` | enum | yes | `ONLINE`, `STAFF`, or `WALK_IN` |
| `customerUserId` | ObjectId or null | no | Registered customer identity |
| `customerSnapshot` | object | yes | Name, normalized phone, optional email at booking time |
| `guestAccessVersion` | integer or null | conditional | Required for guest self service and increased to revoke access |
| `guestAccessExpiresAt` | Date or null | conditional | Required for guest self service, 30 days after appointment end |
| `staffProfileId` | ObjectId | yes | Assigned professional |
| `staffSnapshot` | object | yes | Display name at booking time |
| `services` | array | yes | Ordered service snapshots with service id, name, price, duration, and buffers |
| `startAt` | Date | yes | Customer appointment start in UTC |
| `endAt` | Date | yes | Customer appointment end in UTC |
| `occupiedStartAt` | Date | yes | Start including first buffer |
| `occupiedEndAt` | Date | yes | End including final buffer |
| `timezone` | string | yes | Business timezone snapshot |
| `status` | enum | yes | Appointment lifecycle state |
| `confirmationModeSnapshot` | enum | yes | `MANUAL` or `AUTOMATIC` |
| `subtotalKobo` | integer | yes | Sum of service snapshot prices |
| `depositRequiredKobo` | integer | yes | Calculated at creation |
| `paidKobo` | integer | yes | Materialized successful charge total, starts at zero |
| `refundedKobo` | integer | yes | Materialized successful refund total, starts at zero |
| `paymentVersion` | integer | yes | Increased by each committed payment or refund |
| `currency` | string | yes | `NGN` |
| `eventVersion` | integer | yes | Monotonic appointment event version |
| `statusHistory` | array | yes | Event id, version, state, time, actor, reason, and completionParticipants for new completion events |
| `scheduleHistory` | array | yes | Event id, version, prior staff identity and staffSnapshot display name, interval and service snapshots for reschedules |
| `cancelledAt` | Date or null | no | UTC instant |
| `cancellationReasonCode` | string or null | no | Controlled reason, not unrestricted sensitive text |

Appointment states are `PENDING`, `PENDING_PAYMENT`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, and `NO_SHOW`.

Approved Phase 4 history additions are strict embedded objects. New schedule history entries include `staffSnapshot: { displayName }`, copied from the appointment before reassignment, never from a later profile lookup. New COMPLETED status events include `completionParticipants: { staffProfileId, staffUserId, staffMembershipId }`, derived under transaction fences from the final assignment and its authoritative tenant membership and global user. The actor fields identify the recorder separately. The appointment retains the customer relationship and tenant. Existing history is immutable. Legacy missing snapshots remain absent and do not prove historical identities. No backfill, index or migration is introduced; the baseline remains 57 definitions and six unchanged migration records.

Indexes:

1. Unique `{ businessId: 1, reference: 1 }`.
2. Partial unique `{ businessId: 1, idempotencyKey: 1 }` when the stored key digest is a string. Null keys do not participate.
3. `{ businessId: 1, staffProfileId: 1, startAt: 1, status: 1 }`.
4. `{ businessId: 1, status: 1, startAt: 1 }`.
5. `{ businessId: 1, customerUserId: 1, startAt: -1 }`.
6. `{ businessId: 1, "customerSnapshot.phoneE164": 1, startAt: -1 }`.

Appointment queries help display schedules, but they are not the concurrency lock.

For multiple services, resolve each service deposit policy from its override or the business default. The appointment policy is `REQUIRED` when any selected service resolves to required, `OPTIONAL` when none is required and at least one is optional, and `NONE` otherwise. `depositRequiredKobo` is the sum of the calculated required service deposits. Optional deposits never block automatic confirmation. Each service snapshot takes duration from the selected professional's active assignment and takes name, price, and buffers from the service.

Service timing is deterministic. The first service begins at `startAt`. Each later service begins after the prior service duration plus the larger of the prior after buffer and the next before buffer. `endAt` includes these internal transition intervals. `occupiedStartAt` is `startAt` minus the first before buffer. `occupiedEndAt` is the final service end plus its after buffer.

Guest self service uses a signed token whose payload contains business id, appointment id, guest access version, and expiry. SPEC 0006 defines replay authorization and token revocation. A replay may reissue an unexpired original grant while that grant remains active.

## Slot reservations

Each occupied 15 minute interval creates one `slotReservations` document.

| Field | Type | Required | Notes |
|---|---|---|---|
| `businessId` | ObjectId | yes | Tenant owner |
| `staffProfileId` | ObjectId | yes | Reserved professional |
| `slotStartAt` | Date | yes | UTC instant aligned to 15 minutes |
| `reservationId` | string | yes | Groups every slot in one hold or appointment |
| `state` | enum | yes | `HOLD` or `BOOKED` |
| `appointmentId` | ObjectId or null | no | Required for `BOOKED` |
| `holdIdempotencyKey` | string or null | no | Required for a public hold |
| `holdRequestFingerprint` | string or null | no | SHA 256 of normalized staff, service, time, and occupied slot input |
| `holdInputFingerprint` | string or null | conditional | Immutable server digest of original normalized request and actor scope, required for new HOLD anchors |
| `holdIntent` | strict object or null | conditional | Ordered serviceIds, original SPECIFIC or ANY mode, requestedStaffProfileId only for SPECIFIC, and UTC startAt, immutable on new HOLD anchors |
| `holdTokenVersion` | integer or null | no | Required for `HOLD` and used by the signed token |
| `isHoldAnchor` | boolean | yes | True only on the earliest slot in a hold group |
| `expiresAt` | Date or null | no | Required for `HOLD`, null for `BOOKED` |

Indexes:

1. Unique `{ businessId: 1, staffProfileId: 1, slotStartAt: 1 }`.
2. `{ businessId: 1, reservationId: 1 }`.
3. `{ businessId: 1, appointmentId: 1 }`.
4. TTL `{ expiresAt: 1 }` with `expireAfterSeconds: 0`.
5. Unique partial `{ businessId: 1, holdIdempotencyKey: 1 }` where `isHoldAnchor` is true and the key exists.

TTL cleanup is eventual. Before acquiring slots, the transaction may delete matching expired holds where `expiresAt <= now`. The unique index remains the final conflict decision.

The approved Phase 3 anchor additions introduce no collection, index, backfill or migration record. All 57 managed definitions and six checksums remain the baseline. The existing staffProfileId is the actual professional, and requestedStaffProfileId must equal it for SPECIFIC. Resolved terms and original request fingerprints have distinct roles. Conversion rejects missing legacy intent and compares the full current terms under the existing fences. Conditional takeover may replace an expired physical slot row for a fresh reservationId, preserving immutable intent within each logical hold. A stale release matches the old group and cannot remove the new owner. BOOKED rows never match hold expiry cleanup. See the [Phase 3 report](../verification/spec-0006-phase-3-implementation.md).

### Booking transaction

1. Validate the business, services, professional, schedule, notice rules, and aligned interval.
2. Start a MongoDB session and transaction.
3. Write the active business, selected verified active user, linked active STAFF membership and scoped schedule in order. Increment the schedule reservation fence against the expected revision. Revalidate all inputs within that session. See the [writer matrix](../verification/spec-0005-phase-3-implementation.md#write-fence-coverage).
4. Remove expired holds for the requested slot keys.
5. Insert every requested slot reservation and mark only the earliest hold slot as the idempotency anchor.
6. Create the appointment with immutable snapshots, or convert the verified hold after an exact fingerprint match.
7. Commit the transaction.
8. Map duplicate slot key errors to HTTP `409` with code `BOOKING_SLOT_UNAVAILABLE`.

Cancellation updates the appointment and deletes its booked slot records in one transaction. Rescheduling keeps shared keys, deletes only obsolete keys and inserts only additional keys in the same reservation group. If any new slot conflicts, the transaction aborts and the old reservation remains. The [Stage A report](../verification/spec-0006-readiness.md) separates proposed migration and conflict policies from deployed definitions.

The transaction runner retries the full operation only for MongoDB transient transaction errors. It retries commit for unknown commit results. Every retry uses the same idempotency key and bounded backoff. Validation failures, duplicate slot conflicts, and permission failures are not retried.

## Payments, reviews and notifications (SPEC 0007 proposal)

Payment and provider event persistence are implemented in Phase 1; review and notification schemas remain undeployed. The [Stage A readiness report](../verification/spec-0007-readiness.md) replaces the earlier undeployed tables here with exact proposed fields and ordered index options. The [canonical specification](../specs/0007-payments-reviews-notifications.md) retains scope and acceptance criteria. Stage A is explicitly accepted.

Propose `payments` for charge/refund rows, `paymentProviderEvents` for durable minimal webhook receipts, `reviews` for both directions and `notifications` as transactional outbox. No separate refund, customer, rating aggregate or queue collection. Records require trusted businessId; secrets and raw provider payloads are excluded. Reviews bind completion events and recorded serving participants, independently of current authorization.

Appointment additions cover prospective deposit deadlines/worker leases, historical deposit satisfaction and review grant metadata. The required deposit validator needs explicit reconciliation before post service refunds. Original appointment guest grants never extend silently. Missing legacy completion/deadline evidence is not backfilled.

Proposed migrations `0007-payments-provider-events`, `0008-two-way-reviews`, `0009-notification-outbox` add 12, 4 and 3 definitions, for totals 69, 73 and 76 with nine eventual ledger records. Preserve all original 57 definitions and six checksums. New appointment indexes must use a separate additive manifest outside the old dynamic schema enumeration. No deployment occurs in Stage A; exact names, key order, uniqueness and partial filters are in readiness.

Gross paidKobo includes every verified successful charge. refundedKobo includes successful refund rows only; inflight/unknown refunds reserve refundable money separately. Financial effects, counters, events and enabled notification intent commit together; provider I/O stays outside retryable transactions. Late/duplicate funds never restore cancelled reservations. No TTL on financial/review history or BOOKED rows. Publication, refund, expiry, mail retry/retention and worker deployment decisions remain open.

## Time rules

The API accepts an ISO 8601 instant with an offset or a local date and time plus an explicit business timezone context. It converts once at the boundary and stores UTC Date values. Weekly schedules and exceptions remain local wall clock values because they describe recurring local business time.

Weekdays use ISO numbering, Monday is 1 and Sunday is 7. Intervals are half open, with the start included and the end excluded. `24:00` is allowed only as an interval end and normalizes to the next local midnight. Overnight intervals remain outside the first release.

Phase 3 uses Node's built-in `Intl` for IANA timezone conversion. The date-specific schedule eligibility check fails closed at missing or repeated wall times. SPEC 0006 owns explicit offset validation at the booking API boundary.

Availability generation must handle invalid or repeated local times even though `Africa/Lagos` currently has no daylight saving change. Appointment records retain the timezone snapshot used at creation.

## Money rules

All persisted amounts use integer kobo. Percentages use integer basis points, where 100 basis points equals one percent. Deposit calculation uses integer arithmetic and a documented rounding rule. The initial rule rounds a percentage deposit to the nearest kobo, with half values rounded up.

## Deletion and audit rules

1. Services, staff profiles, memberships, users, and businesses use status changes or deactivation fields.
2. Appointments, successful payments, and refunds are never hard deleted through application flows.
3. Appointment status and schedule changes append history entries.
4. Payment corrections use new records or controlled status transitions. They do not overwrite successful transaction evidence.
5. Membership role and status changes append prior values, new values, actor, reason, event id, and UTC time.
6. Mutable protected records store actor identifiers where an actor exists.
7. SPEC 0004 adds a dedicated append only `authSecurityEvents` collection for authentication and authorization security events. A general audit log for all other business operations remains a later decision.

## Index and migration management

SPEC 0004 Phase 1 registers nine authentication collections in migration `0002-auth-indexes`. The core manifest and checksum remain owned by `0001-core-indexes`. The `authRateLimits` collection uses a unique index on policy purpose, HMAC subject hash and window start, plus a TTL index on `expiresAt`. The limiter enforces expiry independently of TTL deletion.

Phase 3 adds the nullable `authChallenges.onboardingInvitationId` reference without a backfill. Older rows and non-invitation challenges keep their existing behavior. Invitation replacement preserves the membership ID and claims the pending slot with a fresh invitation ID. The membership uniqueness index and transaction boundaries protect activation, authorization history and first-session issuance. The retaining tests verify both existing migration records and all 39 named indexes before and after the run.

Phase 5 reuses the existing session, challenge, TOTP credential, recovery code and security event collections. New second-factor challenges carry `proofTotpCredentialId`. Active factors carry an optional `recentFailureTimes` array of at most ten UTC dates. Older in-flight second-factor challenges restart sign-in. Legacy TOTP rows need no backfill. Session inventory uses existing business-scoped indexes and bounded timestamp and ID pagination. Authenticator replacement uses the existing partial unique pending and active factor indexes. Both migration files and their 39 verified index definitions remain the baseline. See the [Phase 5 persistence and rollout rules](../specs/0004-phase-5-authenticator-and-sessions.md#persistence-audit-and-delivery).

Development may create indexes through explicit setup commands. Production uses `autoIndex: false`. Each schema change must include an idempotent migration or index step, an expected index list, and a rollback note.

Index deployment order is:

1. Check existing data for duplicates or invalid values.
2. Backfill new fields in bounded batches when required.
3. Create nonunique supporting indexes.
4. Create unique or partial indexes after cleanup.
5. Deploy code that depends on the new contract.
6. Remove obsolete indexes only after the old code path is retired.

Migrations must be safe to resume. Destructive field removal requires a separate later migration after a compatibility period.

## Query performance rules

1. Every business list query uses a matching index that begins with `businessId`.
2. Lists use cursor pagination where records can grow without a small bound.
3. Public catalogue reads project only public fields.
4. Availability reads schedules and slot reservations for a bounded date range.
5. Reports aggregate indexed payment and appointment fields. They do not load full documents into application memory.
6. Query plans for high use paths must be checked with representative data before production release.

## Decisions requiring later confirmation

1. Whether guest customer history needs a canonical `customers` collection instead of lookup by normalized appointment contact.
2. The final retention periods for expired holds, failed notifications, personal contact data, and operational metadata.
3. Paystack is approved direction; the detailed Stage A webhook/reconciliation contract awaits acceptance.
4. Existing Resend is approved direction; mail retry/retention and deployment policies await acceptance.
5. Whether review publication is automatic or requires moderation.
6. Whether a general append only audit log beyond SPEC 0004 authentication security events is required before a later compliance target.

## Approved Phase 1 direction

Stage A and all ten booking policies were accepted by the developer. Honour configurable notice (default zero), horizon (default 30 days), five minute holds, explicit manual and deposit resolution, assisted cancellation and moves under configured notice, manual no show after 15 minutes, signed tenant and appointment bound guest grants with purpose, expiry and revocation, 409 for incompatible changes to unresolved visits, and immediate security suspension with existing visits preserved for management review. Expired holds are reclaimable without TTL. Appointment reservations never expire through hold cleanup. Payments remain unverified until SPEC 0007 evidence exists. Preserve complete ordered snapshots and never silently move or cancel appointments. Phase 1 implements persistence and domain foundations only.

SPEC 0006 Phase 1 deploys eleven additive indexes through 0006-appointment-slot-indexes, bringing the verified retaining baseline to 57 definitions and six records. Original checksums remain unchanged. Resolved deposit details live on each service snapshot and the appointment stores their aggregate mode and required amount. [Implementation evidence](../verification/spec-0006-phase-1-implementation.md).

## SPEC 0006 final acceptance boundary

The appointment backend is development complete with the same 57 definitions and six migration checksums. Phase 6 changes no schema or migration and reuses accepted live preflight/postflight evidence. The [final report](../verification/spec-0006-final-acceptance.md) documents immutable monetary/deposit snapshots, historical serving participants and stable committed lifecycle events for SPEC 0007. Those records do not implement payments, ratings or durable notification intent. Legacy missing participant evidence cannot establish verified rating relationships.

## SPEC 0007 Phase 1 persistence boundary

Payment and provider event schemas, internal financial counter/refund reservation helpers, nullable appointment deadline and historical satisfaction evidence, and the independent migration 0007 manifest are implemented. The authorized retaining target uses 69 managed indexes and seven ledger records, preserving the original 57 definitions and six digests. Review and notification indexes remain deferred. See the [Phase 1 implementation and verification report](../verification/spec-0007-phase-1-implementation.md).

This adds no payment/provider/refund HTTP route, gateway adapter, webhook verification, actual collection/refund, review credential or notification worker. Internal success evidence in tests is fictional and is not external payment verification. Existing required deposit rules still gate confirmation and service entry; historical satisfaction permits preserving completed visits after refunds but never substitutes for current funds when starting a visit. Phase 2 and Phase 3 require separate assignments. All existing production release gates remain open.


## SPEC 0007 Phase 2A authorized increment (2027-01-01)

The developer separately assigned Phase 2A after accepting Phase 1. This supersedes earlier Phase 1 only authorization statements for the assigned deposit integration, signature admission, authoritative verification and expiry reconciliation increment. External gateway requests remain prohibited in Phase 2A. The approved nullable immutable `payments.depositSnapshot.selection` records `REQUIRED` or `INCLUDE_OPTIONAL` on new online intents. Legacy selection is not inferred. No index, migration, backfill or dependency is added. The baseline remains 69 definitions and seven migration checksums.

See the [Phase 2A report](../verification/spec-0007-phase-2-implementation.md) for implemented contracts and actual verification, and the [Phase 2B checklist](../verification/spec-0007-phase-2b-checklist.md) for separate external TEST setup. Refund execution, ratings, notification delivery and checkout frontend remain deferred. Production release gates remain open.
