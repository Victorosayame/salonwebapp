# SPEC 0004 Phase 4: Password recovery and password changes

**Date:** 2026-12-07  
**Status:** In Progress. Backend implemented and verified on 2026-12-07. Production release checks remain open.
**Parent:** [SPEC 0004](0004-authentication-authorisation.md)

## Summary

Phase 4 adds secure password reset and signed in password change to the existing custom authentication system. It reuses the reset token, session, challenge, rate limit, and security event collections that Phase 1 already created. Password reset and password change both end every session and require a fresh login, while their proof requirements remain intentionally different.

## Context

Phases 1 through 3 already provide Argon2id passwords, opaque sessions, TOTP, CSRF, a MongoDB rate limiter, security events, email verification, and invitation onboarding. Phase 1 also created `passwordResetTokens` and the indexes needed for one active reset credential per global user. No reset service or password mutation endpoint exists yet.

The review found outdated Phase 3 status and auth context in the existing docs, now corrected. The runtime mail class is a concrete stub that always rejects and supports only invitation and verification messages. The documented `AUTH_PUBLIC_FRONTEND_URL` and `AUTH_EMAIL_FROM` variables are not wired, while onboarding links currently use `FRONTEND_ORIGIN`. See the [audit and verification plan](../verification/spec-0004-phase-4-readiness.md).

This phase is backend only under the accepted SPEC 0004 roadmap. It defines the future frontend link contract, but does not build `/forgot-password`, `/reset-password`, or account settings pages. It does not add customer registration, factor recovery, session inventory, password history, breached password checking, a queue, or a general notification system.

## Requirements

### User stories

1. As a verified user who forgot a password, I want a time limited email proof so I can replace the password without revealing whether an address has an account.
2. As a signed in user, I want to change my password after proving the current credential and any active TOTP factor.
3. As a user, I want all existing access ended after a password mutation and a security notice sent to my verified address.
4. As an operator, I want password security actions rate limited and recorded without storing secrets or raw network data.

### Acceptance criteria

