# Security Requirements

## Stage A acceptance and Phase 1 authorization (2026-12-31)

The developer explicitly accepted Stage A, policies D1 through D11 and the nineteen-index additive plan. The consolidated decision report in the conversation is the approval record. Phase 1 alone is authorized: payment/event/refund persistence, financial invariants, internal atomic counter foundations, deposit expiry persistence and migration 0007 (12 indexes, total 69; seven ledger records). Online collection, provider calls, actual payments/refunds, operational expiry, review implementation, notification workers and checkout UI remain deferred. Reviews add four indexes only in Phase 4; notifications add three only in Phase 5.

Acceptance clarifications: providerPaidAt is verified provider occurrence time, receipt receivedAt is arrival time and verifiedAt/history at is local verification/processing time. Late verification never resurrects cancelled/expired appointments. Historical deposit satisfaction is separate from gross collected, successful refunded, reserved refunds and net retained amounts. Uncertainty is not definitive failure. Refund initiation and replay require current OWNER authority and backend verified password/TOTP reauthentication within ten minutes.

Review-only proof never grants appointment management or payment access. Missing email leaves required deposit and confirmation obligations intact; it does not auto-confirm a booking. Online BALANCE/FULL enum values authorize no collection route. Timestamped webhook mode is explicitly approved without automatic legacy downgrade. Notification cleanup must not reopen historical delivery: originating operation replays return existing outcomes without re-enqueue, and automated recreation of purged historical intents is prohibited. Any future archive replay requires a separately approved deduplication strategy before use. This is the replay boundary accompanying the 30/90 day terminal-state retention policy.

All four SPEC 0004 production gates remain open. Dedicated retaining database authorization is limited to salon_test_002, using existing dedicated credentials and fixture-only cleanup. No production/development database access, new dependency, commit or push is authorized.

## Authentication
- Argon2id password hashing.
- Email verification before protected administrative access.
- Invitation based administrative account creation.
- Mandatory TOTP for `OWNER`, `MANAGER`, and `STAFF`.
- Encrypted TOTP secrets, one time hashed recovery codes, replay prevention, and rate limiting.
- Opaque cryptographically random server managed session credentials.
- Store only session verifier hashes.
- HTTP-only, Secure-in-production and appropriate SameSite cookies.
- Session expiry and revocation.
- Issue fresh session identifiers after authentication. Membership role changes revoke affected sessions and require fresh authentication.
- CSRF protection for cookie-authenticated state-changing requests.

The accepted login, verification, invitation, recovery, TOTP, session, CSRF, and security event design is in [SPEC 0004](../specs/0004-authentication-authorisation.md).

