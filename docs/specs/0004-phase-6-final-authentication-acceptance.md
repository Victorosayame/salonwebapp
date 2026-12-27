# SPEC 0004 Phase 6: Final authentication acceptance

**Date:** 2026-12-08

**Status:** Frontend integration and development acceptance complete. Production release gates remain open.

**Parent:** [SPEC 0004](0004-authentication-authorisation.md)

**Verification:** [Phase 6 readiness and acceptance](../verification/spec-0004-phase-6-readiness.md), [implementation evidence](../verification/spec-0004-phase-6-implementation.md) and [final development acceptance](../verification/spec-0004-final-acceptance.md)

## Summary

Connect the Next.js client to the existing owner and staff authentication contracts and verify each supported journey in a browser. Preserve global identities, business-scoped authorization, and the existing credential and data model. Customer booking remains public. Customer accounts and customer-only sign-in are deferred to a separate approved account contract.

## Repository audit

| Area | Implemented backend and prior evidence | Frontend or acceptance gap |
|---|---|---|
| Foundation and login | Argon2id, server-side opaque cookies, pre-authentication CSRF, MongoDB throttling, email and account checks, default business resolution and initial full-session issuance. [Phase 1 report](../verification/spec-0004-phase-1.md), [Phase 2 report](../verification/spec-0004-phase-2.md) | `frontend/app/page.tsx` is the Next.js starter. There are no auth routes, browser API client, auth provider, protected layout, login feedback or browser auth suite. |
| Authoritative role policy | The sign-in policy in `auth.service.ts` admits `OWNER`, `MANAGER`, `STAFF` and `RECEPTIONIST`, subject to account, membership and factor checks. It rejects customer-only membership. Staff need linked profile state, and the lifecycle path refuses staff activation until SPEC 0005 supplies the boundary. | Integrate the eligible administrative paths. Verify customer-only denial and keep guest booking free of sign-in requirements. Production `STAFF` activation requires the real profile lifecycle. |
| Onboarding and verification | Protected CLI first-owner provisioning. Scoped invite list/create/reissue/revoke and fragment mail links. Acceptance retains `INVITED` until the eligible completion path. Verification consumes the exact proof with the expected email snapshot. [Phase 3 specification](0004-phase-3-owner-and-invitations.md), [Phase 3 report](../verification/spec-0004-phase-3-implementation.md) | Owner verification and first login, invite management, invitation acceptance and email link handling need browser screens. A pending invite grants no protected access. |
| Password recovery and change | Generic admitted forgot response, fragment reset link, read-only token verification, transactional reset/change and global revocation. Password change requires current password and applicable fresh TOTP and clears both cookie names. [Phase 4 specification](0004-phase-4-password-recovery-and-changes.md), [Phase 4 report](../verification/spec-0004-phase-4-implementation.md) | Build recovery, explicit reset, change and sign-in re-entry. No independent CSRF cookie exists. |
| Factor lifecycle | Login uses `ENROL_TOTP` or `VERIFY_TOTP` as applicable. A global active factor applies to eligible memberships. Single-use recovery exchanges password proof for a restricted five-minute replacement challenge. Replacement checks fresh TOTP, promotes the new factor, retires prior proof and revokes sessions globally. Codes are individually hashed, and regeneration with fresh proof issues a new set. [Phase 5 specification](0004-phase-5-authenticator-and-sessions.md), [Phase 5 report](../verification/spec-0004-phase-5-implementation.md) | Initial and replacement setup, TOTP entry, recovery-code use and one-time display, regeneration and reload flows are missing. |
| Session administration and notices | `/auth/me`, scoped inventory, reauthentication, self/admin revocation and logout. Lifecycle changes revoke scoped or global authority. Security events commit with effective mutations where specified, and notice attempts follow commit behind the mail port. [Phase 5 release closure](../verification/spec-0004-phase-5-release-closure.md) | Add inventory, protected actions and stale-tab recovery. Admin API offers targeted revocation, with no cross-user session inventory in Phase 5. Browser verification, live delivery, retention signoff and rollout evidence remain open. |