| ID | Observable outcome |
|---|---|
| P4-1 | Admitted `POST /api/v1/auth/forgot-password` requests return the same `202` status and body for eligible and ineligible accounts regardless of email delivery outcome. Only an active user with an existing password and a current verified email qualifies for a reset message. |
| P4-2 | Each issued reset credential uses the existing canonical 16 byte selector and independent 32 byte verifier. MongoDB stores the selector and SHA 256 verifier digest. The raw token is confined to transient application memory, the delivery path and the user's email and reset client. It never enters MongoDB, application logs, events, metrics or tracing. |
| P4-3 | Issuance binds the verifier digest and 30 minute deadline to the global `userId`, current normalized email and verification timestamp. Verification and reset require both snapshots to match that active user. Replaced, used, revoked and expired credentials fail. |
| P4-4 | Resend rotates the existing active reset slot in one transaction. An expired row that TTL has not removed still occupies the slot and is rotated. Concurrent requests leave at most one usable credential, and a rolled back attempt sends no mail. |
| P4-5 | Opening, previewing or fetching the reset link through `GET` or `HEAD` leaves the proof unchanged and triggers no proof API call. Explicit `POST /api/v1/auth/reset-password/verify` returns no identity data and never changes the proof. Verify and reset share the same selector and network attempt budgets. Only a successful reset transaction consumes the token. |
| P4-6 | Both mutations enforce the approved 12 through 128 Unicode code point policy, reject control characters and ill formed Unicode, preserve accepted input exactly for Argon2id, reject reuse of the current password, and perform no breach lookup. |
| P4-7 | A successful reset conditionally replaces the password hash, consumes the presented token, revokes any other outstanding reset proofs and all existing sessions and incomplete password proven challenges across businesses, and appends the success event in one transaction. It issues no cookie or replacement session. |
| P4-8 | Reset does not disable, replace, satisfy, or bypass TOTP. The next login must satisfy current user, business, membership, email verification, and factor rules. Suspended or deactivated users cannot request or consume a reset credential. |
| P4-9 | `POST /api/v1/auth/change-password` requires a live full session, approved Origin, JSON, session bound CSRF, current password, and a valid new password. It also requires a fresh active TOTP code when the user has an active factor or the live membership requires TOTP. |
| P4-10 | A successful signed in change atomically consumes any required TOTP step, replaces the password, revokes every session including the caller, revokes every incomplete password proven challenge and reset token across businesses, and appends the success event. After commit it returns an empty `204`, expires the session and auth challenge cookies, and invalidates their derived CSRF values. The client discards its in-memory CSRF value and requires fresh login. |
| P4-11 | Password issuance, reset, change, login completion, challenge exchange, and session creation serialize through the existing active identity write lock and recheck the password proof under that lock. Every race has one valid serial outcome and no credential based on the superseded password remains usable. |
| P4-12 | Recovery uses the existing subject and trusted network limiter design. Forgot password allows 3 attempts per normalized email and 3 per network prefix in 15 minutes. Verify and reset share 5 attempts per canonical selector and 30 per network prefix in 15 minutes. Password change allows 5 attempts per user and 30 per network prefix in 15 minutes. |
| P4-13 | The injected mail port schedules reset messages and password security notices after the relevant commit. Resend is the approved production adapter. Transport failure leaves the HTTP result and committed data intact and records a sanitized internal event. A user can retry forgot password to replace an undelivered reset proof. |
| P4-14 | Append only security events cover reset request acceptance, reset proof success and failure, reset completion, password change success and failure, rate limit denial, mail success, and mail failure. Events contain controlled codes and trusted identifiers only, with no email, password, token, TOTP code, raw IP, or raw user agent. |
| P4-15 | The Phase 4 build preserves all 39 named indexes and both recorded migration checksums. It adds no collection, index, migration record, or backfill. Automated tests prove each criterion, including concurrent Atlas transactions on an explicitly authorized retaining target. |

## Options considered

### Option 1: Reuse the Phase 1 reset slot and existing auth infrastructure

Add the email proof snapshot to the existing reset schema, then build the four Phase 4 endpoints on the current crypto, transaction, session, challenge, limiter, and event boundaries.

**Benefits:** It uses the already verified indexes and keeps password authority on the global user. It adds no persistence system or migration checksum change.

**Costs:** The application continues to own security sensitive orchestration and concurrency tests.

### Option 2: Add a new recovery collection or external auth product

Create a second recovery model or hand password recovery to a full authentication provider.

**Benefits:** A provider could supply mature delivery and recovery workflows.

**Costs:** It would duplicate the existing identity and token model, add migration and integration risk, and conflict with the approved custom authentication boundary.

### Option 3: Keep the current session after signed in password change

Rotate only the caller session and revoke every other session after strong current password and TOTP proof.

**Benefits:** The user stays signed in after a legitimate change.

**Costs:** It changes the accepted SPEC 0004 contract and makes reset and change revocation logic diverge. Phase 4 would need to prove the replacement session cannot survive a concurrent credential mutation.

## Decision

Choose Option 1 and retain the accepted full revocation behavior instead of Option 3. Reset and change use different proof rules, but both finish with no valid session. This is the smallest complete design that preserves the parent security contract.

Use the existing `passwordResetTokens` collection. Add required `emailNormalizedSnapshot` and `emailVerifiedAtSnapshot` to its Mongoose schema. No index, migration or backfill is planned because Phase 4 is the first application writer of reset records. Missing snapshots make a proof unusable. Resend overwrites both snapshots when rotating any occupied slot.

Generalize `OnboardingMail` into an injected auth mail port. Tests use an in-memory capturing adapter. Development defaults to a disabled adapter that never prints token links. Resend is approved for production. The adapter uses the documented Send Email HTTPS API through Node.js 24 `fetch`, which needs no SDK package. Use a dedicated verified auth subdomain, disable open and click tracking for credential mail, and derive provider idempotency keys from an HMAC of the rotated selector or committed event ID. Authentication services call only the mail port.

