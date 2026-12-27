# SPEC 0004 Phase 6 acceptance checklist

**Status:** Development acceptance complete. All four production release gates are open. [Phase 6 specification](../specs/0004-phase-6-final-authentication-acceptance.md) · [Implementation evidence](spec-0004-phase-6-implementation.md) · [Final development acceptance](spec-0004-final-acceptance.md) · [Phase 5 release assessment](spec-0004-phase-5-release-closure.md)

## Browser acceptance checklist

Use the built Next.js app and NestJS API over trusted HTTPS. Complete the form journeys through browser controls. API-backed fixture setup and assertions may supply synthetic identities, code values, expiry or history transitions. Keep fixture shortcuts outside shipped routes. Run the suite in new isolated browser contexts with capture mail. Use actual cookie behavior. Cross-business scenarios use two independently configured API origins sharing the authorized fixture database. Test both claimed foreign IDs and attempts using another business's trusted session on in-scope actions. Any request governed by that other valid session is evaluated in its own scope.

| Case | Browser scenario and required observation | Criteria |
|---|---|---|
| B01 | Sign in an active verified receptionist without a factor and a manager with a previously enrolled factor. Check account and business from `/auth/me`, secure cookie attributes and successful navigation. Wrong password and unknown email show the same invalid-credentials outcome. | P6-01, P6-05, P6-10 |
| B02 | Exercise correct-password restrictions for globally suspended/deactivated, unverified, inactive membership, missing staff link and customer-only accounts. Verify the protected shell stays inaccessible. Use a synthetic linked `STAFF` identity for authentication behavior and label the result accordingly. Record production activation separately using the SPEC 0005 lifecycle when available. Check that the public guest booking entry remains accessible without signing in where the owning booking surface is available. | P6-01, P6-08 |
| B03 | Use a synthetic owner produced by the protected provisioning service. Request verification, open the captured verification email, confirm explicitly, then sign in and enrol TOTP. In the operator rehearsal, verify non-echoing TTY, rerun denial and owner invariants. | P6-02, P6-03, P6-05 |
| B04 | An owner or authorized manager creates, lists and resends an invitation. The previous invitation cannot be used. The invitee sets a password, verifies email and completes the applicable sign-in/enrolment path. Revoked, expired, foreign and mismatched proofs grant no session. An invited `STAFF` user remains pending before authoritative linkage. Only the real SPEC 0005 lifecycle can establish staff activation. | P6-02, P6-03, P6-08 |
| B05 | Send generic forgot requests for known and unknown accounts. Open a reset fragment in a preview tab and reload a captured URL. No POST occurs without explicit action. Explicit verification leaves the token usable. Complete one reset, retry the used/expired proof, confirm the old password and prior sessions fail across both businesses, and exercise TOTP with the new password. | P6-03, P6-04, P6-09, P6-10 |
| B06 | Change password with current password and required fresh TOTP. Test invalid current password, invalid/replayed TOTP, minimum/maximum Unicode policy and cookie clearing after success. Other business sessions lose authority. A stale tab cannot send a second authenticated change. | P6-04, P6-09 |
| B07 | Verify initial and existing TOTP challenge screens, leading-zero and paste support, replay, actionable throttle timing, abandoned and expired setup, and restricted access before completion. On enrollment success verify the display and copy/download are available once and disappear on reload or navigation. | P6-05, P6-06, P6-10 |
| B08 | Use a saved recovery code from password proof. With both cookie types present, refresh on the replacement screen and recover challenge CSRF. Check failed or abandoned setup leaves the old factor usable. Reject another challenge's pending key and wrong TOTP. Confirm replacement, verify a single new session and code set, deny reused proof, reenter with new TOTP after a simulated lost response and regenerate with fresh proof. | P6-05, P6-06, P6-09, P6-10 |
| B09 | Page session inventory and mark the current ID. Revoke a peer, then all other sessions after recent reauthentication. Verify exact current cookie and another business's session remain usable. Revoke the current session and verify cookie removal and sign-in re-entry. Exercise owner/manager admin actions from an authorized target entry point when available. | P6-07, P6-08, P6-09 |
| B10 | Attempt foreign invitation and session IDs and cross-business cursor use. Repeat with an owner, a permitted manager, a privileged mixed-role target and a receptionist actor. A global identity or factor action removes all applicable sessions, while scoped revocation and role/status changes preserve foreign scope. | P6-07, P6-08 |
| B11 | Use two tabs on one cookie jar and a separate browser for the peer session. Rotate in tab A. Submit stale CSRF from B, then recover safe state without automatic mutation replay. Repeat with logout, password reset, expiry and peer revocation. Verify idle and absolute deadlines independently and confirm the client does not poll to extend idle expiry. | P6-07, P6-09, P6-10 |
| B12 | Check exact allowed Origin, challenge/session CSRF separation, no cache of sensitive responses and no secret in history after capture, storage, analytics, console or redacted traces. Include prefetch and scanner-like GET/HEAD for all three mail paths. Verify invalid/expired/restricted UI by keyboard, at mobile layout and with a screen reader. | P6-03, P6-05, P6-09, P6-10 |
| B13 | Use captured mail to observe the triggering journey and confirm safe post-commit notice content without exposing event/audit payloads in the browser. Check portal response under delayed or failed delivery. Collect actual provider acceptance and inbox receipt separately for release. | P6-11, P6-13 |

