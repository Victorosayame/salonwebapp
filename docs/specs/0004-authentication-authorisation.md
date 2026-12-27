# SPEC 0004: Authentication and Authorisation

**Date:** 2026-12-05
**Development status:** Complete

**Production release readiness:** Open

Phase 1 foundation and indexes were verified on the authorized retaining target `salon_test_002` on 2026-12-06. The transaction probe, 39 named indexes, both migration checksums, replay, and live rate-limit checks passed. [Phase 1 verification report](../verification/spec-0004-phase-1.md)

Phase 2 adds sign-in for existing verified identities, pre-authentication and existing-factor challenges, session lookups and logout. Verification evidence is tracked in the [Phase 2 report](../verification/spec-0004-phase-2.md).

Phase 3 covers owner provisioning and invitation onboarding under the [approved specification](0004-phase-3-owner-and-invitations.md). The [readiness checklist](../verification/spec-0004-phase-3-readiness.md) records the verification plan, and the [implementation report](../verification/spec-0004-phase-3-implementation.md) records executed checks and release dependencies. Password establishment uses local input validation and Argon2id.

The [Phase 4 password recovery and change specification](0004-phase-4-password-recovery-and-changes.md) was accepted on 2026-12-07. The [verification plan](../verification/spec-0004-phase-4-readiness.md) tracks the expected evidence.

The [approved Phase 5 specification](0004-phase-5-authenticator-and-sessions.md) governs authenticator recovery, global active-factor enforcement and session administration. See the [verification checklist](../verification/spec-0004-phase-5-readiness.md) and [implementation evidence](../verification/spec-0004-phase-5-implementation.md).