No installed community authentication or email skill governs this decision. The project workflow and the accepted SPEC 0004 contracts remain authoritative.

## Rationale

An email token proves access to a mailbox. A signed in change also proves the current password and, when applicable, TOTP. Keeping the caller signed in after a change is possible with atomic session rotation, but the accepted parent contract requires fresh login. Full revocation preserves that contract and gives both flows one transaction boundary for invalidating access across businesses.

Reset records already have the uniqueness and expiry indexes needed for safe issuance. Binding the token to the verified address and its verification timestamp prevents a previously issued proof from being applied to a different email or a newly verified address. Any future email mutation must clear or replace the verification timestamp in its identity write.

## Feature design

### Data model

| Record | Phase 4 use |
|---|---|
| `users` | Existing global identity. `passwordHash`, `status`, `emailNormalized`, and `emailVerifiedAt` are the credential and eligibility source. |
| `passwordResetTokens` | Existing reset record. Keep `_id`, `userId`, `selector`, selected out `verifierHash`, `expiresAt`, `usedAt`, `revokedAt`, timestamps, and `schemaVersion`. Add required normalized string `emailNormalizedSnapshot` and UTC BSON Date `emailVerifiedAtSnapshot`. Each token belongs to one user with at most one row occupying the active slot. |
| `authSessions` | Existing global user revocation query uses `auth_session_user_revocation`. |
| `authChallenges` | Existing user and challenge state index supports revocation of password proven challenges. `PRE_AUTH` rows without password proof may remain because they confer no identity authority. |
| `totpCredentials` | Existing active factor and `lastAcceptedStep` provide the signed in change factor rule and atomic replay prevention. Reset does not mutate this collection. |
| `authSecurityEvents` | Existing append only security history stores controlled Phase 4 event codes. |
| `authRateLimits` | Existing atomic fixed window buckets store the new named policy dimensions. |

Relationships remain global for password authority. Reset and change never accept `businessId`. A signed in change derives the current business and membership only from the live session and guard context.

### State transitions

1. Reset token active becomes used, revoked, replaced in place, or derived expired.
2. A replacement rotates the selector, verifier digest, email snapshots and expiry on the occupied user slot. A row with `usedAt` or `revokedAt` set stays terminal. An expired credential's old selector cannot be reused.
3. Used, revoked, superseded, mismatched, and expired credentials never return to active.
4. Password mutation changes one active global user's hash and revokes dependent proof state in the same transaction.

### API contracts

All routes are relative to `/api/v1`. Apply the existing 8 KiB auth JSON limit, strict DTOs, safe error envelope and `Cache-Control: no-store` on success and failure. Public routes ignore cookies, accept the exact configured Origin when supplied and reject foreign or null origins. Public browser calls omit credentials. The signed in change requires the existing full session, Origin, CORS and CSRF guards.

| Method and route | Input | Success | Key errors and notes |
|---|---|---|---|
| `POST /auth/forgot-password` | `{ email }` | `202 { message: "If password reset is available, you will receive an email." }` | `400 INVALID_AUTH_INPUT` for malformed input, `429 AUTH_RATE_LIMITED`, `503 AUTH_DEPENDENCY_UNAVAILABLE`. Valid unknown, inactive, unverified, and eligible identities share the success shape. |
| `POST /auth/reset-password/verify` | `{ token }` | `204` | `400 INVALID_OR_EXPIRED_TOKEN`, `429 AUTH_RATE_LIMITED`, `503 AUTH_DEPENDENCY_UNAVAILABLE`. It returns no user or email data and does not consume the token. |
| `POST /auth/reset-password` | `{ token, newPassword }` | `204`, no cookie changes | `400 INVALID_OR_EXPIRED_TOKEN`, `422 PASSWORD_POLICY_FAILED`, `429 AUTH_RATE_LIMITED`, `503 AUTH_DEPENDENCY_UNAVAILABLE`. |
| `POST /auth/change-password` | `{ currentPassword, newPassword, code? }`, full session and CSRF | Empty `204` after commit, expires session and auth challenge cookies, issues no replacement proof | `401 AUTHENTICATION_REQUIRED`, `401 REAUTHENTICATION_FAILED`, `403 CSRF_INVALID`, `422 PASSWORD_POLICY_FAILED`, `429 AUTH_RATE_LIMITED`, `503 AUTH_DEPENDENCY_UNAVAILABLE`. |