## Security regression matrix

Reuse the test suites named below. Add focused cases only where the existing evidence is incomplete. Keep network and failure tests bounded to synthetic fixtures, test processes and approved test infrastructure.

| Case | Baseline and planned coverage | Criteria |
|---|---|---|
| R01 | Phase 1 crypto, cookie, DTO, limiter, migration and health tests. Assert canonical token forms, malformed requests, safe errors, production flags, identical 39 definitions and two checksums. Recheck request body protections for each auth write family. | P6-01, P6-10, P6-12 |
| R02 | Phase 2 sign-in, CSRF, challenge/session lookup, logout and replay tests. Keep the customer-only denial explicit at the HTTP boundary. Add missing idle versus absolute deadline, live credential and CSRF revalidation, and invalidated login/TOTP proof after account, membership or business change. | P6-01, P6-05, P6-08, P6-09, P6-10 |
| R03 | Phase 3 owner/invitation/verification fixtures. Assert last-owner protection, exact email and invitation binding, scope and role permissions, reissue versus acceptance, verification and completion in both commit orders where absent, with rollback evidence. Label fixture-backed `STAFF` authentication separately from production activation through SPEC 0005. | P6-02, P6-03, P6-08, P6-12 |
| R04 | Phase 4 password suites. Regress generic responses and bounded delivery failure, verifier replay and revocation, passwords across all supported code points, wrong/current proof and all-business revocation. Cover reset and signed-in change versus replacement redemption and confirmation in both orders. If cutover wins, the later successful password mutation revokes its session. If password mutation wins, prior factor-change proof cannot issue credentials. | P6-03, P6-04, P6-06, P6-09, P6-11, P6-12 |
| R05 | Phase 5 recovery slots, worker saturation/failure, rolling TOTP counter, code redemption/regeneration and unique factor handoff. Check one success, one committed event, no notice after rollback and abandonment preserving the active factor. Race regeneration against a replacement in progress in both orders. Verify old recovery sets and obsolete CSRF fail. | P6-05, P6-06, P6-10, P6-11, P6-12 |
| R06 | Phase 5 session/admin and lifecycle suites. Regress both logout/password orderings versus rotation, actor logout and target promotion versus admin revocation, and suspension first versus login, replacement and rotation. Add inverse ordering where missing, including a commit after credential issuance that revokes what the same scope just issued, and denial after reactivation using old proof. Verify absolute deadlines and foreign session preservation. | P6-07, P6-08, P6-09, P6-12 |
| R07 | MongoDB shared limiter budgets, trusted proxy behavior and no secret exposure. Reuse worker and process tests, exercise network and user budgets, propagate safe `429` and `503`, and check rate behavior at the staged ingress before release. | P6-01, P6-03, P6-10, P6-12, P6-13 |
| R08 | Post-commit notifications for password reset completion/change, recovery-code use, replacement, regeneration and effective session revocation. Use fake capture, delay and failure. Verify sanitized events and stable audit correlation, retry/idempotency rules, no provider request inside a transaction, skipped recipients and no delivery when a mutation aborts. Live receipt is a separate gate. | P6-11, P6-12, P6-13 |

