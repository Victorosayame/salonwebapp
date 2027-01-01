# API Contracts

## Stage A acceptance and Phase 1 authorization (2026-12-31)

The developer explicitly accepted Stage A, policies D1 through D11 and the nineteen-index additive plan. The consolidated decision report in the conversation is the approval record. Phase 1 alone is authorized: payment/event/refund persistence, financial invariants, internal atomic counter foundations, deposit expiry persistence and migration 0007 (12 indexes, total 69; seven ledger records). Online collection, provider calls, actual payments/refunds, operational expiry, review implementation, notification workers and checkout UI remain deferred. Reviews add four indexes only in Phase 4; notifications add three only in Phase 5.

Acceptance clarifications: providerPaidAt is verified provider occurrence time, receipt receivedAt is arrival time and verifiedAt/history at is local verification/processing time. Late verification never resurrects cancelled/expired appointments. Historical deposit satisfaction is separate from gross collected, successful refunded, reserved refunds and net retained amounts. Uncertainty is not definitive failure. Refund initiation and replay require current OWNER authority and backend verified password/TOTP reauthentication within ten minutes.

Review-only proof never grants appointment management or payment access. Missing email leaves required deposit and confirmation obligations intact; it does not auto-confirm a booking. Online BALANCE/FULL enum values authorize no collection route. Timestamped webhook mode is explicitly approved without automatic legacy downgrade. Notification cleanup must not reopen historical delivery: originating operation replays return existing outcomes without re-enqueue, and automated recreation of purged historical intents is prohibited. Any future archive replay requires a separately approved deduplication strategy before use. This is the replay boundary accompanying the 30/90 day terminal-state retention policy.

All four SPEC 0004 production gates remain open. Dedicated retaining database authorization is limited to salon_test_002, using existing dedicated credentials and fixture-only cleanup. No production/development database access, new dependency, commit or push is authorized.

## Summary

The REST API uses appointment resources for the booking lifecycle. Public and protected routes never accept `businessId` as authorization scope. The API returns integer kobo amounts, UTC timestamps, and stable error codes.

These routes define the direction for later feature specifications. They do not authorize implementation outside the current numbered specification.

## Conventions

| Concern | Contract |
|---|---|
| Base path | `/api/v1` |
| Body format | JSON |
| Date values | ISO 8601 with an offset, returned as UTC |
| Money | Integer kobo plus currency code |
| Pagination | Opaque cursor plus bounded `limit`, default 25 and maximum 100 |
| Business scope | Trusted server context only |
| Validation | Route params, query values, and bodies |
| Responses | Explicit DTOs, never raw Mongoose documents |
| Errors | Stable `code`, safe `message`, and `requestId` |
| Idempotency | `Idempotency-Key` header with at least 128 bits of randomness for retryable hold, appointment, and payment creates |
| Guest appointment proof | `X-Appointment-Access-Token` header |
| Hold proof | `X-Booking-Hold-Token` header |
| Optimistic update | `If-Match` header carrying the current version tag |

The user experience may use the word booking. The API and persistence resource is `appointment`.

## Health endpoints

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health/live` | Process liveness with no dependency claim |
| `GET` | `/health/ready` | MongoDB ping and successful startup transaction probe state |
| `GET` | `/health` | Compatibility alias for readiness |

## Business context

Public requests resolve `DEFAULT_BUSINESS_SLUG` from server only configuration through the unique business slug index. Protected requests resolve the business from the active authenticated membership. A body, query value, or arbitrary header named `businessId` cannot grant access. Hostname mapping belongs to a future multi salon increment.

## List and cursor contract

List endpoints use a stable resource sort plus `_id` as the final tie breaker. The cursor is an opaque base64url value that encodes the last sort values and is validated by the server. Clients must not construct or edit it. Invalid cursors return `400 INVALID_CURSOR`.

Appointment lists sort by `startAt` then `_id`. Payment and notification lists sort by `createdAt` then `_id`. Public reviews sort by `publishedAt` then `_id`. Public availability accepts at most 31 local dates and may apply the smaller business booking horizon.

## Public catalogue endpoints

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/public/business` | Public salon profile and safe settings |
| `GET` | `/public/services` | Active services with category and public price |
| `GET` | `/public/services/:slug` | Active service detail |
| `GET` | `/public/staff` | Active public staff profiles |
| `GET` | `/public/staff/:slug` | Public staff detail and eligible services |
| `GET` | `/public/gallery` | Published gallery items from the later public website scope |