Opaque token input uses the exact canonical `<selector>.<verifier>` shape. A future frontend receives the reset link as `${AUTH_PUBLIC_FRONTEND_URL}/reset-password#token=<encoded-token>`. The fragment keeps the token out of HTTP request targets and referrer headers. The page uses `Referrer-Policy: no-referrer`, excludes analytics and third party content, and clears the fragment after reading it into memory. Link opening, preview, page load and hydration send no proof request. The page may call verification after an explicit user action and submits reset only when the user submits a new password. The landing page is a separate release dependency.

On successful password change, use the existing cookie clearing helpers with the same path and attributes as issuance. Expire `__Host-salon_session` and `__Host-salon_auth_challenge` in production, and their unprefixed equivalents in development. CSRF is derived from those credentials and returned in JSON for in-memory use. There is no standalone CSRF cookie. The empty `204` returns no new CSRF value. On receipt, the client discards its cached CSRF value. Failure responses leave cookie state untouched.

Apply shared network admission before token parsing, lookup or hashing, including malformed proof attempts reaching the route. Parser level failures retain the existing `400` or `413` handling. Unknown fields and malformed body shape return `400 INVALID_AUTH_INPUT`. A supplied token string with noncanonical encoding returns the same `400 INVALID_OR_EXPIRED_TOKEN` as a wrong, stale or ineligible proof and consumes the network budget only. Check reset proof before exposing policy or reuse errors. For authenticated change, invalid session returns `401 AUTHENTICATION_REQUIRED`, guard rejection returns `403 CSRF_INVALID`, and invalid current password or missing, invalid, blocked or replayed required factor returns `401 REAUTHENTICATION_FAILED`. A supplied code must be six ASCII digits, otherwise the DTO returns `400 INVALID_AUTH_INPUT`. If TOTP is optional, ignore a well formed code. All `429` responses use numeric `Retry-After`.

### Transaction boundaries

#### Forgot password

1. Apply the network budget, normalize and validate email, then apply the subject budget. Eligible and ineligible requests use the same indexed lookup and token generation work. Complete the same generic response path without awaiting the provider. Eligible requests perform extra writes, so measure both latency distributions against representative Atlas and use a common response floor calibrated to observed issuance latency. Test branch work and coverage as well as timing. A floor reduces, but cannot guarantee elimination of, timing differences under load.
2. For an active verified user with a password, start a retryable transaction and take the active identity write lock. Recheck status, the observed password hash, and both verified email fields. Rotate or insert the active slot using a deadline computed from the issue time inside the winning attempt.
3. Commit before scheduling mail. An ineligible request or lost credential race writes no token and still returns the generic `202`. Normalize account specific issuance failures after the lookup to a generic `202` with an internal failure event. Return `503` when shared admission or the common identity lookup is unavailable, regardless of eligibility.
4. On transaction retry, regenerate token material and repeat checks. A duplicate key on first insert that still loses the slot returns the generic response and sends nothing. Only a confirmed committed credential can reach mail.

#### Verify reset token

1. Apply the shared reset attempt budgets from the canonical selector and trusted network prefix.
2. Load the selected out digest, compare it in constant time, and check active dates.
3. Recheck the active user, existing password and both verified email snapshots. Return `204` without changing the proof or disclosing identity data. Limiter counters and security events may still be written.