Record run ID, build, browser version, environments, test cases, fixture cleanup, exact command and actual outcome. Reports can contain test case labels, synthetic request IDs, dates and redacted screenshots. Remove email addresses, tokens, key material, codes, passwords, private hostnames and provider credentials from evidence.

## Acceptance criteria to test mapping

| ID | Planned evidence |
|---|---|
| P6-01 | B01, B02, R01, R02, R07 |
| P6-02 | B03, B04, R03 |
| P6-03 | B03, B04, B05, B12, R03, R04, R07 |
| P6-04 | B05, B06, R04 |
| P6-05 | B01, B03, B07, B08, R02, R05 |
| P6-06 | B07, B08, R04, R05 |
| P6-07 | B09, B10, B11, R06 |
| P6-08 | B02, B04, B09, B10, R02, R03, R06 |
| P6-09 | B05, B06, B08, B09, B11, R02, R04, R06 |
| P6-10 | B01, B05, B07, B08, B11, B12, R01, R02, R05, R07 |
| P6-11 | B13, R04, R05, R08 and G02 |
| P6-12 | R01, R03–R08 and retaining database preflight/postflight |
| P6-13 | G01–G04 recorded separately |

## Production release gates

All four Phase 5 release gates remain **open**. Record a named owner and link evidence before changing any status. The owner roles below are proposed assignments, not evidence of approval.