Phase 6 covers frontend integration and local verification. The final development review records acceptance evidence and the dependencies for SPEC 0005. Trusted HTTPS browser verification, live Resend delivery, production retention approval, and the coordinated deployment and rollback rehearsal remain production release gates. [Phase 6 specification](0004-phase-6-final-authentication-acceptance.md) · [Final development acceptance](../verification/spec-0004-final-acceptance.md) · [Release gate tracker](../verification/spec-0004-phase-6-readiness.md#production-release-gates)

**Architecture decision:** Accepted
**Depends on:** SPEC 0002 and SPEC 0003

## Summary

This specification defines email and password authentication, mandatory TOTP two factor authentication for administrative roles, opaque server managed sessions, and business scoped authorization. It reuses the existing global `users` and business scoped `memberships` records. It adds only the credential, token, challenge, session, rate limit, and security event records required to make the approved flows safe and testable.

Architecture review is complete. The build plan and verification criteria govern implementation.

## Context

The repository implements global users, scoped memberships, membership history and last owner protection. Phases 1 through 3 add login, opaque sessions, CSRF, existing factor verification, initial TOTP enrolment and recovery code issuance, security events, owner provisioning, and invitation onboarding. Phases 4 and 5 implement password recovery and change, factor replacement, and session administration in the API. The browser integration is proposed in Phase 6.

SPEC 0003 owns user and membership persistence. This specification extends those contracts without replacement collections. Protected requests resolve business scope from a live active membership. A body, query value, route value, or arbitrary header never selects authorization scope.

Email delivery is required for invitations, verification, password reset and security notices. Resend is approved as the production provider through the internal mail port. Automated tests use a fake. Production requires sender configuration and delivery verification.

## Scope

1. Email and password login for existing users.
2. Email verification after invitation acceptance and after any later registration flow.
3. Invitation based administrative account creation.
4. Mandatory TOTP for memberships containing `OWNER`, `MANAGER`, or `STAFF`.
5. One time recovery codes.
6. Opaque server managed sessions in secure cookies.
7. Password recovery, reset, and signed-in password change.
8. Session listing and revocation.
9. CSRF protection for cookie authenticated writes.
10. Live user, membership, role, and business resolution.
11. Authentication rate limits and security event recording.

## Non goals

1. No social login, passkeys, SMS codes, or magic link login.
2. No public customer registration. Optional customer accounts require a later increment.
3. No SaaS organization selector or cross business switcher.
4. No automated WhatsApp authentication messages.
5. No general audit log for every business action.
6. No email provider selection or SPEC 0007 notification implementation.
7. No source code, package installation, migration, or schema modification in this task.

## Requirements

### User stories

1. As an invited administrator, I want to prove my email, set a password, and enrol an authenticator so that I can access the correct salon safely.
2. As an administrative user, I want access to end immediately when my account or membership changes.
3. As an owner or manager, I want to invite only roles I may manage.
4. As a user, I want secure password and TOTP recovery without exposing whether another account exists.
5. As an owner, I want security actions recorded for investigation.

### Acceptance criteria

1. **AC-1:** A valid email and password never creates a fully authenticated administrative session until the user, business, and membership are active, the email is verified, and mandatory TOTP is complete.
2. **AC-2:** Invitation, verification, reset, challenge, session, and recovery credentials use cryptographically random server secrets. One-time credentials can be consumed once. Session credentials remain valid until rotated, expired, or revoked. Persist only verifiers as hashes, except for authenticated encryption of TOTP secrets. User-chosen passwords use Argon2id.
3. **AC-3:** An invitation can be created, accepted, revoked, or expire. Protected access requires verification tied to that invitation, password proof, any required TOTP proof, and a valid staff profile link for `STAFF`.
4. **AC-4:** TOTP uses a 30 second period, six digits, the current or immediately prior step, encrypted secrets, and atomic replay prevention.
5. **AC-5:** TOTP enrolment discloses the secret only through the enrolment response, activates only after a valid code, and returns a new recovery code set exactly once.
6. **AC-6:** Recovery codes have at least 64 bits of entropy, use individual salted Argon2id hashes, are rate limited, and atomically become used. Password and recovery code proof grants a restricted replacement challenge. A full session requires confirmation of the new authenticator.
7. **AC-7:** Session cookies contain an opaque selector and verifier. MongoDB stores the selector and SHA 256 verifier hash. Sessions enforce idle and absolute expiry. Membership role changes revoke affected sessions and require a fresh sign-in under the new role policy.
8. **AC-8:** Password reset or change revokes all user sessions, incomplete challenges, and outstanding reset tokens before another login.
9. **AC-9:** Cookie authenticated writes validate a session bound `X-CSRF-Token`, approved `Origin`, expected content type, and CORS allowlist. Safe methods do not issue or revoke credentials, and CSRF retrieval performs no writes.
10. **AC-10:** Protected administrative requests derive user, business, membership, and roles from the session plus live records. Inactive, suspended, revoked, unverified, or missing records fail before business access.
11. **AC-11:** Policies enforce the authorization matrix, invitation limits, owner protection, recent reauthentication, and staff resource restrictions.
12. **AC-12:** Public auth endpoints enforce atomic subject and network rate limits with safe `429 AUTH_RATE_LIMITED` responses.
13. **AC-13:** Public authentication responses prevent enumeration through the same status, safe message, and comparable work path for existing and absent emails.
14. **AC-14:** Append only security events contain no secrets or raw network metadata and cover every success, failure, recovery, factor, session, invitation, and authorization denial named here.
15. **AC-15:** Automated unit, HTTP, integration, concurrency, and security tests prove every criterion. Live tests use only an explicitly authorized disposable transaction capable MongoDB database.
16. **AC-16:** Existing user and membership contracts, indexes, uniqueness, history, and last owner protection remain intact.

## Options considered

### Option 1: Stateless signed tokens

Signed access and refresh tokens reduce basic session reads, but immediate suspension, role changes, logout, and session inventory require separate revocation state. Browser refresh rotation adds failure paths the modular monolith does not need.

### Option 2: Opaque server managed sessions with focused libraries

MongoDB stores session state, the browser receives only a random cookie, and each protected request resolves current membership state. Maintained focused libraries provide Argon2id and RFC 6238 TOTP primitives.

### Option 3: Full external authentication service or framework

This could provide mature flows, but it would duplicate or migrate the approved identity model, complicate business membership resolution, and introduce provider coupling.

## Decision

**Chosen option:** Option 2, opaque server managed sessions with focused security libraries.

Custom NestJS services own Argon2id password authentication, opaque sessions persisted through Mongoose, TOTP through `otplib`, email verification and recovery, invitation onboarding, role and membership policies, HTTP only cookies, and CSRF. Reuse `users` and `memberships` as the identity and authorization sources. A reusable NestJS rate limiter provides policy enforcement through a storage interface. Better Auth and packages introduced to support it are excluded. The six approved versions are recorded in the [readiness review](../verification/spec-0004-readiness.md). Phase 1 implementation is approved.

No installed community authentication skill is available. Project workflow skills govern implementation, review, and verification.

## Rationale

Opaque sessions match the approved architecture and make logout, suspension, membership revocation, and session management authoritative without token blocklists. Live membership resolution preserves SPEC 0003 isolation and avoids stale role claims.

A full auth framework is normally preferable when it can own identity. Here it conflicts with an implemented identity and membership contract. Focused libraries keep password hashing and TOTP calculation out of application code while domain services own lifecycle and authorization rules.

## Feature design

**Data model sketch:** Reuse `users` and `memberships`. Add the nine authentication collections defined in [Database design](#database-design), with one controlled migration and no duplicate identity record.

**State transitions:** Invitation, membership onboarding, TOTP, recovery code, challenge, session, and token transitions are closed sets defined in [State transitions](#state-transitions). Terminal records never reactivate.

**API surface:** The complete endpoint, input, output, authentication, status, and error contract is defined in [API contracts](#api-contracts).

**Value sourcing:** Every scope, label, expiry, email recipient, and audit value has a named server source in [Value sourcing](#value-sourcing).

**Key invariants:** The mandatory factor, secret storage, replay, business scope, and owner rules are defined in [Key invariants](#key-invariants).

**Security model:** The role policy is defined in [Authorization matrix](#authorization-matrix), and the enforcement controls are defined in [Security requirements](#security-requirements).

**Configuration required:** The bounded session settings, encryption keyring, HMAC keys, link base, and sender are defined in [Configuration required](#configuration-required).

**Critical test scenarios:** End to end onboarding, concurrent replay, immediate suspension, tenant isolation, CSRF, enumeration, and abuse cases are mapped to acceptance criteria in [Critical test scenarios](#critical-test-scenarios).

## Authentication architecture

### Boundaries

| Boundary | Responsibility |
|---|---|
| `auth` module | Login, challenges, recovery, verification, TOTP, sessions, CSRF, events, and authentication specific limiter policies |
| Reusable NestJS `RateLimitModule` | Policy validation, trusted client address resolution, admission and throttling responses. A storage interface separates policy from MongoDB atomic counters. |
| `users` module | Global identity, password hash, status, verification time, and last login |
| `memberships` module | Business roles, status, activation, revocation, history, and owner rules |
| Guards and policies | Authenticate, build trusted context, then decide permission |
| Repositories | Require trusted context and scope business queries |
| Email delivery port | Send auth messages without logging tokens |
| Frontend | Collect credentials and codes, hold CSRF in memory, never decide permission |

Controllers stay thin. Services own state changes. Guards construct immutable trusted context. Policies decide actions. Business services and repositories still enforce `businessId`.

### Login lifecycle

1. `POST /api/v1/auth/csrf` creates a five minute pre authentication challenge and returns a CSRF token. The challenge cookie is HTTP only and only its verifier hash persists.
2. Login requires that CSRF value, approved origin, JSON, normalized email, and password.
3. Missing emails verify against a fixed dummy Argon2id hash to preserve comparable work.
4. After password success, load the server configured business and matching membership.
5. Inactive or unverified states are disclosed only after password proof. Other attempts receive generic failure. An invited membership qualifies only for the onboarding path below.
6. `OWNER`, `MANAGER`, or `STAFF` creates a five minute second factor or enrolment challenge. No session exists yet.
7. An eligible role outside the mandatory set may receive a session after password proof when the identity has no globally active TOTP factor. `RECEPTIONIST` does not mandate enrollment. A globally active factor still requires TOTP for that membership.
8. Successful TOTP verification consumes the challenge and creates a new session. Recovery code verification exchanges the login challenge for a restricted replacement challenge. Clear the challenge cookie when issuing a full session.
9. Update `lastLoginAt`, record the event, set the cookie, and return the CSRF token. Never return the session verifier.

### Email verification lifecycle

1. Invitation acceptance creates a verification token for the current normalized email, bound to the accepted invitation and its business membership. This proof is required even when the global email was previously verified.
2. Email carries selector and verifier. MongoDB stores selector, SHA 256 verifier hash, email snapshot, purpose, 24 hour expiry, and use state.
3. Resend replaces the active token for the same invitation using the issuance transaction below. The endpoint keeps its generic response and resolves the eligible accepted invitation by normalized email within the server configured business.
4. Confirmation atomically consumes the token, records verification on the accepted invitation, and sets `emailVerifiedAt` only if the email snapshot still matches and the linked membership is still `INVITED`.
5. After confirmation, the invitee submits their password through login. The service may resolve an `INVITED` membership only for onboarding, using the matching accepted and verified invitation. This path grants no protected access until membership activation commits.
6. Invalid, used, expired, or mismatched tokens return `400 INVALID_OR_EXPIRED_TOKEN`.
7. Invitation verification and activation must finish before the invitation's existing `expiresAt`. Set verification expiry to the earlier of 24 hours from issuance and invitation expiry. Restart onboarding through a fresh invitation if the deadline passes.

### Invitation lifecycle

1. An authorized actor submits email, display name, and allowed roles. The API never accepts `businessId`.
2. One transaction finds or creates the global user, creates or reuses an `INVITED` membership, and creates the invitation.
3. Resend and reissue retire the superseded invitation and create a new identity and credential while preserving one pending slot per membership.
4. Links expire after seven days. Revocation leaves the membership invited unless a separate authorized membership action changes it.
5. Acceptance validates the token and sets the display name. If `passwordHash` is null, the supplied password becomes the initial hash. If a hash already exists, the supplied password must verify it and is not replaced. The service marks the invitation accepted and creates an email verification token. Membership stays `INVITED`.
6. After invitation verification and password proof, `RECEPTIONIST` without a mandatory TOTP role can activate and receive a session. A mandatory role must prove an existing TOTP credential or confirm a new one first. `STAFF` also requires the valid same business profile link supplied by SPEC 0005. If linkage is missing, return `403 STAFF_PROFILE_REQUIRED` and keep the membership invited.
7. In the activation transaction, recheck the accepted and verified invitation, its role snapshot against the current membership, account and business status, and required factor proof. Append the membership history entry with the invitee as actor and `INVITATION_ONBOARDING_COMPLETED` as reason. Create the first full session in the same transaction.
8. Invitations cannot grant `OWNER`. Owner changes remain SPEC 0003 owner only operations.

### First owner provisioning

1. Use the existing SPEC 0003 business bootstrap transaction. The authorized deployment operator supplies the first owner's name, email, and initial password through a controlled entry point. Read the password interactively with echo disabled. Validate it against the shared initial-password policy and pass only its Argon2id hash to the bootstrap service. Keep the password out of arguments, environment variables, logs and terminal output. The transaction creates the active owner membership. No HTTP invitation or public bootstrap endpoint creates an owner.
2. The owner uses the email verification request route. In the server configured business, an active email and password identity with an active `OWNER` membership and no `emailVerifiedAt` qualifies for `OWNER_BOOTSTRAP` verification. Check the owner membership again on confirmation. The active membership preserves SPEC 0003 ownership invariants throughout onboarding.
3. After verification, the first login starts TOTP enrolment when the owner has no active factor. Administrative access begins only after confirmation. An existing deployment with a missing owner email or password needs controlled operator remediation before this flow can start.

### Password recovery and change

1. Forgot password always returns the same `202` message.
2. Only an active user with verified email receives a message. Absent accounts follow comparable work.
3. Reset tokens are random, hashed, single use and valid for 30 minutes. Bind each issued token to the global user and both verified email snapshots. Opening a link and explicitly verifying proof leave the token unchanged. Replace the active proof through the issuance transaction below.
4. Reset validates proof and policy, writes a new Argon2id hash, consumes the presented token, revokes outstanding reset tokens, and revokes every session and incomplete password proven challenge across businesses in one transaction.
5. Send a password changed notice. The user logs in again and completes TOTP.
6. Password reset never removes or bypasses TOTP.
7. A signed-in user can change their own password by submitting the current password and new password with the current session and CSRF token. Require a fresh TOTP code in the same request if the user has an active factor or the current membership requires TOTP. Apply the existing TOTP replay rule. Check the new password against the password policy and reject reuse of the current password.
8. In one transaction, conditionally update the active user's proven password hash, consume any required TOTP step, revoke all sessions and password proven challenges for the user across businesses, revoke outstanding reset tokens, and record `PASSWORD_CHANGED`. Send a security notice after commit. Clear the current session and challenge cookies and require fresh login. Failed proof or a failed transaction leaves the credential unchanged.
9. Password mutations and authentication credential issuance contend on the same user record. Reuse the existing active identity write lock and compare the hash actually verified before issuing a password proven challenge or password-only session. A password proven challenge stores the selected out SHA 256 digest of the verified Argon2id hash as `passwordProofFingerprint`. Recheck it under the user record lock before challenge completion or exchange. Reset token issuance and session rotation also take the lock and revalidate the originating state inside the transaction. On retry, repeat the state checks. This prevents a concurrent request from creating usable credentials from a revoked session or superseded password proof.

### TOTP and recovery codes

1. Enrolment requires password proof. Generate a 160 bit secret, store AES 256 GCM ciphertext with key id, IV, and tag, and return one `otpauth://` URI.
2. Issuer comes from business identity and account label from verified email.
3. Confirmation accepts the current or prior 30 second step, activates the credential, and records the accepted step atomically.
4. Verification succeeds only when the step is greater than `lastAcceptedStep`. Concurrent reuse produces one success.
5. Five failed attempts invalidate a challenge. Ten failures for one credential within 15 minutes block verification for 15 minutes.
6. Activation creates ten independent recovery codes with at least 64 bits of entropy. Plain values are returned once and each stored as an Argon2id hash.
7. Recovery requires a live `SECOND_FACTOR` challenge with password proof for an active user, business, and membership. Check at most ten hashes from the current credential. In one transaction, consume the challenge, mark the matching code `USED`, and issue a fresh five minute `TOTP_REPLACEMENT` challenge bound to the current credential, user, business, and membership. Send notice after commit. The replacement challenge can start and confirm enrolment, with CSRF retrieval available for reload. It confers no session or administrative permission.
8. Regeneration revokes all remaining codes and requires password plus current TOTP reauthentication within ten minutes.
9. Losing the authenticator and all recovery codes has no self service bypass. The operator recovery standard is unresolved and must be approved before release.
10. Starting replacement enrolment creates a pending credential bound to that challenge. An expired or revoked challenge cannot confirm it. A fresh replacement may retire stale pending credentials while leaving the active credential intact. An expired or abandoned replacement leaves the submitted recovery code used. The user can restart with another unused code or use their existing authenticator if available.
11. At confirmation, recheck the active account, business, membership, challenge, current credential, and pending credential. In one transaction, consume the challenge, revoke the old factor and any unused codes, activate the new factor, store its accepted time step, issue a new code set, revoke all prior sessions and other incomplete challenges for the user, and create a fresh session. Competing confirmations can commit only once. Return new codes once and send a completion notice after commit.

### Session lifecycle

1. Credential form is `<selector>.<verifier>`. The verifier has at least 256 bits of entropy.
2. Store selector, verifier hash, user, membership, business, auth methods, factor time, reauthentication time, idle and absolute expiry, last seen time, and revocation data.
3. Default idle expiry is 30 minutes and absolute expiry is 12 hours. There is no remember me mode.
4. Update last seen and idle expiry at most every five minutes. Absolute expiry never moves.
5. Each request checks the verifier in constant time plus session, user, email, business, membership, live roles, and TOTP state.
6. Logout revokes and clears cookies. Repeated logout safely returns `204`.
7. Password, factor, user status, membership status, and role changes revoke affected sessions. A membership role or status change revokes that membership's sessions and password proven challenges in the same transaction as its authorization history update. Sessions in other businesses continue under their own memberships. End the affected user's session even when they initiated the change.
8. Full login and completed factor replacement create fresh session credentials. A role change never returns a replacement session for the affected membership. The user signs in again under the updated requirements.
9. At password proof, capture the latest membership history event ID, or null for an unchanged legacy history. Bind it to subsequent challenges and sessions. Recheck it against the live membership before accepting a challenge or session, including one issued concurrently with a role change. Onboarding binds the new session to the activation history entry it commits.

### CSRF protection

1. Derive the token as the base64url HMAC SHA 256 of a versioned context label (`session` or `challenge`) and the exact validated cookie selector and verifier, using a dedicated server key. Use unambiguous length prefixed inputs. Do not persist the derived token. Return the token for the newly issued cookie at bootstrap, login challenge transitions, full authentication, and every session rotation.
2. Frontend sends it only in `X-CSRF-Token` to the configured API and never stores it in local storage or URLs.
3. State changing cookie routes validate token, exact `Origin`, expected content type, and CORS allowlist. Missing and `null` origins fail.
4. CORS allows one explicit credentialed origin and `X-CSRF-Token`. Wildcards are forbidden.
5. `GET /auth/csrf` reads the current valid session or challenge without refreshing expiry, writing a limiter bucket, or setting a cookie. It returns the same token on reload and in other tabs. Use the earlier of idle and absolute expiry for a session and the challenge expiry otherwise. When a cookie rotates, its old token fails against the new cookie. If a tab receives `403 CSRF_INVALID` after rotation, it can refresh the token without automatically replaying the write.
6. The bootstrap `POST` requires the exact approved origin and an empty JSON object. It is rate limited and requires no existing CSRF token. Responses carrying CSRF tokens use `Cache-Control: no-store`. Reject disallowed origins when supplied on `GET`. `GET`, `HEAD`, and `OPTIONS` do not create, rotate, or revoke credentials. `SameSite` is defense in depth only.

### Authorization resolution

1. A session binds to one business and membership. Login resolves them through server only `DEFAULT_BUSINESS_SLUG`.
2. The guard loads session, user, business, and membership and creates trusted context.
3. Policies use the union of live roles only after all status checks. Any nonactive state denies all business permissions.
4. `STAFF` resource rules use `staffProfileId`. SPEC 0005 must supply the profile before activation.
5. Repositories include trusted `businessId` in every business owned query.
6. Foreign business identifiers return `404` when existence would leak tenant data. A scoped forbidden action returns `403`.

### Security events

Record login success, failure and rate limit; email verification success and failure; reset request and completion; TOTP enrolment, enablement, failure and replay; recovery code use and failure; code regeneration; session creation, rotation and revocation; invitation creation, acceptance and revocation; authorization denial; user or membership suspension and revocation; and role changes.

Events are append only. They contain controlled codes, identifiers, request id, time, and keyed hashes of normalized IP and user agent. They never contain credentials, secrets, codes, raw IP, raw user agent, or email link query strings.

## Database design

New schemas use explicit collection names, `strict: "throw"`, timestamps where useful, `schemaVersion`, named indexes, and `autoCreate: false`. Production uses SPEC 0002 index deployment. TTL cleanup is eventual, so reads also check `expiresAt`.

### Existing `users`

| Field | Type and authentication rule |
|---|---|
| `_id` | Existing ObjectId identity |
| `displayName` | Existing required string |
| `emailNormalized` | Existing nullable string and global login identity; required for users in this release |
| `phoneE164` | Existing nullable string, not a login identity in this release |
| `passwordHash` | Existing nullable selected out Argon2id string; required after invitation acceptance |
| `status` | Existing `ACTIVE`, `SUSPENDED`, or `DEACTIVATED` enum |
| `emailVerifiedAt`, `lastLoginAt` | Existing nullable UTC Dates |
| `createdAt`, `updatedAt`, `schemaVersion` | Existing metadata |

Keep unique partial `user_email_unique`, unique partial `user_phone_unique`, and `user_status_created_at`. Do not add a credential user collection.

### Existing `memberships`

| Field | Type and authentication rule |
|---|---|
| `_id`, `businessId`, `userId` | ObjectIds; membership relates one global user to one business |
| `roles` | Required unique enum array |
| `status` | `INVITED`, `ACTIVE`, `SUSPENDED`, or `REVOKED` enum |
| `staffProfileId`, `invitedByUserId` | Nullable ObjectIds |
| `activatedAt`, `revokedAt` | Nullable UTC Dates |
| `history` | Existing append only authorization event array |
| `createdAt`, `updatedAt`, `schemaVersion` | Existing metadata |

Keep unique `{ businessId, userId }`, business status and roles lookup, and partial unique business staff indexes. Invitations reference memberships and never replace membership state or history.

### Token issuance and reissue

Persist `usedAt: null` and `revokedAt: null` on new verification and reset records. The unique partial indexes below treat rows with both values null as occupying the active slot, even after their expiry time. In the issuance transaction, replace the selector, verifier hash, and expiry on the active row or insert if the slot is empty. This invalidates the previous credential without removing and reinserting the same unique key. Consumption must match the presented selector and verifier as well as the current active dates so it cannot consume a replacement. When concurrent inserts contend on the same slot, an attempt that loses to a duplicate key rolls back and sends no email. Public verification resend and forgot password requests retain their generic `202` responses. Transaction retries follow SPEC 0002.

For invitations, the pending unique index owns the slot for `(businessId, membershipId)`. In one transaction retire the prior invitation where present, invalidate its unused email proofs and outstanding onboarding challenges, and issue a new invitation ID and credential. Failure rolls back the replacement. Unexpired pending invitations use the resend route. An accepted invitation remains eligible for onboarding until its deadline. An expired, incomplete acceptance can be followed by a new pending invitation for the same invited membership. Send email only after issuance commits.

### New collection contracts

| Collection | Fields, types, relationships, and security | Indexes, uniqueness, and expiry |
|---|---|---|
| `authSessions` | Required ObjectIds `businessId`, `membershipId`, `userId`; required strings `selector`; selected out 32 byte binary `verifierHash`; enum array `authenticationMethods`; nullable Dates `mfaVerifiedAt`, `reauthenticatedAt`, `revokedAt`; required Dates `lastSeenAt`, `idleExpiresAt`, `absoluteExpiresAt`; nullable string reason and ObjectId replacement; timestamps and integer version. References one user, membership, and business. | Unique `{ selector: 1 }`; `{ businessId: 1, userId: 1, revokedAt: 1, absoluteExpiresAt: 1 }`; `{ businessId: 1, membershipId: 1, revokedAt: 1 }`; TTL `{ absoluteExpiresAt: 1 }` with zero seconds. Reads also enforce idle expiry. |
| `emailVerificationTokens` | Required ObjectId `userId`; required ObjectIds `businessId`, `membershipId`, `invitationId` for invitation verification; required string selector, normalized email snapshot and purpose enum; selected out 32 byte verifier hash; required Date `expiresAt`; nullable Dates `usedAt`, `revokedAt`; timestamps and version. All invitation references must agree with the user and email snapshot. | Unique selector; partial unique `auth_verify_invitation_active_unique` on `{ businessId: 1, invitationId: 1 }` where `purpose` equals `INVITATION_ACCEPTANCE` and `usedAt` and `revokedAt` equal null; TTL on `expiresAt`. |
| `passwordResetTokens` | Required ObjectId `userId`; required string selector; selected out 32 byte verifier hash; required Date `expiresAt`; nullable Dates `usedAt`, `revokedAt`; timestamps and version. References one user. | Unique selector; partial unique `auth_reset_user_active_unique` on `{ userId: 1 }` where `usedAt` and `revokedAt` equal null. The service sets `expiresAt` to 30 minutes after issuance. TTL uses `expireAfterSeconds: 0`. |
| `authInvitations` | Required ObjectIds `businessId`, `membershipId`, `userId`, `invitedByUserId`; required email and display strings; unique role enum array; string selector; selected out verifier hash; status enum; required expiry Date; nullable accepted and revoked Dates plus revoker ObjectId; timestamps and version. References one business membership and its user. | Unique `{ businessId: 1, selector: 1 }`; partial unique `{ businessId: 1, membershipId: 1 }` where status is `PENDING`; `{ businessId: 1, emailNormalizedSnapshot: 1, status: 1 }`; TTL on seven day `expiresAt`. |
| `totpCredentials` | Required ObjectId `userId`; status enum; selected out binary ciphertext, IV and authentication tag; required key id string; fixed algorithm string `SHA1`, integer digits `6`, integer period `30`; nullable integer `lastAcceptedStep`; integer failure count; nullable Date block time and lifecycle Dates; nullable replacement ObjectId; timestamps and version. References one user. | Separate partial unique `{ userId: 1 }` indexes for `PENDING` and `ACTIVE`; `{ userId: 1, createdAt: -1 }`. No TTL. Revoked records retain security history. |
| `totpRecoveryCodes` | Required ObjectIds `userId`, `totpCredentialId`, `setId`; selected out Argon2id string `codeHash`; status enum; nullable used and revoked Dates; timestamps and version. References one user and TOTP credential. | `{ userId: 1, setId: 1, status: 1 }`; `{ totpCredentialId: 1, status: 1 }`. No plaintext or hash lookup index and no TTL. At most ten active records per set by service invariant. |
| `authChallenges` | Nullable ObjectIds `businessId`, `membershipId`, `userId` before password proof and required after proof; required type enum and selector string; selected out verifier hash; nullable password proof Date; integer attempt and maximum counts; required expiry Date; nullable consumed and revoked Dates; timestamps and version. | Unique selector; `{ userId: 1, type: 1, consumedAt: 1, revokedAt: 1 }`; TTL on five minute `expiresAt`. |
| `authRateLimits` | Required 32 byte HMAC `keyHash`, registered policy and bucket identifier `purpose`, Date `windowStartedAt`, Date `expiresAt`, nonnegative integer `count`, timestamps and schema version. No raw IP address, email, user agent, cookie, or credential. | Unique `auth_rate_limit_window_unique` on `{ purpose: 1, keyHash: 1, windowStartedAt: 1 }`. TTL `auth_rate_limit_expiry_ttl` on `{ expiresAt: 1 }` with `expireAfterSeconds: 0`. |
| `authSecurityEvents` | Nullable ObjectIds for business, membership, actor user, target user, and session; required controlled strings for event, outcome, reason and severity; request id string; nullable 32 byte IP and user agent HMAC values; required occurrence and expiry Dates; optional allowlisted scalar metadata; integer version. References context records without granting access. | `{ businessId: 1, occurredAt: -1 }`; `{ targetUserId: 1, occurredAt: -1 }`; `{ eventType: 1, occurredAt: -1 }`; TTL on `expiresAt`. No update path and no application delete path. |

New security events calculate expiry from `AUTH_AUDIT_RETENTION_DAYS`. The initial development default is 180 days.

Invitation role snapshots cannot contain `OWNER` or `CUSTOMER`. TOTP encryption keys never enter MongoDB. Recovery hashes have independent salts. App code never updates or deletes security events; TTL retention is the normal deletion path.

`authChallenges` includes `TOTP_REPLACEMENT` in its type enum. This type requires `replacesTotpCredentialId`, an ObjectId of the active credential at recovery code consumption. A pending replacement credential stores `enrolmentChallengeId`, the ObjectId of its owning challenge.

`authSessions` and password proven `authChallenges` store nullable ObjectId `membershipHistoryEventId`, copied from the membership history as described in the session lifecycle. The existing membership schema and indexes provide the history source.

Invitation onboarding challenges also require the exact `onboardingInvitationId` as a nullable ObjectId field on `authChallenges`. Non-invitation challenges keep it null or absent. Recheck the exact invitation's email, expiry, revocation and business association and consume the challenge in the same transaction as activation. This field has no new index or backfill.

Global password revocation uses `auth_session_user_revocation` on `{ userId: 1, revokedAt: 1 }`. Include `passwordProofFingerprint` as a selected out 32 byte binary field on password proven `authChallenges`; leave it null before password proof. Use it only for equality checks inside the credential service and exclude it from events and response projections.

`authInvitations.emailVerifiedAt` and `authInvitations.onboardingCompletedAt` are nullable UTC Dates. Set them only in the verification and activation transactions respectively. Completed invitations cannot authorize another activation.

An `OWNER_BOOTSTRAP` verification token has required `businessId` and `membershipId` and a null `invitationId`. It expires 24 hours after issuance. Enforce one active slot with partial unique `auth_verify_owner_active_unique` on `{ businessId: 1, membershipId: 1 }` where `purpose` equals `OWNER_BOOTSTRAP` and `usedAt` and `revokedAt` equal null. Consume it and set `users.emailVerifiedAt` atomically after verifying the email snapshot and current owner eligibility.

## State transitions

| Record | Allowed transitions |
|---|---|
| Invitation | `PENDING` to `ACCEPTED`, `REVOKED`, or `EXPIRED`. Enforce expiry from the timestamp before cleanup or status updates. |
| Membership onboarding | `INVITED` to `ACTIVE` after invitation-bound verification, password proof, applicable TOTP proof, and the required staff profile link |
| TOTP credential | `PENDING` to `ACTIVE` or `REVOKED`; `ACTIVE` to `REVOKED` |
| Recovery code | `ACTIVE` to `USED` or `REVOKED` |
| Challenge, session, or one time token | Active to consumed, revoked, or derived expired |

Terminal state never returns to active. Replacement creates a new record.

## API contracts

All routes use `/api/v1`. Errors use `{ statusCode, code, message, requestId }`.

Reject unknown DTO fields, unbounded input, and malformed ObjectIds before querying MongoDB. Limit auth JSON bodies to 8 KiB, email to 254 characters, display name to 120 characters, and opaque credentials to their exact encoded format. Validate TOTP codes as strings of six ASCII digits, preserving leading zeroes. For eligible and ineligible requests, verification resend returns `202 { message: "If verification is available, you will receive an email." }`. Forgot password returns `202 { message: "If password reset is available, you will receive an email." }`. Mail sends after the response path has committed the token and does not determine the public result.

### Authentication and sessions

| Method and route | Request | Success | Key errors |
|---|---|---|---|
| `POST /auth/csrf` | `{}`, approved origin | `200 { csrfToken, expiresAt }`, sets pre authentication challenge cookie | `403 CSRF_INVALID`, `429 AUTH_RATE_LIMITED` |
| `GET /auth/csrf` | Valid session or challenge cookie | `200 { csrfToken, expiresAt }`, read only | `401 AUTHENTICATION_REQUIRED` |
| `POST /auth/login` | `{ email, password }`, CSRF | `202` with next factor, challenge expiry, and the new challenge `csrfToken`, or `200` with user, membership, session `csrfToken`, and expiry | `401 INVALID_CREDENTIALS`, `403 ACCOUNT_INACTIVE`, `403 EMAIL_VERIFICATION_REQUIRED`, `403 MEMBERSHIP_INACTIVE`, `403 STAFF_PROFILE_REQUIRED`, `429` |
| `POST /auth/2fa/verify` | `{ code }`, challenge and CSRF | `200` with user, membership, CSRF and expiry | `401 INVALID_SECOND_FACTOR`, `409 TOTP_REPLAYED`, `429` |
| `POST /auth/logout` | Session and CSRF | `204`, clears cookies | `403 CSRF_INVALID` |
| `GET /auth/me` | Session | `200 { user, currentMembership, activeMemberships, session }` | `401 AUTHENTICATION_REQUIRED` |
| `GET /auth/sessions` | Session, optional cursor and limit | `200 { items, currentSessionId, nextCursor }` | `400 INVALID_CURSOR`, `401 AUTHENTICATION_REQUIRED` |
| `DELETE /auth/sessions/:sessionId` | Session and CSRF | `204` | `403`, `404 SESSION_NOT_FOUND` |
| `POST /auth/reauthenticate` | `{ password, code? }`, session and CSRF. Require `code` for a mandatory role or an active enrolled factor. Password proof is sufficient for a receptionist with neither condition. | `200 { reauthenticatedAt, validUntil, csrfToken }`, rotates session | `401 REAUTHENTICATION_FAILED`, `429` |

Use these allowlisted response fields. Serialize IDs as lowercase ObjectId strings and dates as UTC ISO 8601 strings. A public session ID is `authSessions._id`.

| Projection | Fields and source |
|---|---|
| `user` | `id`, `displayName`, `email`, `emailVerifiedAt` from the authenticated user |
| `membership` | `id`, `businessId`, `businessName`, `businessSlug`, `roles`, `status` from the membership and business |
| `session` | `id`, `createdAt`, `lastSeenAt`, `expiresAt` from the session. `expiresAt` is the earlier of the idle and absolute deadlines. |
| `invitation` | `id`, `membershipId`, `email`, `displayName`, `roles`, `status`, `expiresAt` from the scoped invitation and its snapshots. Derive `EXPIRED` from the timestamp for a pending invitation past its deadline. |

Full authentication returns `200 { user, currentMembership, session, csrfToken }`. Login challenge responses return `202 { next, challengeExpiresAt, csrfToken }` with `next` set to `VERIFY_TOTP` or `ENROL_TOTP`. Enrolment confirmation that creates a full session returns those same full authentication fields plus `recoveryCodes` and `remainingCodeCount`, the number of active codes in the new set. Regeneration returns `{ recoveryCodes, remainingCodeCount }`.

`activeMemberships` contains `membership` projections for the current user in active businesses. The session remains bound to `currentMembership`. Session inventory returns `{ items, currentSessionId, nextCursor }` for the same user and current business and includes only live sessions. Invitation inventory returns `{ items, nextCursor }` for the current business, filtered by the actor's invitation permissions. Both lists accept `cursor?` and `limit?`, default to 25, cap at 100, and sort by `createdAt` descending then `_id` descending. Creation and resend return the invitation projection.

### Verification and password recovery

| Method and route | Request | Success | Key errors |
|---|---|---|---|
| `POST /auth/email-verification/resend` | `{ email }` | Generic `202` | `429` |
| `POST /auth/email-verification/confirm` | `{ token }` | `204` | `400 INVALID_OR_EXPIRED_TOKEN`, `429` |
| `POST /auth/forgot-password` | `{ email }` | Generic `202` | `429` |
| `POST /auth/reset-password/verify` | `{ token }` | `204`, proof unchanged | `400 INVALID_OR_EXPIRED_TOKEN`, `429` |
| `POST /auth/reset-password` | `{ token, newPassword }` | `204` | `400 INVALID_OR_EXPIRED_TOKEN`, `422 PASSWORD_POLICY_FAILED`, `429` |
| `POST /auth/change-password` | `{ currentPassword, newPassword, code? }`, full session and CSRF. Require `code` as described above. | `204`, clears session and challenge cookies | `401 AUTHENTICATION_REQUIRED` for an invalid session; `401 REAUTHENTICATION_FAILED` for invalid proof; `403 CSRF_INVALID`; `422 PASSWORD_POLICY_FAILED` for policy or reuse; `429 AUTH_RATE_LIMITED` |

Password policy for password establishment and changes in this build: 12 through 128 Unicode code points, no control characters or ill-formed Unicode, spaces and symbols allowed, and no composition rules. Preserve the password as submitted for hashing. Allow paste and password managers. Validation is local and requires no breach lookup or dataset. Argon2id parameters must meet the current OWASP baseline and be benchmarked on the deployment target.

### TOTP and recovery

| Method and route | Request | Success | Key errors |
|---|---|---|---|
| `POST /auth/2fa/enrolment` | Onboarding or replacement challenge, or recent reauth, plus CSRF | `200 { otpauthUri, manualKey, expiresAt }` | `403 REAUTHENTICATION_REQUIRED`, `409 TOTP_ALREADY_ACTIVE` outside authorized replacement |
| `POST /auth/2fa/enrolment/confirm` | `{ code }`, challenge and CSRF | `200 { recoveryCodes, remainingCodeCount, csrfToken }` | `401 INVALID_SECOND_FACTOR`, `409 TOTP_REPLAYED`, `429` |
| `POST /auth/2fa/recovery` | `{ recoveryCode }`, password proven second factor challenge and CSRF | `202 { next: "REPLACE_TOTP", challengeExpiresAt, csrfToken }`, sets replacement challenge cookie | `401 INVALID_RECOVERY_CODE`, `429` |
| `POST /auth/2fa/recovery-codes/regenerate` | Recent password and TOTP reauth and CSRF | `200 { recoveryCodes, remainingCodeCount }`, new codes once | `403 REAUTHENTICATION_REQUIRED`, `429` |
| `DELETE /auth/2fa` | Recent reauth and CSRF | `204` only without active mandatory role | `403 TOTP_REQUIRED_FOR_ROLE`, `403 REAUTHENTICATION_REQUIRED` |

### Invitations and administrative revocation

| Method and route | Request | Success | Key errors |
|---|---|---|---|
| `POST /business/memberships/invitations` | `{ email, displayName, roles }` | `201` safe invitation DTO | `403`, `409 MEMBERSHIP_ALREADY_EXISTS`, `422 INVITATION_ROLE_NOT_ALLOWED`, `429` |
| `GET /business/memberships/invitations` | Cursor and bounded limit | `200 { items, nextCursor }` | `403`, `400 INVALID_CURSOR` |
| `POST /business/memberships/invitations/:id/resend` | CSRF | `200` replacement invitation projection with a new ID and expiry | `403`, `404`, `409 INVITATION_NOT_PENDING`, `429` |
| `DELETE /business/memberships/invitations/:id` | CSRF | `204` | `403`, `404`, `409 INVITATION_NOT_PENDING` |
| `POST /auth/invitations/accept` | `{ token, displayName, password }`, pre auth CSRF | `202 { next: "VERIFY_EMAIL" }` | `400 INVALID_OR_EXPIRED_TOKEN`, `409 INVITATION_NOT_PENDING`, `422` |
| `DELETE /admin/sessions/:sessionId` | Recent reauth and CSRF | `204` | `403`, `404 SESSION_NOT_FOUND` |
| `DELETE /admin/memberships/:membershipId/sessions` | Recent reauth and CSRF | `204` | `403`, `404 MEMBERSHIP_NOT_FOUND` |

## Authorization matrix

| Action | OWNER | MANAGER | STAFF |
|---|---|---|---|
| Protected administration | Verified email and TOTP | Verified email and TOTP | Verified email and TOTP, own resources only |
| Private business settings | Read and update | Read and permitted update | No |
| Critical security or ownership settings | Yes with recent reauth | No | No |
| Invite `MANAGER` | Yes | No | No |
| Invite `RECEPTIONIST` or `STAFF` | Yes | Yes | No |
| Invite or grant `OWNER` | Not through invitations | No | No |
| Resend or revoke invitations | All allowed invitation roles | Roles manager may invite | No |
| Change owner role or status | Another active owner, last owner rule applies | No | No |
| Change manager role or status | Yes | No | No |
| Change staff or receptionist role or status | Yes | Only when the current and proposed roles are limited to `STAFF` and `RECEPTIONIST` | No |
| View and revoke own sessions | Yes | Yes | Yes |
| Revoke another user session | Business users, recent reauth | Same business memberships whose roles are limited to `STAFF` and `RECEPTIONIST`, recent reauth | No |
| Manage own password, TOTP, codes | Recent reauth | Recent reauth | Recent reauth |
| Disable TOTP while role requires it | No | No | No |
| Operational resources | Owning specs | Owning specs | Own appointments and schedule only |

Business isolation precedes the matrix. Nonactive membership or user status grants nothing. An owner cannot suspend or revoke their own owner membership. Another active owner must act and one active owner must remain.

A receptionist gains the operational permissions assigned by the owning specifications and can read their own account and manage their own sessions. The receptionist role alone grants no authority over invitations, memberships, other users' sessions, business security settings, or staff only resources. Adding `RECEPTIONIST` or `STAFF` to an owner or manager membership never makes that membership manageable by a manager. Check both the current target roles and the proposed roles inside the mutation transaction.

## Security requirements

### Passwords and secrets

1. Use Argon2id with a library generated unique salt. Benchmark and record parameters and verification time.
2. Upgrade weaker valid hashes after successful login.
3. Generate session, challenge, invitation, reset, and verification credentials as `<selector>.<verifier>` with independent 16 byte selectors and 32 byte verifiers from `crypto.randomBytes`. Encode both with unpadded base64url and reject noncanonical encodings. Persist selectors plus SHA 256 verifier hashes. Generate recovery codes from 16 independent random bytes per code and submit each as a canonical unpadded base64url string.
4. Compare verifier hashes and derived CSRF values in constant time after validating their shape.
5. Encrypt TOTP with AES 256 GCM and an environment keyring. Never reuse an IV with a key.
6. New secrets use the current key. Reencrypt retained key data on successful use or controlled migration.

### Cookies

Production uses `__Host-salon_session` and `__Host-salon_auth_challenge` with `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`, and bounded maximum age. Local HTTP uses nonprefixed names and may omit `Secure`.

### Rate limits

| Operation | Subject limit | Network limit | Window |
|---|---|---|---|
| Login | 5 attempts | 5 attempts | 60 seconds |
| Registration (policy only) | 3 attempts | 3 attempts | 60 seconds |
| Password recovery | 3 attempts | 3 attempts | 15 minutes |
| Email verification resend | 3 attempts | 3 attempts | 15 minutes |
| TOTP verification | 5 attempts | 5 attempts | 60 seconds |
| Recovery-code verification | 5 attempts | 5 attempts | 60 seconds |
| Invitation creation | 10 attempts | 10 attempts | 60 minutes |
| CSRF bootstrap | No account identifier at bootstrap | 60 requests per IP prefix hash | 15 minutes |
| Password change | 5 attempts per user | 30 per IP prefix hash | 15 minutes |
| Reauthentication or authenticated factor maintenance | 5 attempts per user per operation | 30 per IP prefix hash per operation | 15 minutes |
| Reset or verification confirmation | 5 attempts per canonical selector | 30 per IP prefix hash per operation | 15 minutes |
| Invitation acceptance | 5 per invitation | 30 per IP prefix hash | 15 minutes |
| Invitation resend | 20 per actor and business | 60 per IP prefix hash | 60 minutes |

`RateLimitModule` validates configurable positive integer limits and window lengths at startup and binds named policies to endpoints. Use the table as the default. Register separate IP and subject budgets where both apply. Derive authenticated subjects from trusted identity and pre-authentication subjects from validated input or challenge context. HMAC normalized keys with separate namespaces per policy and dimension. Invalid or absent subjects use the network budget alone. Normalize IPv4 to `/24` and IPv6 to `/64` after converting mapped IPv6 to IPv4. Trust the socket peer by default. When behind a proxy, configure explicit ingress IPs or CIDRs and have ingress sanitize forwarded headers. Never enable blanket proxy trust. [Express proxy configuration](https://expressjs.com/en/guide/behind-proxies/)

Use server UTC fixed windows. Derive the bucket start from the configured duration and set `expiresAt` to the window end. Enforce that boundary in the store operation and select a fresh bucket at rollover. TTL deletion is eventual housekeeping and never determines whether a request can proceed. A policy change that alters the window definition uses a coordinated rollout and a distinct policy identifier for the new definition. [MongoDB TTL indexes](https://www.mongodb.com/docs/manual/core/index-ttl/)

The storage interface exposes atomic bucket admission. MongoDB implements admission by inserting the first admitted counter under the unique index or conditionally incrementing the matching unexpired bucket only while `count < limit`. If a concurrent insert wins, retry the conditional admission against its row. A saturated bucket denies admission. The module checks the network bucket first and performs expensive credential work only after all applicable buckets admit the request. A denied subject check can leave the network charge in place. Storage failures return `503 AUTH_DEPENDENCY_UNAVAILABLE` on rate limited authentication endpoints. [MongoDB atomic writes](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/)

The seven Phase 1 defaults count all admitted attempts, including successful and in-flight attempts. This follows the Phase 1 approval and supersedes the earlier login failure refund proposal. IP and account limits can be overridden independently through `AUTH_RATE_LIMIT_POLICIES_JSON`. Other rows are design targets for later endpoints.

On rejection, return `429 AUTH_RATE_LIMITED` with `Retry-After` equal to the ceiling of the seconds until the blocking window ends, with a minimum of one second. If multiple blocking windows are known, use the latest deadline. Keep the response independent of the bucket or account identity. Authentication code depends on the limiter service and never on the MongoDB model. A future Redis adapter must pass the same storage contract tests, including concurrency and expiry.

### Fixation, replay, and recovery

1. A pre authentication challenge never becomes a session.
2. Full authentication always creates a new selector and verifier.
3. Rotation revokes old state before returning new state.
4. TOTP steps and all one time credentials use atomic active and unexpired conditions.
5. Password loss uses verified email reset and still requires TOTP.
6. Authenticator loss uses one recovery code and sends notice.
7. Complete loss has no automatic bypass until an operator identity proof procedure is approved.

## Value sourcing

| Action | Value | Source |
|---|---|---|
| Login identity | `userId` | Existing unique normalized email index |
| Business | `businessId` | Server only default slug and business index |
| Permission | Membership, roles, status | Live scoped membership |
| TOTP requirement | Required or not | Live roles and mandatory role set |
| TOTP label | Issuer and account | Business public name and verified email |
| Session expiry | Idle and absolute times | Server time plus configured defaults |
| Protected scope | Trusted business context | Verified session plus live membership |
| Auth email | Recipient and link | Invitation or verification uses the corresponding normalized email snapshot. Reset and security notices use the verified current email. Links use the configured frontend URL and the newly issued one-time token. |
| Network evidence | Keyed hashes | Normalized request data plus audit HMAC key |

## Key invariants

1. No full administrative session exists before every required factor succeeds.
2. No raw password, verifier, one time token, recovery code, or TOTP secret persists.
3. One user has at most one active TOTP credential.
4. Each step, code, token, invitation, and challenge can succeed once.
5. Every protected request uses live user, business, membership, and role state.
6. No client value grants business scope.
7. Invitations never grant owner.
8. A mandatory role cannot use administration without active TOTP.
9. SPEC 0003 last owner protection remains authoritative.
10. Security events are append only and secret free.

## Configuration required

| Variable | Purpose |
|---|---|
| `AUTH_SESSION_IDLE_MINUTES` | Default 30 minute idle expiry |
| `AUTH_SESSION_ABSOLUTE_HOURS` | Default 12 hour maximum age |
| `AUTH_TOTP_CURRENT_KID` | Current TOTP encryption key id |
| `AUTH_TOTP_KEYS_JSON` | AES 256 GCM keyring |
| `AUTH_CSRF_HMAC_KEY` | Dedicated 32 byte HMAC key for derived CSRF tokens. Replacing it invalidates existing CSRF values, which clients can retrieve again. |
| `AUTH_RATE_LIMIT_HMAC_KEY` | Rate limit subject and network hashes |
| `TRUSTED_PROXY_CIDRS` | Optional validated list of trusted ingress addresses or CIDRs. Empty means use the direct socket peer. |
| `AUTH_AUDIT_HMAC_KEY` | Separate audit metadata hashes |
| `AUTH_PUBLIC_FRONTEND_URL` | Allowlisted email link base |
| `AUTH_EMAIL_FROM` | Verified sender for the production mail adapter |

Validate secrets at startup, redact them from logs, and put placeholders only in `.env.example`.

## Failure and consistency rules

1. MongoDB is required for auth decisions. Failure returns `503 AUTH_DEPENDENCY_UNAVAILABLE`; no stale fallback exists.
2. Email sends after token transaction commit. Failure leaves a valid token and records delivery failure. Resend rotates it.
3. Invitation creation and acceptance, membership activation, password reset, session rotation, and privilege changes use transactions when multiple collections change.
4. Duplicate key and transient retry rules follow SPEC 0002. Credential, policy, and rate limit failures are not retried.
5. Concurrent consumption uses conditional updates inside transactions.
6. Authorization reads use current primary state, never a lagging secondary.

## Verification plan

Codex owns these checks during implementation. The final report records commands, authorized targets, and actual results. The developer does not manually run them.

### Automated coverage

1. Unit tests cover password policy and dummy work, token hashing, encryption and key rotation, TOTP windows and replay conditions, recovery code lifecycle, session expiry and rotation, cookies, CSRF, every matrix cell, rate limits, and event redaction. Covers **AC-1** through **AC-14** and **AC-16**.
2. Supertest covers invitation through session and logout; TOTP and recovery; enumeration safe reset and verification; password change with and without required TOTP; CSRF failures; inactive states; cross business identifiers; role denial; and session revocation. Covers **AC-1** through **AC-14**.
3. MongoDB integration tests run simultaneous TOTP, recovery, invitation, and reset consumption; atomic password reset revocation; concurrent membership suspension and protected access; last owner protection; and exact index definitions. Covers **AC-2**, **AC-4**, **AC-6**, **AC-8**, **AC-10**, **AC-11**, **AC-15**, **AC-16**.
4. MongoDB integration tests race reset issuance and invitation verification resend, then assert at most one active row per slot and no mail for a rolled back attempt. Test reissue while expired invitation and token rows are still present, and reject their credentials. Covers **AC-2**, **AC-3**, **AC-8**, **AC-15**.
5. Security tests prove fixation prevention, comparable enumeration behavior, production cookies, secret redaction, cross tenant denial, replay denial, and brute force limits. Covers **AC-7**, **AC-9**, **AC-12**, **AC-13**, **AC-14**.
6. Race password change against login, challenge completion, and session rotation. Assert that old password proof cannot issue a usable credential after the change commits. Verify that other business sessions for the same user and previously issued reset tokens fail, while a fresh login with the new password succeeds after any required TOTP. Covers **AC-7**, **AC-8**, **AC-15**.

Phase 2 live tests use an explicitly authorized, pre-migrated `salon_test_<runid>` database with transaction support. The suites reject a development target, verify the expected indexes and migration records, and clean up only their own fixtures.

### Commands Codex will run during implementation

| Command | Expected result |
|---|---|
| `npm run test --workspace=salon-api -- --runInBand` | Backend unit suites pass |
| `npm run test:e2e --workspace=salon-api -- --runInBand` | Offline HTTP suites pass |
| `npm run typecheck` | Workspace type checks pass |
| `npm run lint` | Workspace lint passes without unintended changes |
| `npm run build` | Frontend and backend builds pass |
| `npm run test:e2e --workspace=salon-api -- --runInBand --runTestsByPath test/auth-persistence.e2e-spec.ts` | Run the SPEC 0004 live suite with `AUTH_PERSISTENCE_TEST_MONGODB_URI` set to the dedicated, authorized target. Transactions, concurrency, expiry enforcement, exact TTL index definitions, and repeatable index deployment pass. |

The Phase 2 report gives the live command for both retaining suites. A required run fails without a dedicated URI and an exact expected disposable database name. The suites prove an insert and abort before fixtures. Use the shared safeguards in the [database verification runbook](../database-verification.md).

Manual browser checks may supplement but never replace automated evidence.

## Critical test scenarios

1. Provision the first owner through SPEC 0003. Check that the owner cannot access administration before email verification and TOTP, then have that owner invite a manager. Drive the manager through acceptance, invitation-bound verification, TOTP, code issuance, protected access, and logout. This verifies **AC-1**, **AC-3**, **AC-5**, **AC-7**, **AC-16**.
2. Concurrent reuse of one TOTP step and one recovery code yields one success each. Recovery yields only a replacement challenge. It cannot reach `/auth/me` or administrative routes. Successful confirmation creates one session, revokes prior sessions and remaining old codes, and issues a fresh code set. This verifies **AC-4**, **AC-6**, **AC-7**, **AC-10**.
3. A session and incomplete challenge fail after a role or status change, including when issuance overlaps the change. A fresh login enforces the new role's TOTP requirement. A manager cannot manage a mixed role target that includes an owner or manager, and a valid session cannot read a foreign business resource. This verifies **AC-7**, **AC-10**, **AC-11**.
4. CSRF bootstrap uses POST. Reload and two tabs retrieve the same token without writes. Challenge and session rotation reject old tokens. Missing CSRF, wrong origin, enumeration, and abuse return safe responses, verifying **AC-9**, **AC-12**, **AC-13**, **AC-14**.

## Build plan

No project delivery approach is recorded. Implementation should use end to end tracer slices.

1. Add approved dependencies, configuration, crypto adapters, error mapping, the reusable rate limiter with its MongoDB storage adapter, and one controlled auth migration, satisfying **AC-2**, **AC-12**, **AC-15**, **AC-16**.
2. Build pre auth CSRF, password verification, challenges, TOTP login, sessions, `/auth/me`, logout, and live membership guards, satisfying **AC-1**, **AC-4**, **AC-7**, **AC-9**, **AC-10**.
3. Add controlled first-owner onboarding, invitation, acceptance, verification, TOTP enrolment, membership activation, and recovery codes, satisfying **AC-1**, **AC-3**, **AC-5**, **AC-6**, **AC-11**, **AC-16**.
4. Add password recovery and signed-in password change with atomic revocation and notices, satisfying **AC-8**, **AC-13**, **AC-14**.
5. Add session inventory, revocation, recent reauthentication, factor replacement, and code regeneration, satisfying **AC-6**, **AC-7**, **AC-11**.
6. Verify endpoint policy wiring and complete event coverage, satisfying **AC-12**, **AC-13**, **AC-14**.
7. Complete policy, transaction, concurrency, index, type, lint, build, and authorized live checks, satisfying **AC-15**, **AC-16** and closing all prior evidence.

## Consequences

### Positive

1. Suspension, revocation, and role changes apply on the next request.
2. A read only database leak does not reveal reusable raw credentials.
3. Existing identity and membership models remain authoritative.
4. Security transitions have automated concurrency and authorization evidence.

### Negative and tradeoffs

1. Protected requests perform indexed session and authorization reads.
2. Mandatory TOTP adds onboarding and support burden.
3. MongoDB rate limits add write load and TTL monitoring.
4. The application still owns complex lifecycle orchestration.

### Neutral

1. Nine new auth collections require a controlled SPEC 0002 migration.
2. Production needs an approved email provider.
3. Future customer accounts can reuse services but require separate scope.

## Dependencies and unresolved decisions

1. The six backend dependencies and Phase 1 implementation were approved.
2. Resend is approved through the auth mail port. Sender domain, credentials and live delivery verification are production dependencies. Tests use a fake.
3. Emergency recovery after loss of password access, TOTP, and all codes needs an approved identity proof and operator process. No bypass may be invented.
4. Approved mandatory TOTP roles are `OWNER`, `MANAGER`, and `STAFF`. `RECEPTIONIST` stays password only unless a later decision expands policy.
5. Customer registration, lifetime, and TOTP policy are outside scope.
6. The design uses 180 days as the proposed security event retention for implementation and testing. Confirm the production retention policy through legal or operational review before release.

## References

### Project sources

1. `AGENTS.md`
2. `docs/architecture/security.md`
3. `docs/architecture/database-design.md`
4. `docs/architecture/api-contracts.md`
5. SPEC 0002 and SPEC 0003
6. Existing user, membership, ownership, transaction, and index code under `backend/src/`

### Standards

1. OWASP Authentication, Password Storage, Session Management, CSRF Prevention, Forgot Password, and Multifactor Authentication guidance.
2. RFC 6238 TOTP requirements.
3. NIST SP 800 63B authenticator and recovery guidance.

### Links

1. OWASP Authentication: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
2. OWASP Password Storage: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
3. OWASP Session Management: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
4. OWASP CSRF Prevention: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
5. OWASP Forgot Password: https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html
6. OWASP Multifactor Authentication: https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html
7. RFC 6238: https://www.rfc-editor.org/info/rfc6238
8. NIST SP 800 63B: https://pages.nist.gov/800-63-4/sp800-63b.html