#### Reset password

1. Apply the same shared reset attempt budgets before Argon2id work.
2. Parse and check live proof, apply the local password policy, compare the candidate against the observed password hash for reuse, then compute the new Argon2id hash outside the transaction. Keep plaintext out of the transaction context.
3. In one retryable transaction, lock the active identity. Recheck both email snapshots, account status and the exact observed password hash. Consume proof using a predicate that matches its ID, selector, digest, active state and expiry at write time. A stale proof or stale credential fails with the generic proof error.
4. Set the new hash conditionally against the same observed hash. Abort on any failed condition.
5. Set `usedAt` on the presented proof through the conditional consume. Revoke any other outstanding reset proofs, all unrevoked user sessions, and all unconsumed and unrevoked password proven challenges. Use `PASSWORD_RESET` as the session revocation reason and append `PASSWORD_RESET_COMPLETED` in the same commit.
6. Schedule the password changed notice only after commit. Previously issued cookies fail on the next protected request. The public route cannot clear an unrelated caller session.

#### Change password

1. Authenticate the full session and enforce Origin, JSON, CSRF, user, business, and membership state.
2. Apply the network budget before the user subject budget and before Argon2id. Verify the current password against the existing bounded proof input contract. Evaluate the new password policy and reuse only after all required current proof succeeds.
3. When an active TOTP factor exists or the live membership requires it, verify the supplied six digit code against the current or prior step.
4. In one retryable transaction, lock the active identity. Recheck the exact session verifier, idle and absolute expiry, revocation, user and email state, active business, current membership history and applicable staff policy. Recheck the proven password hash and any required factor ID and validity of the accepted step at write time. The step must exceed `lastAcceptedStep` and the factor must remain active and unblocked. A mandatory role without an active factor fails. Compute the new Argon2id hash outside the transaction after initial proof succeeds.
5. Conditionally replace the password, consume the TOTP step when required, and revoke all user sessions, including the current one, with reason `PASSWORD_CHANGED`. Revoke incomplete password proven challenges and outstanding reset tokens, then append `PASSWORD_CHANGED`.
6. Clear cookies and schedule the notice only after commit. No session rotation occurs.

### Concurrency rules

1. The user document write lock is the serialization point for every password mutation and password derived credential issuance.
2. A reset and change race can commit only in serial order. A request that verified the old hash must fail its in transaction recheck after another mutation wins.
3. If reset token issuance commits before password mutation, the mutation revokes it. If issuance observed the previous hash and obtains the lock after the mutation, it issues nothing. A request that observes the new credential can issue normally.
4. If session or challenge issuance commits before password mutation, the mutation revokes it. If it runs after mutation, its old password fingerprint fails.
5. Two reset consumes of one token produce one success. Two signed in changes proven with the same old password produce one success.
6. Transaction retries repeat all state checks and never reuse a mail side effect.
7. Snapshot reads alone do not serialize a signed in change with business or membership suspension. In the change transaction, conditionally fence the active business before taking the user lock, then fence the live membership by ID, business, user, active status and history. Use actual version increments on the existing documents, without changing business settings, membership history or timestamps. Follow the ownership lifecycle write order. Revoking the exact current session within the same transaction contends with logout. A state change that commits first must be seen on recheck or retry.

### Value sourcing

| Action | Value | Trusted source |
|---|---|---|
| Forgot eligibility | User, status, verified address | Unique normalized email lookup plus live `users` fields |
| Reset token | Selector, verifier, digest | Node `crypto.randomBytes` and SHA 256 through existing auth crypto helpers |
| Reset expiry | UTC expiry | Server time plus fixed 30 minutes |
| Reset recipient | Current verified address | Rechecked `users.emailNormalized`, copied to the reset token email snapshot |
| Reset link base | Approved public origin | `AUTH_PUBLIC_FRONTEND_URL`, validated as HTTPS in production |
| Password policy | Bounds and Unicode rules | Shared `initial-password-policy` module, renamed only if needed for accuracy |
| TOTP requirement | Required or not | Active global factor plus live membership roles |
| Revocation scope | Global user | Server resolved `userId`, never request input |
| Rate limit subject | Email, selector, or user | Normalized validated input or authenticated context, HMAC protected by the existing limiter key |
| Mail idempotency | Per rotated credential or mutation | HMAC of controlled event type and selector or committed event ID, never raw token or PII |
| Audit context | Actor, target, request, network evidence | Authenticated context, resolved target user, request ID, and keyed metadata hashes |