The parent API tables and [foundation readiness](../verification/spec-0004-readiness.md) include historical or future entries. Use the implemented route definitions and the approved phase contracts for observable shapes. In particular, initial and replacement enrolment share the password-proven challenge endpoints. Signed-in optional enrolment, routine replacement, disablement, complete factor-loss support, tenant switching and customer registration remain outside this proposal.

## Requirements

| ID | Acceptance criterion |
|---|---|
| P6-01 | Eligible owners and staff sign in to the configured business under the existing role, account, membership and factor rules. Invalid credentials remain generic. After password proof, restricted accounts receive the existing bounded account, verification, membership or staff-profile outcome. Synthetic staff fixtures can prove authentication. Production activation requires separate evidence from SPEC 0005. |
| P6-02 | The first owner follows protected provisioning, verified email and required TOTP. Authorized owners and managers manage eligible invitations. An invitee can accept, verify and complete only the permitted onboarding path, with no authority while pending. |
| P6-03 | Email invitation, verification and reset fragment visits and previews perform no proof mutation. An explicit submit handles valid, expired, revoked, stale and used proof. Verification resend and forgot responses remain generic. |
| P6-04 | Password reset verifies without consumption, resets atomically and invalidates every prior session. Signed-in password change uses current password and applicable fresh TOTP, clears local and cookie authority, and requires sign-in. |
| P6-05 | Browser TOTP enrolment and login use the exact restricted challenge, preserve leading zeroes, enforce retry/replay policy and provide accessible error and expired states. |
| P6-06 | Recovery-code redemption preserves prior factor until confirmed replacement, issues one new full session after commit and displays the new code set once. Regeneration uses recent password plus fresh TOTP and retires the old set. |
| P6-07 | Inventory shows safe paginated projections and the current session. Users revoke one or all other sessions in their business. Current-session revocation clears authority. Admin actions match the live role matrix and reauthentication requirement. |
| P6-08 | Two businesses prove target isolation, server-scoped authority, and the distinct global revocation effects for identity, password and factor changes. Customer-only identities continue to be denied. The public guest booking path carries no authentication requirement. Customer accounts and customer-only sign-in are outside Phase 6. |
| P6-09 | Logout, expiry, revocation, focus and tab changes handle stale authority without retrying a mutation automatically or extending idle expiry through background polling. |
| P6-10 | All cookie writes honor approved Origin and the exact CSRF credential class. Session, challenge, link proof and recovery codes stay out of persistent client storage, URL history after capture, analytics and evidence. |
| P6-11 | Security events and notices correlate with committed actions. Fake transport evidence proves success, failure and redaction in integration tests. Live mail evidence independently satisfies the production gate. |
| P6-12 | Regress Phases 1–5 including concurrency and rollback. Verify all 39 index definitions and both ledger checksums before and after any authorized retaining run. |
| P6-13 | Browser, live mail, retention and rollout have accountable closure evidence. An unavailable dependency keeps its gate open. |

## Decision and scope

Use one small client integration over the existing versioned API. The browser sends credentialed requests to a configured, trusted HTTPS API origin on the same site as the web origin. NestJS issues and reads the host-only cookies and remains authoritative for credential state, role and business. Do not add an authentication framework, session proxy, second token format or browser storage service. In a private browser test deployment, exercise production cookie flags with a same-site sibling API origin and the actual Origin/CSRF path.

Integrate owner and staff authentication through the existing API, including the eligible manager and receptionist paths already supported by policy. Preserve the backend authorization policy and the denial for `CUSTOMER`-only identities. A `CUSTOMER` role on a mixed membership confers no additional authority. Defer customer accounts and customer-only sign-in until a separate account contract is approved. Guest booking remains part of the public booking experience, and Phase 6 applies no sign-in requirement to that journey. [Product journeys](../product/user-journeys.md)

SPEC 0005 owns authoritative staff-profile linkage and production staff activation. Use an active synthetic staff membership with fixture linkage to verify the existing authentication behavior where appropriate. Label that evidence as synthetic staff authentication. The production activation gate requires the actual SPEC 0005 lifecycle, including evidence for absent, inactive and foreign links. Eligible owner, manager and receptionist flows can be verified independently. [SPEC 0005](0005-services-staff-schedules.md)