| Gate | Responsible action | Prerequisite | Closure evidence |
|---|---|---|---|
| G01 Browser verification | Frontend owner implements the client. QA executes B01–B13, keyboard/screen reader checks and production-config rehearsal. | Approved Phase 6 scope, HTTPS test ingress, supported browser, approved runner for automated journeys and isolated fixtures. Real staff activation requires SPEC 0005. An admin browser action needs a legitimate target entry point. | Passing browser report with build/browser version, negative paths, two-tab and two-business observations, redacted evidence and explicit labels for synthetic staff authentication versus real activation. Keep any missing required browser evidence open. |
| G02 Live Resend delivery | Email/deployment owner configures production-equivalent sender on an approved isolated environment and captures delivery outcomes. | Verified sender domain, restricted key and controlled inboxes, configured HTTPS web/API origins, tracking disabled and access to redacted provider status. | Per-template provider acceptance and mailbox receipt, with correlation and time, for invitation, verification, reset link, password reset/change notices, code use, replacement, regeneration and effective self/admin/lifecycle revocation. Include controlled mail-failure outcome and redaction evidence. [Phase 5 live delivery procedure](spec-0004-phase-5-release-closure.md#live-delivery-gate) |
| G03 Audit retention | Release owner obtains written signoff from the accountable privacy/security reviewer. | Existing 180-day per-event expiry and TTL behavior, approved reader roles, backup and export handling, expiry monitoring and review authority. | Dated decision approving the 180-day authentication security-event horizon, its access and backup treatment, named owner, and staged evidence that `expiresAt` and monitoring work. Membership authorization history retains its separate policy. |
| G04 Coordinated rollout and rollback | Deployment owner rehearses cutover/rollback and validates all writers and routes. | Inventory of API and lifecycle writers, ingress gating and drain controls, parity for HMAC keys, TOTP keyring, clocks, proxy rules and origins, verify-only baseline, trusted staging and recovery plan for rollout interruptions. | Deployment and rollback timestamps/version inventory, readiness, 39-index/two-checksum comparison, confirmation earlier writers were drained before enabling routes, revoked state stayed terminal, shared throttling and post-commit smoke results. [Phase 5 rollout procedure](spec-0004-phase-5-release-closure.md#coordinated-rollout-and-rollback) |

## Exact implementation verification commands

### Existing commands

Run from the repository root. The HTTP command enumerates offline suites explicitly. Run these gates on the same change that supplies the Phase 6 client.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

Retaining verification goes through the existing harness. Run from `backend/` after the build and fresh authorization for the exact dedicated test target. Here `salon_test_002` is the historical target required by the existing onboarding suite and still requires Phase 6 authorization. Use the ignored dedicated test configuration and verify the name and driver-resolved database against the app target locally. No connection to the app database is needed. Verify only. Remove only run-owned IDs and keys.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-password-persistence.e2e-spec.ts test/auth-factor-sessions-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts
```

For G01's protected provisioning rehearsal, use a separate interactive terminal from the repository root and the approved isolated settings. Set `OWNER_PROVISIONING_MONGODB_URI`, `OWNER_PROVISIONING_DATABASE` and `DEFAULT_BUSINESS_SLUG` from the verified test configuration. The CLI prompts for the password with echo disabled. The automated browser fixture can invoke the exported service behind the retaining target guard. [Owner operator invocation](../specs/0004-phase-3-owner-and-invitations.md#operator-invocation)

```powershell
node backend/dist/auth/provision-owner-command.js .\owner-settings.json
```

### Browser tooling and commands

Before implementation, the workspace package manifests, resolved dependency tree, configuration files and test preferences were inspected. Playwright packages did not resolve, and the workspace had no Playwright configuration, CLI shim or default browser cache on this host. The existing test preferences named Jest and specified no browser runner. Microsoft Edge was installed locally. The approved package and configuration now provide the Playwright entry point below.

Run these discovery checks from the repository root before selecting the browser runner in the implementation environment. The checks do not install or download a package.

```powershell
npm.cmd ls @playwright/test playwright playwright-core --all
Test-Path .\node_modules\.bin\playwright.cmd
rg --files --hidden -g '*playwright*' -g '!node_modules' -g '!.git' -g '!.next' -g '!dist'
```

Use Playwright and the installed Edge browser for automated browser journeys. Use Jest and Supertest for HTTP regression. Use separate manual observations for screen-reader behavior and the protected operator TTY. Preserve production-equivalent Origin and cookie behavior in the HTTPS test deployment and use a new browser context for each synthetic role or tenant fixture. Record which checks were manual and which were automated.

The user separately authorized the test-only Playwright dependency and retaining writes to `salon_test_002` during implementation. Run these commands from the repository root. The first browser command uses API-boundary simulation. The second uses a real test-only Nest application with capture mail and guarded retaining Atlas fixtures. Retain the sanitized reporter for that command. The loopback runs supply local evidence. The G01 release gate requires a trusted HTTPS rehearsal against the release topology, with the frontend built for those origins. The fixture accepts `P6_BROWSER_API_ORIGIN` and paths to a trusted certificate and matching key via `P6_BROWSER_TLS_CERT` and `P6_BROWSER_TLS_KEY`. `P6_BROWSER_WEB_ORIGIN` points Playwright to an already-running HTTPS web test instance. Certificate validation stays enabled.

```powershell
$env:NEXT_PUBLIC_AUTH_API_ORIGIN = 'http://localhost:4191'
npm.cmd run build
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts
$env:P6_REAL_BROWSER = '1'
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=.env node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth-retaining.spec.ts
```

| Migration baseline | SHA-256 |
|---|---|
| `0001-core-indexes` | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| `0002-auth-indexes` | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |
