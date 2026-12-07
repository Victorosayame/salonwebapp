# Security Requirements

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
- DTO validation.
- SPEC 0004 uses a reusable NestJS rate limiter with configurable endpoint, IP and account policies, an atomic MongoDB store behind an interface, explicit trusted ingress, and `429` responses with `Retry-After`. Public booking rate limits remain in their owning specification.
- Phase 1 counts admitted attempts before credential work. Bucket keys use HMAC, and forwarding headers influence IP limits only through configured trusted proxy ingress.
- CORS allowlist.
- Request IDs.
- Safe error responses.
- No raw database documents.
- No secrets or personal data in logs.

## Customer privacy
- Guest booking must not expose customer records.
- Booking lookup requires secure verification or authenticated ownership.
- Provide a process for data correction/deletion.
- Restrict free-text notes and access to them.
- Define retention for IP address, user agent and audit information before collecting.

## Payments
- Browser redirects are not proof of payment.
- Verify provider responses and webhook signatures server-side.
- Use provider references/event IDs for idempotency.
- Do not enable live payment until verification and webhook tests pass.

## Uploads
- Authenticated upload endpoints.
- MIME and file size validation.
- Managed storage; no binary image data in MongoDB.
- Restrict transformations and public/private asset access as appropriate.