Phase 3 first-owner provisioning uses a deployment-only CLI and protected interactive password input with echo disabled. Passwords cannot enter through arguments or environment variables and must stay out of output and logs. Apply the same local password input validation at owner provisioning and staff password establishment, then hash the original password with Argon2id. Password validation requires no external provider, breach lookup or dataset. See the [Phase 3 specification](../specs/0004-phase-3-owner-and-invitations.md#decision).

Invitation acceptance proves the current global identity and records the accepted invitation while the membership remains invited. Initial login and TOTP enrolment recheck the exact invitation, role snapshot, email proof, password proof and current membership. The activation transaction consumes the challenge, records the authorization change and issues the first session. When enrolling TOTP, the same transaction activates the encrypted credential and stores ten Argon2id recovery-code hashes. The confirmation response returns the codes once. Live mail delivery and production staff profile linkage remain separate release dependencies.

Invitation creation derives actor and business authority from a live active membership. Requested invitee roles are checked against server policy. Pending membership grants no operational access. Password-proven invitation challenges bind to their exact invitation, email identity and business. Resend or reissue creates a new invitation ID and invalidates the superseded invitation's outstanding proofs. Challenge consumption and membership activation commit together. The same session, Origin and CSRF rules apply to protected invitation writes.


For Phase 2, the API sets host scoped, HTTP-only cookies with `SameSite=Lax` and requires same-site HTTPS frontend and API origins in production. The session cookie expires at the absolute deadline. MongoDB state also enforces the earlier idle deadline. The CSRF token returned in JSON is bound to the exact credential cookie. CSRF retrieval leaves idle expiry unchanged and auth responses carrying CSRF values use `Cache-Control: no-store`.

## Phase 4 password controls

Recovery returns the same admitted response regardless of account eligibility or mail outcome. Each 30 minute reset token binds the selector and verifier digest to the global user ID, normalized verified email and verification timestamp at issuance. Auth links use a configured HTTPS origin and a URL fragment, with tracking disabled. Opening or previewing a link leaves the proof untouched, including for email scanners. Explicit verification discloses no identity, leaves the proof unchanged and shares an attempt budget with reset.

Only a successful reset transaction consumes the token. The same commit replaces the password, revokes all sessions and incomplete password proofs across businesses, and records success. Reset preserves email verification, TOTP, account status and membership state. Signed in change requires the current password, a live session with Origin and CSRF checks, and fresh TOTP when applicable. Change revokes every session including the caller and returns an empty `204` that expires both auth cookies. This invalidates their derived CSRF proof. The client discards its in-memory value.

The approved Resend adapter sits behind the auth mail port. Reset mail and security notices follow confirmed commits. Delivery failures record controlled event codes without email addresses, links, credentials or raw provider errors. See the [Phase 4 specification](../specs/0004-phase-4-password-recovery-and-changes.md).

## Phase 5 authenticator recovery and session controls

A password proven login challenge and one individually salted, single-use recovery code grant a restricted replacement challenge. The server binds it to the global user, live membership and current factor, enforces a fixed five minute deadline, and denies consumed challenges independently of TTL cleanup. The old authenticator stays active until an unused, fresh TOTP from the pending replacement is proved. One transaction consumes the challenge, cuts over the factor, replaces the complete code set and revokes prior sessions across businesses. Plaintext codes are returned once after commit.

Session inventory, individual revocation, and revocation of all other sessions are scoped to the current business. Administrative revocation is also scoped to the admin's business and guarded by live role checks. The bulk self action requires backend verified password reauthentication less than ten minutes old and fresh TOTP when an active factor or current role requires it. The backend rechecks the live session and proof before commit. Bulk leaves the current session active. Individual current-session revocation expires both auth cookies. Account-wide password, factor and identity status changes use global revocation.

Recovery-code use, authenticator replacement and effective Phase 5 session revocation commit sanitized security events with the state change and attempt notices after commit. Membership role or status changes also append membership authorization history. Optional enrollment, routine factor replacement, factor disablement and complete factor-loss support recovery remain outside this phase. See the [Phase 5 specification](../specs/0004-phase-5-authenticator-and-sessions.md).

A globally active TOTP factor applies in all eligible memberships, including receptionist memberships. Sign-in, reauthentication and password change share the active factor's rolling failure window. A valid recovery code remains available during an active factor block. Reauthentication rotates the opaque session and its CSRF proof while preserving the original absolute expiry. Recovery-code regeneration consumes the recent password and TOTP grant.

New authentication security events use `AUTH_AUDIT_RETENTION_DAYS` to calculate `expiresAt`. The development default is 180 days. Production retention approval, live notification evidence and a rollout that drains earlier authentication and lifecycle writers are release gates. [Phase 5 release checklist and cutover procedure](../verification/spec-0004-phase-5-release-closure.md)

Phase 6 proposes browser acceptance of host-only API cookies on configured same-site HTTPS origins. Clear email-link fragments after reading them and submit proofs only after explicit user interaction. Keep CSRF, form credentials, setup keys and one-time codes in memory. A stale tab can refresh safe state or reauthenticate before asking the user to resubmit. Browser code uses the exact proof type and the server remains authoritative for live session, role and tenant policy. See the [Phase 6 verification checklist](../verification/spec-0004-phase-6-readiness.md).

## Authorisation
Administrative policy is centred on `OWNER`, `MANAGER`, and `STAFF`. The persistence model also retains the SPEC 0003 `RECEPTIONIST` and `CUSTOMER` roles.
- Owner: full business access, subject to last owner protection and recent reauthentication for sensitive security operations.
- Manager: daily operations and invitations for receptionist and staff roles, with no owner or manager role administration.
- Staff: assigned appointments, own schedule, own sessions, and explicitly permitted actions.
- Receptionist and customer permissions remain limited to the SPEC 0003 baseline and later owning specifications. They do not inherit staff permissions.
- Enforce permissions and `businessId` scope in backend guards/policies and service methods.
- Resolve roles from a live active membership on every protected request.
- Never rely on hidden frontend navigation as authorisation.

## API protection

Appointment lifecycle retries recheck current operation permission before returning a recorded event, including transaction result recovery. A formerly privileged actor who now has assigned STAFF read access cannot replay an administrative confirmation or cancellation. Current tenant, membership and assignment rules remain authoritative; historical events do not restore prior privileges. [SPEC 0006 Phase 5 verification](../verification/spec-0006-phase-5-implementation.md).
- DTO validation.
- SPEC 0004 uses a reusable NestJS rate limiter with configurable endpoint, IP and account policies, an atomic MongoDB store behind an interface, explicit trusted ingress, and `429` responses with `Retry-After`. Public booking rate limits remain in their owning specification.
- Phase 1 counts admitted attempts before credential work. Bucket keys use HMAC, and forwarding headers influence IP limits only through configured trusted proxy ingress.
- CORS allowlist.
- Request IDs.
- Safe error responses.
- No raw database documents.
- No secrets or personal data in logs.

## Customer privacy

Phase 3 signs purpose separated HOLD and APPOINTMENT grants using the server only GUEST_ACCESS_TOKEN_CURRENT_KID and GUEST_ACCESS_TOKEN_KEYS_JSON keyring. Hold proof binds tenant, reservation id, resolved fingerprint, version and original five minute expiry. Guest proof binds tenant, appointment id, version and expiry 30 days after service end. Revocation and replay never extend the original privilege. Rotation retains verification keys through the latest issued expiry, including future bookings. No token or plaintext private retry key is stored in MongoDB or logged.

Public state changes with ambient session cookies use normal session verification and CSRF protection. Invalid cookies cannot silently become guest requests. Protected assistance requires current OWNER, MANAGER or RECEPTIONIST authority and CSRF. Guest anonymous creation remains available. Strict DTOs reject client ownership and financial claims. Error handlers sanitize malformed JSON and limit booking bodies to 8 KB. Transaction logs allow only request id, operation, attempt count and controlled result code. [Phase 3 evidence](../verification/spec-0006-phase-3-implementation.md).

The public availability endpoint uses the configured active business and rejects client business identifiers. It projects public staff, service, timing and deposit fields only. Availability uses the existing RateLimitService with the `availability` policy and trusted ingress configuration. Current default is 60 requests per IP per minute, overridable through the existing policy configuration. Booking collections receive no writes from this endpoint. Rate admission still updates its existing counter store.

For SPEC 0006, a guest reference locates an appointment. Access requires its signed, versioned, unexpired grant. A registered customer must prove ownership through the current scoped session. Contact equality never links identities. Treat public retry keys as private credentials. Redact them and both appointment and hold tokens from logs and traces. Send proof in headers and apply CSRF protection to cookie authenticated writes. See [SPEC 0006](../specs/0006-appointment-engine-slot-reservations.md#security-requirements).
- Guest booking must not expose customer records.
- Booking lookup requires secure verification or authenticated ownership.
- Provide a process for data correction/deletion.
- Restrict free-text notes and access to them.
- Define retention for IP address, user agent and audit information before collecting.

## Payments

SPEC 0006 Phase 4 management requires current tenant sessions and CSRF on writes. OWNER and MANAGER control confirmation, cancellation, no show and exceptions. RECEPTIONIST retains desk read and reschedule permission. Assigned STAFF read their own visits and start or complete only. Participant IDs, histories, ownership and financial values are never accepted from client lifecycle bodies. Completion records serving identity separately from the actor, under authoritative account and membership fences. Historical proof is not a current authorization grant. Legacy absent proof cannot establish a verified future rating relationship. Generic history rewriting is prohibited. Management review derives suspended assignment exceptions without delaying security suspension or silently moving appointments. Signing configuration is required for lifecycle writes as well as booking writes.

- Browser redirects are not proof of payment.
- Verify provider responses and webhook signatures server-side.
- Use provider references/event IDs for idempotency.
- Do not enable live payment until verification and webhook tests pass.

## Uploads
- Authenticated upload endpoints.
- MIME and file size validation.
- Managed storage; no binary image data in MongoDB.
- Restrict transformations and public/private asset access as appropriate.

## Approved Phase 1 direction

Final SPEC 0006 development acceptance preserves these boundaries. The [final report](../verification/spec-0006-final-acceptance.md#signing-and-operational-requirements) records signing configuration, key retention through grant expiry and all four still-open SPEC 0004 production gates. Protected lifecycle replay rechecks current tenant, role and assignment before both ordinary and recovery replay; historical event authorship is insufficient. Completion participant identifiers are historical evidence for future SPEC 0007 eligibility, never current authorization.

Stage A and all ten booking policies were accepted by the developer. Honour configurable notice (default zero), horizon (default 30 days), five minute holds, explicit manual and deposit resolution, assisted cancellation and moves under configured notice, manual no show after 15 minutes, signed tenant and appointment bound guest grants with purpose, expiry and revocation, 409 for incompatible changes to unresolved visits, and immediate security suspension with existing visits preserved for management review. Expired holds are reclaimable without TTL. Appointment reservations never expire through hold cleanup. Payments remain unverified until SPEC 0007 evidence exists. Preserve complete ordered snapshots and never silently move or cancel appointments. Phase 1 implements persistence and domain foundations only.

## SPEC 0007 proposed integration controls

The [readiness proposal](../verification/spec-0007-readiness.md) contains the dated official provider contracts and exact controls awaiting acceptance. Bounded raw body signature validation admits durable webhook receipts; server provider lookup must additionally verify exact reference, amount, currency and mode before ledger success. No redirect, arbitrary merchant selector or client status grants financial authority.

Bind secret injection to the exact configured business, merchant and TEST/LIVE mode. Do not persist keys, card/bank details, raw provider payloads or guest tokens in logs/outbox. Recheck current role and scope before replay. Refunds reserve successful plus ambiguous amounts under approved authority and recent reauthentication.

Completed event participants verify serving relationships; completion actor and historical identifiers are not current permission. Proposed REVIEW proof binds completion, fourteen day deadline and parent revocation, grants review only, and never extends APPOINTMENT access. If invitation credentials are accepted, generate a trusted origin fragment link at send time, not in stored general payloads or query strings. No phone identity merge or customer login expansion. Private customer feedback has no public projection, automated blacklist or price effect.

Leases fence stale workers. Fixed provider idempotency and payload prevent unsafe resend; unknown delivery outside the deduplication window needs review. SENT means provider acceptance. Trusted HTTPS browser verification, live Resend delivery, production audit retention approval and coordinated deployment/rollback remain open SPEC 0004 gates.

## SPEC 0007 Phase 1 persistence boundary

Payment and provider event schemas, internal financial counter/refund reservation helpers, nullable appointment deadline and historical satisfaction evidence, and the independent migration 0007 manifest are implemented. The authorized retaining target uses 69 managed indexes and seven ledger records, preserving the original 57 definitions and six digests. Review and notification indexes remain deferred. See the [Phase 1 implementation and verification report](../verification/spec-0007-phase-1-implementation.md).

This adds no payment/provider/refund HTTP route, gateway adapter, webhook verification, actual collection/refund, review credential or notification worker. Internal success evidence in tests is fictional and is not external payment verification. Existing required deposit rules still gate confirmation and service entry; historical satisfaction permits preserving completed visits after refunds but never substitutes for current funds when starting a visit. Phase 2 and Phase 3 require separate assignments. All existing production release gates remain open.


## SPEC 0007 Phase 2A authorized increment (2027-01-01)

The developer separately assigned Phase 2A after accepting Phase 1. This supersedes earlier Phase 1 only authorization statements for the assigned deposit integration, signature admission, authoritative verification and expiry reconciliation increment. External gateway requests remain prohibited in Phase 2A. The approved nullable immutable `payments.depositSnapshot.selection` records `REQUIRED` or `INCLUDE_OPTIONAL` on new online intents. Legacy selection is not inferred. No index, migration, backfill or dependency is added. The baseline remains 69 definitions and seven migration checksums.

See the [Phase 2A report](../verification/spec-0007-phase-2-implementation.md) for implemented contracts and actual verification, and the [Phase 2B checklist](../verification/spec-0007-phase-2b-checklist.md) for separate external TEST setup. Refund execution, ratings, notification delivery and checkout frontend remain deferred. Production release gates remain open.