The directory requires an active business and profile, verified account, active same business STAFF membership, and an active assignment to an active service and category. The directory works without a configured schedule. Public staff responses carry `bookingEligible: false` through SPEC 0005. Assignment durations are descriptive. Internal schedule eligibility checks effective working windows. SPEC 0006 owns actual appointment availability.

## Availability and appointment endpoints

These are planned SPEC 0006 contracts. Public creation uses `ONLINE`. Protected creation distinguishes `STAFF` and `WALK_IN` and uses the same reservation rules. The trusted origin CORS configuration must allow `Idempotency-Key`, `X-Booking-Hold-Token` and `X-Appointment-Access-Token` before browser use. See [Stage A readiness](../verification/spec-0006-readiness.md) for open policy decisions.

| Method | Route | Key input | Key output | Key errors |
|---|---|---|---|---|
| `GET` | `/public/availability` | Service ids, local date range up to 31 days, and either a staff profile id or `ANY` | Available UTC starts, local labels, timezone, and the actual eligible staff profile id | `400 INVALID_DATE_RANGE`, `400 INVALID_AVAILABILITY_INPUT`, `404`, `429`, `503` |
| `POST` | `/public/appointment-holds` | `Idempotency-Key`, service ids, specific staff profile id or `ANY`, start | Actual staff profile id, reservation id, signed hold token, expiry | `409 BOOKING_SLOT_UNAVAILABLE`, `409 IDEMPOTENCY_CONFLICT`, `422` |
| `DELETE` | `/public/appointment-holds/:reservationId` | `X-Booking-Hold-Token` | Release acknowledgement | `401 INVALID_HOLD_TOKEN`, `404` |
| `POST` | `/public/appointments` | `Idempotency-Key`, signed hold token or direct booking data with specific staff or `ANY`, customer contact | Actual staff profile id, reference, signed guest token, status, totals, deposit requirement | `409 BOOKING_SLOT_UNAVAILABLE`, `409 IDEMPOTENCY_CONFLICT`, `422` |
| `GET` | `/public/appointments/:reference` | `X-Appointment-Access-Token` or authenticated ownership | Limited appointment status | `401 INVALID_APPOINTMENT_TOKEN`, `404` |

Availability is advisory. The create or hold operation owns the conflict decision through the unique slot reservation index.

SPEC 0006 Phase 2 implements availability using `serviceIds` as an ordered comma separated list or repeated query values, `fromDate` and `toDate` as inclusive local dates, and exactly one of `staffProfileId` or `staffSelection=ANY`. Up to 16 services and 31 dates are accepted. The response contains `advisory`, `generatedAt`, `timezone`, `currency` and `slots`. Each start includes its actual professional, candidate specific ordered service durations, fixed prices, buffers, resolved deposit terms, service and occupied UTC bounds, local labels and totals. Unavailable catalogue references return 404. No qualifying professional or starts returns an empty list. Invalid input returns 400, rate exhaustion returns 429 with Retry-After, and workload limits return 503 without partial results. Responses are not cached. See the [Phase 2 report](../verification/spec-0006-phase-2-implementation.md) for limits and evidence.

Guest contact requires name and phone. Email is optional. A guest appointment does not create a user. Creation returns a signed guest access token. Its payload uses the appointment id, business id, access version, and expiry. Guest access expires 30 days after appointment end. Revocation increases the stored version. Idempotent replay reissues only the active, unexpired original grant. Treat the guest `Idempotency-Key` as a private credential and redact it at every boundary.

Phase 3 hold bodies contain ordered serviceIds, a specific staffProfileId or staffSelection ANY, and explicit offset startAt. New appointment bodies contain customer with name, phone and optional email, plus intent containing those direct booking fields, or reservationId with X-Booking-Hold-Token. Optional echoed intent on conversion is checked against the immutable authoritative anchor and cannot replace it. Staff assisted bodies also require source STAFF or WALK_IN and may include a controlled overrideReasonCode. Unknown fields, prices, duration overrides and client status are rejected.

The server persists original normalized holdIntent and holdInputFingerprint atomically on the anchor. Conversion requires the same assigned professional, complete ownership and unexpired proof. Changed pricing, duration, buffers or deposit terms return 409 HOLD_TERMS_CHANGED and require a fresh hold after review. Missing legacy intent returns a controlled conflict and requires a new hold. Hold creation returns actual professional, occupied bounds, reservation id, expiry and proof. Only creation and authorized original replay issue guest credentials, and lookup never reissues them. [Phase 3 contract and verification](../verification/spec-0006-phase-3-implementation.md).

## Authentication endpoints

Phase 2 wires `POST /auth/csrf`, `GET /auth/csrf`, `POST /auth/login`, `POST /auth/2fa/verify`, `GET /auth/me`, and `POST /auth/logout`. Phase 3 adds email verification, invitation onboarding and initial TOTP enrolment. When a policy blocks a request, the API returns `429 AUTH_RATE_LIMITED` and an integer `Retry-After` in seconds without exposing the matched bucket.

Browser callers use credentialed requests from the configured frontend origin. Cookie-bound writes use JSON and send the CSRF value in `X-CSRF-Token` after bootstrap. Keep the value in memory. Fetch it again with `GET /auth/csrf` after a reload or cookie transition. Existing verified administrative users can complete an enrolled TOTP factor. The `ENROL_TOTP` response grants a restricted challenge for initial enrolment.

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/auth/csrf` | Create a pre-authentication challenge and return its CSRF token |
| `GET` | `/auth/csrf` | Retrieve the token for the current valid session or challenge without changing it |
| `POST` | `/auth/login` | Authenticate an administrative identity in SPEC 0004; a later customer account increment may reuse the flow |
| `POST` | `/auth/2fa/verify` | Complete a pending TOTP login challenge |
| `POST` | `/auth/2fa/enrolment` | Start TOTP enrolment after password proof |
| `POST` | `/auth/2fa/enrolment/confirm` | Confirm TOTP and issue recovery codes once |
| `POST` | `/auth/2fa/recovery` | Use a recovery code to start restricted authenticator replacement |
| `POST` | `/auth/logout` | Revoke the current session |
| `GET` | `/auth/me` | Return the current user and active memberships |
| `GET` | `/auth/sessions` | List the current user's safe session projections |
| `DELETE` | `/auth/sessions/:sessionId` | Revoke one current-user session |
| `POST` | `/auth/email-verification/resend` | Request a new verification email with an enumeration-safe response |
| `POST` | `/auth/email-verification/confirm` | Consume a one-time email verification token |
| `POST` | `/auth/forgot-password` | Request recovery |
| `POST` | `/auth/reset-password/verify` | Validate a reset token without changing it (Phase 4) |
| `POST` | `/auth/reset-password` | Reset with a one time token |
| `POST` | `/auth/change-password` | Change the signed-in user's password with fresh proof and revoke prior sessions |
| `POST` | `/auth/invitations/accept` | Accept an administrative invitation and continue verification |

Administrative invitation creation, resend, revocation, and session revocation use `/business/memberships/invitations` and `/admin/sessions` routes. The full accepted request, response, status, error, role, and session contract is in [SPEC 0004](../specs/0004-authentication-authorisation.md).

### Phase 3 onboarding contract

Phase 3 owner provisioning and invitation onboarding are implemented and verified with a test mail adapter. The retaining SPEC 0005 onboarding journey verifies authoritative staff profile linkage. Production mail verification remains open. Owner bootstrap uses the deployment CLI. See the [onboarding report](../verification/spec-0004-phase-3-implementation.md) and the [staff management report](../verification/spec-0005-phase-2-implementation.md).

| Method and route | Input and authority | Success |
|---|---|---|
| `POST /auth/email-verification/resend` | `{ email }`, server configured business and the applicable owner or invitation purpose | Generic `202 { message: "If verification is available, you will receive an email." }` |
| `POST /auth/email-verification/confirm` | `{ token }`, exact live proof and current scoped records | `204` |
| `POST /business/memberships/invitations` | `{ email, displayName, roles, staffProfileId? }`, live authorized session and CSRF. Phase 2 requires a same business pending profile for STAFF invitations and prohibits the field for other invitations. | `201` safe invitation projection |
| `GET /business/memberships/invitations` | Live authorized session, optional `cursor` and `limit`, scoped and filtered by role policy | `200 { items, nextCursor }` |
| `POST /business/memberships/invitations/:id/resend` | Scoped invitation ID, live authorized session and CSRF | `200` safe replacement invitation projection with a new ID and expiry |
| `DELETE /business/memberships/invitations/:id` | Scoped invitation ID, live authorized session and CSRF | `204` |
| `POST /auth/invitations/accept` | `{ token, displayName, password }`, pre-authentication CSRF and server configured business | `202 { next: "VERIFY_EMAIL" }`, membership remains `INVITED` |
| `POST /auth/2fa/enrolment` | Restricted initial enrolment challenge and CSRF | `200 { otpauthUri, manualKey, expiresAt }` |
| `POST /auth/2fa/enrolment/confirm` | `{ code }`, live enrolment challenge and CSRF | `200` full authentication projection plus `recoveryCodes` and `remainingCodeCount`, returned once |

Phase 3 extends the existing login and TOTP verification routes for invited users who are eligible to complete onboarding. Unusable public proofs use the parent specification's safe errors. Foreign administration IDs return `404` and forbidden in-scope role operations return `403`. No invitation write accepts `businessId`, inviter identifiers or actor roles. The creation payload’s `roles` are requested invitee roles only.

Invitation creation has one canonical route. A successful resend or reissue returns a new invitation ID with the existing membership ID and invalidates superseded proof at commit. Acceptance keeps the membership invited. Session issuance follows completion of the applicable onboarding proofs.

For invitees establishing their first password, invalid local password input returns `422 PASSWORD_POLICY_FAILED`. Existing identities prove their current password without replacing it. The standard `503 AUTH_DEPENDENCY_UNAVAILABLE` contract still applies to actual authentication dependency outages. Password input validation has no external dependency.

### Phase 4 password contract

All routes use `/api/v1`, JSON and `Cache-Control: no-store`. Public routes ignore session cookies and accept no tenant identifier. Reset proof goes in the POST body. See the [Phase 4 specification](../specs/0004-phase-4-password-recovery-and-changes.md#api-contracts) for validation and error precedence.

Until `AUTH_PASSWORD_RECOVERY_ENABLED` is enabled, the public recovery routes return `404 NOT_FOUND` for otherwise valid requests. The authenticated change route uses its session and CSRF requirements independently.

| Route (POST) | Request | Success |
|---|---|---|
| `/auth/forgot-password` | `{ email }` | Generic `202 { message: "If password reset is available, you will receive an email." }` regardless of account eligibility or mail outcome |
| `/auth/reset-password/verify` | `{ token }` | `204`, no identity data or proof consumption |
| `/auth/reset-password` | `{ token, newPassword }` | Empty `204` after atomic password replacement, proof consumption and session revocation across businesses. No cookie changes. |
| `/auth/change-password` | `{ currentPassword, newPassword, code? }`, live session, approved Origin and CSRF | Empty `204` after commit, with session and auth challenge cookie expirations. No replacement credentials or CSRF value. |

Verify and reset share rate limit budgets and return `400 INVALID_OR_EXPIRED_TOKEN` for unusable proof. The change route returns `401 REAUTHENTICATION_FAILED` for incorrect current password or required factor proof, including replay. Both mutations enforce the existing local password policy with `422 PASSWORD_POLICY_FAILED`.

A reset link uses a URL fragment. Visits and previews do not call either proof endpoint. Verification can run after an explicit user action and leaves the token unchanged and usable. Both verification and reset check the global user ID, current verified email snapshots, verifier digest and expiry. Only the successful reset transaction consumes the proof.

After password change, the client discards its in-memory CSRF value. CSRF proof is derived from the expired session or challenge cookie. The API uses no separate CSRF cookie. Resend delivery runs behind the internal mail port after commit. Delivery failures produce internal sanitized events and never change the admitted forgot password response.

### Phase 5 authenticator and session contract

Paths use `/api/v1`. Writes require JSON, approved Origin and CSRF bound to the exact live cookie. Credential and session responses are never cached. See the [Phase 5 API contracts](../specs/0004-phase-5-authenticator-and-sessions.md#api-contracts).

| Method and route | Authority and effect |
|---|---|
| `POST /auth/2fa/recovery` | Password proven login challenge and one unused code. Returns `202` with a restricted five minute replacement challenge and its CSRF value. |
| `GET /auth/csrf?kind=challenge` | Retrieve CSRF for the live challenge cookie without extending its deadline or changing state. |
| `POST /auth/2fa/enrolment` and `POST /auth/2fa/enrolment/confirm` | Preserve initial enrollment and add a bound replacement branch. Confirmation requires fresh TOTP from the pending authenticator. Its successful transaction consumes the challenge, replaces the factor and code set, revokes prior proofs globally and issues one session. Returns the new plaintext code set once after commit. |
| `POST /auth/2fa/recovery-codes/regenerate` | Full session and recent password and TOTP proof. Replaces the code set and returns the new plaintext codes once. |
| `POST /auth/reauthenticate` | Verify current password and fresh TOTP when applicable, rotate the session and CSRF, and retain the original absolute expiry. |
| `GET /auth/sessions` | Read paginated safe projections for the caller in the current business, without extending the session. |
| `DELETE /auth/sessions/:sessionId` | Revoke one own session in the current business. Empty `204`. Clear auth cookies only if the target is the caller's current session. |
| `POST /auth/sessions/revoke-others` | Revoke other sessions in the current business. Require live password proof less than ten minutes old and fresh TOTP at reauthentication when required. Missing or stale proof returns `403 REAUTHENTICATION_REQUIRED`. Empty `204` keeps current credentials. |
| `DELETE /admin/sessions/:sessionId` and `DELETE /admin/memberships/:membershipId/sessions` | In-scope owner or authorized manager, recent password and TOTP proof. Empty `204`. Foreign targets are hidden with scoped `404` responses. |

The server records security history for effective recovery and revocation operations in the same commit. Notification attempts follow commit and do not change the response. No Phase 5 route accepts tenant scope from caller input. Optional enrollment, routine factor replacement, disablement and complete factor-loss support recovery remain excluded.

### Phase 6 browser integration proposal

The proposal uses existing routes and adds no wire contract. `POST /auth/login` returns `200` with `user`, `currentMembership`, `session` and `csrfToken` after full proof. A `202` returns `next`, `challengeExpiresAt` and `csrfToken` for `ENROL_TOTP` or `VERIFY_TOTP`. Recovery returns the same restricted response fields with `next: "REPLACE_TOTP"`. `GET /auth/me` includes `activeMemberships`, which supplies display context instead of a business selection input. The configured business and exact session membership determine scope.

The browser uses `GET /auth/csrf?kind=challenge` for challenge actions after reload and default `GET /auth/csrf` for existing session proof. Verification and password-reset tokens arrive at `/verify-email#token=…` and `/reset-password#token=…`. Invitation links arrive at `/invitations/accept#token=…`. The client submits each proof explicitly to its existing POST route. Password reset and change, logout and revocation use their existing empty `204` contracts. A customer-only membership has no sign-in contract in the implemented API. The existing `STAFF_PROFILE_REQUIRED` branch remains applicable. See the [Phase 6 proposal](../specs/0004-phase-6-final-authentication-acceptance.md).

## Administrative endpoints

SPEC 0006 Phase 4 management uses current tenant sessions and CSRF on PATCH operations. Clients cannot submit staff history snapshots or completion participant identifiers. The server resolves the serving professional separately from the completion actor and records both atomically. Protected desk detail includes historical names and completion evidence when present; legacy evidence is returned as null. Assigned STAFF projections exclude customer contact, history actor identities and completion participant IDs. These identifiers do not grant access.

Lifecycle replay requires the actor's current permission for that operation, including recovery lookup after an uncertain transaction result. Permission to read an appointment alone does not authorize replay of a former manager action. Current desk rescheduling permission also does not authorize replay of a manager only notice override. A role reduction can leave assigned read or ordinary reschedule access intact while making the old privileged operation return 403. Phase 5 verifies this with real session revocation and a fresh session bound to the changed membership history.

Appointment list filters are `status`, `staffProfileId`, `from`, `to` and `needsReview`, with `limit` (default 25, maximum 100) and an opaque `cursor`. Sort is ascending startAt and id. Date bounds are an inclusive from and exclusive to pair with explicit UTC offsets, spanning at most 31 days. Cursor scope binds tenant, current membership and filters. `needsReview=true` identifies unresolved appointments whose assigned profile, staff membership or global user has lost operational eligibility. Review filtering requires owner or manager authority and both date bounds. It derives current eligibility without changing appointments. Pending manual and deposit work is filterable by its existing status.