### Security model

1. Forgot password is public and enumeration safe. It accepts no business scope and reveals no eligibility.
2. Reset verify and consume are bearer proof operations. Recovery is global because the password is global. A valid confirmed email can recover the credential even when one membership is suspended. The mutation cannot activate an invited, suspended or revoked membership or grant access to any business. A verification or invitation token cannot serve as reset proof.
3. Signed in change is self service for the global user behind the current session. It cannot target another user or accept a business identifier.
4. TOTP remains independent. Email reset does not count as a second factor. Signed in change requires a fresh code when a factor exists or the current role requires it.
5. Token links use fragments, no referrer, no analytics, no third party assets, and no provider click tracking. Application logs and error reports redact request bodies and URLs containing credential fragments.
6. Security events are append only and use the existing 180 day proposed retention. Production retention still needs operational or legal confirmation before release.

### Email delivery

#### Development and tests

1. Unit, HTTP, and persistence tests inject an in memory capturing adapter. It may retain raw links only in test process memory and must expose them only to the owning test.
2. Default local development uses a disabled adapter. It records a sanitized failure event and never prints recipients, links, or tokens.
3. An explicit local capture adapter may be added later for manual browser work. It must be development only, process local, access controlled, and excluded from application logs and persistent files.

#### Production

1. Implement `AuthMailPort.send(message, idempotencyKey)` with typed purposes for invitation, verification, password reset, and password changed notice.
2. Add the approved Resend adapter using Node.js `fetch`. Require a restricted sending API key, a verified dedicated auth subdomain, and a branded sender.
3. Send both text and HTML. Keep token URLs out of subjects and provider tags. Disable open and click tracking for auth mail. Reset mail states the 30 minute expiry and asks the recipient to ignore unsolicited requests. Reset and change notices identify the action and its UTC time, advise how to contact support through the trusted site, and carry no credentials or business membership details.
4. Attempt delivery after confirmed commit with a five second timeout per attempt and at most one retry after one second for timeout, network error, provider `429` or provider `5xx`. Reuse the provider idempotency key and skip reset mail whose credential is already expired or no longer current before an attempt. A send already in flight may arrive after a newer resend, but its token will fail. No durable delivery is planned. If a process exits, a new forgot request can replace an undelivered reset proof. A missed security notice is an operational alert.
5. Provider delivery webhooks, bounce suppression, and a durable notification outbox remain SPEC 0007 or deployment hardening work. They are not prerequisites for the transaction safety of Phase 4, but production launch remains blocked until actual delivery is configured and smoke tested.

### Configuration required

| Variable | Rule |
|---|---|
| `AUTH_PUBLIC_FRONTEND_URL` | Absolute frontend origin approved for emails, with no path beyond `/`, user info, query or fragment. Require HTTPS and agreement with the configured frontend allowlist in production. |
| `AUTH_EMAIL_FROM` | Valid branded sender on the verified auth domain. |
| `AUTH_EMAIL_PROVIDER` | `disabled` in development and test defaults, `resend` for the approved production transport. |
| `RESEND_API_KEY` | Production secret required only when provider is `resend`. Never expose or log it. |
| `AUTH_RATE_LIMIT_POLICIES_JSON` | Existing optional overrides gain validated `passwordResetTokenAttempt` and `passwordChange` policy names. |

