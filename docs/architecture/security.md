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