Use the existing Jest and Supertest stack for automated API regression. Pre-implementation inspection found no runnable Playwright setup. The user separately approved the test-only Playwright runner during implementation. Use the installed Microsoft Edge channel for local verification and an approved browser setup in CI. The browser gate remains open while required browser evidence is unavailable. [Browser tooling and commands](../verification/spec-0004-phase-6-readiness.md#browser-tooling-and-commands)

## Frontend integration

| Surface | Browser behavior and API source |
|---|---|
| `/login`, `/login/totp`, `/login/recovery-code` | Bootstrap via `POST /auth/csrf`. Submit login and handle `200` full session, `202` with `VERIFY_TOTP` or `ENROL_TOTP`, and the existing error codes. When a live factor prompts for proof, choose TOTP or one saved code. Route to the authenticated shell only after a full-session response or a successful `GET /auth/me`. |
| `/login/enrolment`, `/login/authenticator-replacement` | Fetch challenge CSRF explicitly if local proof is missing. Use the shared setup and confirmation routes. Render manual key and enrolment URI only in the restricted view. Confirm a fresh six-digit TOTP. After confirmation, show generated codes in component memory with explicit copy or local download once. Clear secrets on completion, refresh, route exit and logout. A lost replacement response leads to sign-in with the new factor and explicitly reauthenticated regeneration. |
| `/verify-email`, `/invitations/accept` | Use the literal paths emitted by the mail adapter. Capture a single bounded fragment token in client memory and remove the fragment with history replacement from a minimal page before activating analytics or third-party UI. GET, HEAD, prefetch and previews perform no mutation. Send a proof only on explicit confirmation or acceptance. For invitation acceptance, obtain pre-authentication CSRF, pass the invitation form, then show the verification step. Do not try to activate the membership in the client. |
| `/forgot-password`, `/reset-password` | Show the generic request response. Capture and clear the fragment using the same rule. Provide explicit proof verification and reset submission, with distinct expired/invalid and retry states. Successful reset returns to sign-in. Closing or refreshing a captured link may require reopening the original email. |
| Protected shell and `/dashboard/settings/security` | Resolve user, live membership and capabilities from `/auth/me`. Support change password, recovery-code regeneration and a sessions view. Require explicit confirmation and fresh proof when the API returns `REAUTHENTICATION_REQUIRED`. Start a new user action after successful reauth, using returned CSRF, rather than replaying a previously denied request. Revocation of the caller or password change clears local auth and navigates to sign-in. |
| `/dashboard/settings/invitations` | List, create, resend and revoke with server-issued IDs and the actor's scope. Replace the displayed ID and expiry after resend. Show pending staff dependency where applicable without promising activation. Show action availability for known roles and still handle server denial. |
| Admin session revocation | Offer individual or membership-wide revocation only from an authorized existing surface with a trusted in-scope ID. The Phase 5 routes accept an ID and do not provide a target discovery API. If a membership-management surface is unavailable, verify administrative revocation at HTTP level and keep corresponding browser evidence open until that surface exists or is separately scoped. Never expose session selectors or an ID-guessing workflow. |

### Browser state and boundaries

- Use a typed central fetch client with a configured public API base URL, `credentials: 'include'`, `cache: 'no-store'` and explicit cookie/CSRF authority per route. Ordinary structural components can render on the server. Auth forms and sensitive state live in client components. Protected routes begin in a neutral state and show protected data only after a positive API response. With API-host cookies, Next.js route rendering has no independent proof of API identity.
- Keep CSRF and form data in memory. `GET /auth/csrf?kind=challenge` selects challenge even when both cookies are present. Default GET retains server selection. An expired or wrong-kind challenge returns to an appropriate sign-in step. The current endpoint returns expiry and a token, so route state preserves the intended screen while the backend validates the actual challenge and makes the terminal decision. Route paths carry no credential.
- On `401` from a protected read or action, clear local authority and ask the user to sign in. On `CSRF_INVALID`, invalidate the stale CSRF state, check live authority and retrieve the correct token if still eligible. Require another explicit submission. On `429`, honor numeric `Retry-After`. On `503` or an uncertain response, show a retry action and re-read safe state before any user-confirmed retry. Avoid resubmitting a single-use proof after a lost response. Parse empty `204` without JSON.
- Tabs share browser cookies but retain their own in-memory CSRF and form state. Invalidate UI on explicit logout and on foreground/user-initiated checks, without periodic `/auth/me` polling. Use the returned expiry for an advisory countdown and let the server enforce idle/absolute expiry. For tab coordination, send fixed event names only. Never publish credentials, IDs or codes to browser channels. Accessibility checks cover focus, labels, live status, loading, denied, expiry, empty lists and retry states.
- Tenant scope comes from the server-configured business at login and exact live session membership after login. Show the current business from the response. Do not offer a business picker or send `businessId` as an authorization input. Two-browser tenant tests use separate configured API instances and controlled fixtures. Use dedicated hostnames or isolated browser contexts to preserve host-only cookie behavior.

## API and persistence

Phase 6 proposes client contract clarifications in the [API contracts](../architecture/api-contracts.md#phase-6-browser-integration-proposal). Preserve paths, request and response shapes, cookie attributes, Origin/CORS, tenant boundaries, limiters, notification adapter and transaction boundaries. A backend correction discovered during acceptance follows the owning phase contract. Customer capability is deferred. Any new admin target discovery requires separate contract review.

Use the existing collections, all 39 indexes and both ledger records. No migration, table, backfill or index addition is needed for the browser work. Runtime and integration tests must keep `autoIndex` and `autoCreate` disabled against the authorized retaining target, compare both ledger records and index definitions, and remove only run-owned fixtures. [Database safeguards](../database-verification.md)

## Build plan

1. Confirm the test environment, including available Playwright infrastructure and an approved browser. Record SPEC 0005 as the production staff activation dependency and retain the customer-only denial. Set up the central client, protected shell, deterministic fixtures and a first browser sign-in/logout slice. Prove cookie and Origin behavior before building remaining screens. Covers P6-01, P6-08, P6-09 and P6-10.
2. Connect owner verification, invitation management and acceptance, email verification, and initial TOTP enrolment/sign-in. Test existing account and membership restrictions. Covers P6-02, P6-03, P6-05 and P6-08.
3. Connect password recovery/change and authenticator recovery/replacement. Exercise one-time code display and repeat/expiry handling before exposing client routes. Covers P6-03, P6-04, P6-06 and P6-11.
4. Connect session inventory, reauthentication, current/other revocation, and eligible admin actions. Finish stale-tab, session expiration, authorization and accessibility scenarios. Covers P6-07 through P6-10.
5. Run unit, offline HTTP, retaining Atlas, real browser and build gates. Record actual results and any automation prerequisite. Report fixture staff authentication and real staff activation evidence separately. Collect live delivery, retention signoff, and rollout/rollback evidence with the release owners before recommending production release. Covers P6-11 through P6-13.

## Options considered

Direct browser requests keep the existing cookie issuer and give the browser suite coverage of the deployed Origin and CSRF checks. A Next.js server proxy would allow server-rendered authenticated pages, at the cost of a new cookie, Origin and cache boundary. For this phase a client-verified shell meets the routing requirements with fewer authentication components.

Reusing an approved Playwright setup gives the test suite established browser isolation, action waiting and CI reporting. Using the installed Edge browser and existing HTTP suites provides browser observations and automation at the API boundary while that setup is unavailable. Manual accessibility and inbox evidence remain required.

## Consequences and approval decisions

Direct browser integration preserves one API authorization boundary and requires compatible web/API HTTPS origins and CORS. A server-side auth proxy would add cookie forwarding, cache and CSRF obligations. Automated browser acceptance depends on approved runner and browser availability in CI.

Final approval covers the clarified administrative scope, customer deferral, SPEC 0005 dependency and browser tooling approach. Identify owners for the four open release gates during implementation planning. [Release gate tracker](../verification/spec-0004-phase-6-readiness.md#production-release-gates)