Both reset proof endpoints use the same `passwordResetTokenAttempt` policy ID and canonical selector subject. Forgot requests reuse `passwordRecovery`; change uses `passwordChange` keyed by trusted global user ID. Reuse MongoDB fixed windows, IP first charging, IPv4 `/24` and IPv6 `/64` prefixes, explicit trusted ingress, HMAC keys and fail closed admission. The budgets persist across app replicas and count all admitted attempts.

### Security events

Use controlled event types at minimum:

1. `PASSWORD_RESET_REQUESTED`, with success meaning an accepted generic request, not disclosed eligibility.
2. `PASSWORD_RESET_PROOF_VERIFIED` and `PASSWORD_RESET_PROOF_FAILED`.
3. `PASSWORD_RESET_COMPLETED`.
4. `PASSWORD_CHANGE_FAILED` and `PASSWORD_CHANGED`.
5. `AUTH_RATE_LIMIT_DENIED` with controlled policy reason only.
6. `AUTH_MAIL_DELIVERY_SUCCEEDED` and `AUTH_MAIL_DELIVERY_FAILED` with message purpose only.
7. `PASSWORD_RESET_ISSUANCE_FAILED` for an internal failure after the common lookup.

Successful password mutation events commit with the credential change. Use the verified global target ID, and for authenticated change use the caller's live user, business, membership and session IDs. Public operations never infer a business or actor from submitted data. Request and denial events use the existing request ID and HMAC protected network metadata where available. Failure and delivery events are best effort and contain only controlled reasons. Mail success means provider acceptance. Report a sanitized metric or operational alert if delivery or recording a best effort event fails.

### Critical test scenarios

1. Eligible and ineligible forgot requests have the same status and body, use the same policy budgets, and only eligible committed issuance reaches the fake mail adapter. Verifies **P4-1**, **P4-2**, **P4-12**, and **P4-14**.
2. Resend before and after expiry rotates the slot while old proof fails. Concurrent issuance leaves one valid token and rollback sends nothing. Verifies **P4-3**, **P4-4**, **P4-11**, and **P4-15**.
3. Verify accepts one live token without consuming it and shares its limiter bucket with reset. Used, revoked, expired, malformed, replaced, changed email, and inactive account proofs fail. Verifies **P4-3**, **P4-5**, **P4-8**, and **P4-12**.
4. Reset changes the password once, revokes every session and password proven challenge across businesses, consumes reset proofs, preserves TOTP, sends one notice after commit, and requires fresh login. Verifies **P4-6** through **P4-8**, **P4-11**, **P4-13**, and **P4-14**.
5. Signed in change rejects bad current password, invalid new input, password reuse, missing CSRF, wrong Origin, missing required TOTP, invalid code, and replayed step. A success revokes the caller and all other sessions. Verifies **P4-6**, **P4-9**, **P4-10**, **P4-12**, and **P4-14**.
6. Race reset and change against login completion, TOTP completion, session creation, and another password mutation. Assert one serial outcome and no usable credential derived from the old password. Verifies **P4-7**, **P4-10**, **P4-11**, and **P4-15**.
7. Inspect captured logs, events, mail tags, and error bodies for secrets and raw network data. Verify all 39 indexes and both exact migration checksums before and after retained fixtures. Verifies **P4-2**, **P4-14**, and **P4-15**.

## Build plan

No delivery approach is recorded, so implementation should continue the existing end to end tracer slices.

1. Generalize the mail port, add capture and disabled adapters, add provider configuration validation, extend limiter policy names, and add reset email snapshot validation. Preserve the index manifest unchanged. Satisfies **P4-2**, **P4-3**, **P4-12**, **P4-13**, and **P4-15**.
2. Build forgot password issuance through the existing reset slot, with generic response, comparable work, after commit delivery, events, unit tests, and HTTP tests. Satisfies **P4-1** through **P4-4**, **P4-12** through **P4-14**.
3. Build nonconsuming token verification and password reset with one shared attempt policy, global revocation transaction, security notice, and concurrency coverage. Satisfies **P4-3**, **P4-5** through **P4-8**, and **P4-11** through **P4-15**.
4. Build signed in password change with current password, CSRF, conditional TOTP, full revocation, notices, and concurrency coverage. Satisfies **P4-6**, and **P4-9** through **P4-15**.
5. Add the approved Resend adapter using built-in HTTPS support, mock its transport in automated tests, and run the offline and authorized retaining Atlas gates. Record implementation evidence. Satisfies **P4-13** and **P4-15**.

## Database and rollout plan

**Strategy:** No migration needed.

1. Add both email snapshot fields to the application schema before enabling any Phase 4 writer.
2. Run compiled index verification in verify only mode. It must report the same 39 named indexes and the existing ledger checksums.
3. Keep public recovery disabled in production until sender configuration, staging delivery smoke checks and the reset landing page are ready. Allow offline tests to enable the routes with injected mail.
4. Enable the production routes after their release gates. Deploy credential issuance and mutation with the shared lock checks before enabling Phase 4. Old builds do not read or write reset tokens.

**Rollback:** Disable the Phase 4 routes or deploy the prior compatible build. Retain reset rows for TTL cleanup. Do not remove collections or indexes and do not edit either migration record.

**Risk:** A post commit mail send can be lost if the process exits because Phase 4 deliberately adds no durable outbox. A new forgot request safely rotates the credential. Durable notification delivery belongs to later notification architecture.

## Consequences

### Positive

1. No new collection, index, migration, queue, or authentication framework enters the system.
2. Every password mutation has an authoritative global revocation boundary.
3. The email snapshot closes the gap where a token issued to an old address could survive an identity email change.
4. Provider transport is replaceable and tests remain deterministic.

### Negative and tradeoffs

1. A legitimate signed in password change signs the user out on every device, including the current one.
2. Post commit email is best effort until a durable notification outbox exists.
3. Production delivery depends on Resend availability and verified sender domain operations.
4. The application continues to own sensitive transaction and concurrency logic.

### Neutral

1. The 39 existing indexes and two migration checksums remain the deployment baseline.
2. Frontend pages and manual browser verification are deferred to their owning UI scope. Recovery cannot be enabled for users until a deployed reset page completes the link flow.
3. TOTP loss with no recovery codes remains Phase 5 and has no bypass.

## Open decisions and dependencies

1. The architecture and Resend provider choice are approved. This revision awaits final specification acceptance. Implementation requires separate authorization.
2. The deployment operator owns Resend account setup, DNS, sender domain verification and credential provisioning.
3. Production launch requires verified delivery to representative recipient domains and a documented sender domain owner.
4. The production security event retention period remains proposed at 180 days and needs operational or legal confirmation.
5. Live concurrency tests require explicit authorization for the exact retaining transaction capable Atlas target. No live database action is authorized by this document.
6. Frontend reset and password settings pages remain outside Phase 4. Their implementation must follow the fragment and no referrer contract in this spec.

## References

### Project sources

1. `AGENTS.md` and `backend/AGENTS.md`.
2. [SPEC 0004](0004-authentication-authorisation.md).
3. [Phase 3 specification](0004-phase-3-owner-and-invitations.md).
4. `backend/src/auth/`, `backend/src/rate-limit/`, `backend/src/users/`, and `backend/src/database/`.
5. [Phase 3 readiness](../verification/spec-0004-phase-3-readiness.md) and [implementation evidence](../verification/spec-0004-phase-3-implementation.md).

### Standards and practices

1. OWASP forgot password, authentication, password storage, session management, and CSRF guidance.
2. RFC 6238 for TOTP.
3. Transactional outbox as a deferred delivery reliability pattern.

### Web verified provider links

1. [Resend verified domains and auth subdomain guidance](https://resend.com/docs/dashboard/domains/introduction).
2. [Resend email API](https://resend.com/docs/api-reference/emails/send-email).
3. [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).
