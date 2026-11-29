# Security Requirements

## Authentication
- Argon2id password hashing.
- Opaque cryptographically random session token.
- Store only token hash.
- HTTP-only, Secure-in-production and appropriate SameSite cookies.
- Session expiry and revocation.
- Rotate session identifiers after authentication and privilege changes.
- CSRF protection for cookie-authenticated state-changing requests.

## Authorisation
Roles: `OWNER`, `MANAGER`, `STAFF`.
- Owner: full business access.
- Manager: daily operations with restricted critical settings.
- Staff: assigned appointments and explicitly permitted actions.
- Enforce permissions and `businessId` scope in backend guards/policies and service methods.
- Never rely on hidden frontend navigation as authorisation.

## API protection
- DTO validation.
- Rate limits for login, recovery and public booking.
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