Status PATCH accepts `{ status, reasonCode?, overrideReasonCode? }`. Cancellation reasons are CUSTOMER_REQUEST, BUSINESS_UNAVAILABLE, DEPOSIT_NOT_RECEIVED, STAFF_UNAVAILABLE and MANAGER_EXCEPTION. Reschedule PATCH accepts `{ startAt?, staffProfileId?, overrideReasonCode? }`, with at least one new scheduling input. The only lifecycle notice override is MANAGER_EXCEPTION, requiring owner or manager authority. Rescheduling cannot change the selected services or financial snapshots. Time changes preserve all service snapshots; a staff change refreshes assignment ids and durations while retaining fixed price, buffers and deposit obligations. Both PATCH routes require `If-Match: "appointment-<eventVersion>"`, return ETag and a stable eventId, and recognize exact same actor, original version and normalized input retries without repeating effects. A different stale operation returns 409 APPOINTMENT_VERSION_CONFLICT. Replay returns the current authorized view with the original event id. Guest grants retain their original expiry and version through management actions; no management response issues a new grant.

| Method | Route | Minimum role | Purpose |
|---|---|---|---|
| `GET` | `/admin/appointments` | Staff with permission | List scoped appointments |
| `GET` | `/admin/appointments/:id` | Staff with permission | Appointment detail |
| `POST` | `/admin/appointments` | Receptionist | Create staff entered or walk in appointment |
| `PATCH` | `/admin/appointments/:id/status` | Role allowed for target transition | Apply a valid state transition |
| `PATCH` | `/admin/appointments/:id/reschedule` | Receptionist | Atomically move reserved slots |
| `GET` | `/admin/business` | Manager | Business detail |
| `PATCH` | `/admin/business/settings` | Owner or permitted manager | Update allowed settings |
| `GET` | `/admin/memberships` | Manager | List business memberships |
| `POST` | `/admin/memberships` | Deferred | Legacy attach/invite entry in SPEC 0003. Phase 3 uses `POST /business/memberships/invitations` as the sole invitation entry point. |
| `PATCH` | `/admin/memberships/:id` | Owner or permitted manager | Change roles or membership status |
| `GET` | `/admin/service-categories` | Manager | List active and inactive embedded categories |
| `POST` | `/admin/service-categories` | Manager | Create a category |
| `PATCH` | `/admin/service-categories/:id` | Manager | Versioned update, deactivate, or reactivate a category |
| `GET` | `/admin/services` | Manager | List active and inactive services |
| `GET` | `/admin/services/:id` | Manager | Read one tenant scoped service |
| `POST` | `/admin/services` | Manager | Create a service |
| `PATCH` | `/admin/services/:id` | Manager | Update or deactivate a service |
| `GET` | `/admin/staff` | Manager | List staff profiles |
| `POST` | `/admin/staff` | Manager | Create a staff profile |
| `GET` | `/admin/staff/:id` | Manager | Read one staff profile and its service assignments, with the profile ETag |
| `PATCH` | `/admin/staff/:id` | Manager | Update or deactivate a staff profile |
| `PUT` | `/admin/staff/:id/services/:serviceId` | Manager | Upsert an assignment with `durationMinutes`, optional `isActive`, and the current profile `If-Match` value |
| `GET` | `/admin/staff/:id/schedule` | Staff with permission | Read a schedule |
| `PUT` | `/admin/staff/:id/schedule` | Manager | Replace a validated schedule using `If-Match: "schedule-<version>"` |
| `GET` | `/admin/business/hours` | Manager | Read seven weekly days, date closures, timezone, and hours ETag |
| `PUT` | `/admin/business/hours` | Manager | Replace weekly hours and closures using `If-Match: "business-hours-<version>"` |
| `GET` | `/admin/customers` | Receptionist | Aggregate registered and guest customer history |
| `GET` | `/admin/payments` | Manager | List payment records |
| `POST` | `/admin/payments` | Receptionist | Record a verified manual payment |
| `POST` | `/admin/payments/:id/refunds` | Proposed Owner with recent proof, pending SPEC 0007 D3 | Record or request a refund |
| `PATCH` | `/admin/reviews/:id/status` | Manager | Moderate a review |
| `GET` | `/admin/notifications` | Manager | Inspect delivery state |
| `GET` | `/admin/analytics/overview` | Manager | Business metrics from successful payments and appointments |

Exact role permissions remain server side policy decisions in the owning specification. `businessId` is never an endpoint input for these routes.

`GET /admin/customers` is a later aggregate view over registered users and normalized appointment contact snapshots. It is not implemented by SPEC 0003 through SPEC 0007 and does not imply a `customers` collection.

## Write DTO contracts

| Action | Required input | Success output | Key errors |
|---|---|---|---|
| Create hold | `Idempotency-Key`; ordered `serviceIds`; specific `staffProfileId` or `staffSelection: "ANY"`; ISO start with offset | `reservationId`; signed hold token; `expiresAt`; occupied interval; actual staff profile id | `400`, `404`, `409 BOOKING_SLOT_UNAVAILABLE`, `409 IDEMPOTENCY_CONFLICT`, `422` |
| Create appointment | `Idempotency-Key`; customer name and phone; optional email; either direct service, staff choice, and start input or hold token header | `id`; `reference`; signed guest token for guest; actual staff profile id; status; service snapshots; totals; deposit requirement | `400`, `401`, `404`, `409`, `422`, `429`, `503` |
| Change status | `If-Match: "appointment-<eventVersion>"`; target status; controlled reason when required | New status; event id; event version; `updatedAt` | `403`, `404`, `409 APPOINTMENT_VERSION_CONFLICT`, `409 INVALID_APPOINTMENT_TRANSITION`, `422` |
| Reschedule | `If-Match: "appointment-<eventVersion>"`; new staff id or start; controlled override reason when used | Updated interval; staff snapshot; event id; event version | `403`, `404`, `409 BOOKING_SLOT_UNAVAILABLE`, `409 APPOINTMENT_VERSION_CONFLICT`, `422` |
| Replace schedule | `If-Match`; timezone; weekly rules; breaks; exceptions; effective local date | New version; normalized schedule | `400`, `403`, `404`, `409 SCHEDULE_VERSION_CONFLICT`, `409 SCHEDULE_HAS_FUTURE_APPOINTMENTS`, `422` |
| Replace business hours | `If-Match`; seven ISO weekdays in `openingHours`; dated `closures` | New hours version and ETag | `400`, `401`, `403`, `404`, `409 BUSINESS_HOURS_VERSION_CONFLICT`, `422` |

Staff schedule detail returns version zero and `configured: false` before setup. Both replacements require session CSRF. The staff effective date must equal the current local date in the business timezone. A linked active STAFF membership can read only its own schedule. Reasons may appear in protected staff schedule responses. Public directory and opening hours responses do not expose them. The confirmed appointment conflict belongs to SPEC 0006.

Canonical request normalization occurs before idempotency fingerprinting. Strings are trimmed, email is lowercase, phone is E.164, ObjectIds use lowercase hexadecimal, timestamps use UTC ISO form, and service order remains significant.

## SPEC 0007 proposed endpoints

The [Stage A readiness API table](../verification/spec-0007-readiness.md#proposed-http-contracts) defines exact proposed inputs, authority, outputs and errors. Earlier undeployed payment and review DTO placeholders are replaced by that table. No payment/rating/notification route is implemented by this documentation update.

Keep `/payments/provider/initialize`, `/payments/provider/webhook`, `/public/reviews`, `/admin/payments`, `/admin/reviews/:id/status` and `/admin/notifications` under `/api/v1`. Proposed additions cover scoped payment status, management reconciliation/refund reads and serving staff customer feedback. Do not duplicate these with `/business/*` aliases.

Initialization derives amountKobo from immutable deposit snapshots and requires appointment ownership proof. Callbacks never credit money. Raw signature admission stores a durable receipt before asynchronous exact server verification. Refunds use reserved cumulative limits and stable references. Customer comments are optional; staff feedback stays PRIVATE and requires current serving authority. The proposed separate review grant does not extend appointment access or add customer sign in.

Exact roles, ETags, pagination, errors and unresolved policy gates in readiness replace earlier generic payment/refund/review placeholders. Stage A is explicitly accepted.

## Appointment response values

| Value | Source |
|---|---|
| Reference | Random server generated appointment value |
| Business timezone | Business record, copied to appointment snapshot |
| Service name, buffer, and price | Current service records, copied during creation |
| Service duration | Selected professional's active staff service assignment, copied during creation |
| Staff display name | Current staff profile, copied during creation |
| Appointment start and end | Requested start, ordered service durations, and each internal transition as the larger adjacent buffer |
| Occupied interval | Appointment interval plus the first before buffer and final after buffer |
| Subtotal | Sum of service snapshot prices using integer arithmetic |
| Deposit required | Service override or business default, calculated in integer kobo |
| Status | Confirmation mode and required verified deposit condition, optional deposits never block confirmation |
| Payment total | Materialized successful charge total less successful refunds, reconciled from ledger rows |

## Error shape

```json
{
  "statusCode": 409,
  "code": "BOOKING_SLOT_UNAVAILABLE",
  "message": "This appointment time is no longer available.",
  "requestId": "request-id"
}
```

Common status rules:

1. `400` for malformed input.
2. `401` for missing or invalid authentication.
3. `403` for an authenticated actor without permission.
4. `404` when the scoped resource is absent or must be hidden.
5. `409` for slot, idempotency, or state conflicts.
6. `422` for valid JSON that breaks a business rule.
7. `429` for public booking, review, login, or recovery rate limits.
8. `503` when a required dependency is unavailable.

## Security requirements

1. Rate limit public hold, appointment, review, login, and recovery routes.
2. Protect cookie authenticated writes against CSRF.
3. Do not log contact details, tokens, provider secrets, or payment credentials.
4. Return public catalogue projections only.
5. Enforce business scope in guards and again in persistence queries.
6. Use constant shape not found responses where lookup details could expose customer data.

## Approved Phase 1 direction

Current acceptance: SPEC 0006 backend development is complete; this heading retains the original Phase 1 decision history. The [final acceptance](../verification/spec-0006-final-acceptance.md) maps the implemented API and evidence. Registered customer ownership has service-level verification, while a customer-only sign-in release and full booking frontend remain separately scoped. Public directory bookingEligible remains the accepted placeholder; public availability supplies advisory starts and booking transactions revalidate authoritatively. No payment, rating or appointment notification endpoint is added by final acceptance.

Stage A and all ten booking policies were accepted by the developer. Honour configurable notice (default zero), horizon (default 30 days), five minute holds, explicit manual and deposit resolution, assisted cancellation and moves under configured notice, manual no show after 15 minutes, signed tenant and appointment bound guest grants with purpose, expiry and revocation, 409 for incompatible changes to unresolved visits, and immediate security suspension with existing visits preserved for management review. Expired holds are reclaimable without TTL. Appointment reservations never expire through hold cleanup. Payments remain unverified until SPEC 0007 evidence exists. Preserve complete ordered snapshots and never silently move or cancel appointments. Phase 1 implements persistence and domain foundations only.

## SPEC 0007 Phase 1 persistence boundary

Payment and provider event schemas, internal financial counter/refund reservation helpers, nullable appointment deadline and historical satisfaction evidence, and the independent migration 0007 manifest are implemented. The authorized retaining target uses 69 managed indexes and seven ledger records, preserving the original 57 definitions and six digests. Review and notification indexes remain deferred. See the [Phase 1 implementation and verification report](../verification/spec-0007-phase-1-implementation.md).

This adds no payment/provider/refund HTTP route, gateway adapter, webhook verification, actual collection/refund, review credential or notification worker. Internal success evidence in tests is fictional and is not external payment verification. Existing required deposit rules still gate confirmation and service entry; historical satisfaction permits preserving completed visits after refunds but never substitutes for current funds when starting a visit. Phase 2 and Phase 3 require separate assignments. All existing production release gates remain open.


## SPEC 0007 Phase 2A authorized increment (2027-01-01)

The developer separately assigned Phase 2A after accepting Phase 1. This supersedes earlier Phase 1 only authorization statements for the assigned deposit integration, signature admission, authoritative verification and expiry reconciliation increment. External gateway requests remain prohibited in Phase 2A. The approved nullable immutable `payments.depositSnapshot.selection` records `REQUIRED` or `INCLUDE_OPTIONAL` on new online intents. Legacy selection is not inferred. No index, migration, backfill or dependency is added. The baseline remains 69 definitions and seven migration checksums.

See the [Phase 2A report](../verification/spec-0007-phase-2-implementation.md) for implemented contracts and actual verification, and the [Phase 2B checklist](../verification/spec-0007-phase-2b-checklist.md) for separate external TEST setup. Refund execution, ratings, notification delivery and checkout frontend remain deferred. Production release gates remain open.
