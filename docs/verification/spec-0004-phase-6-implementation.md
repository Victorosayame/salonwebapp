# SPEC 0004 Phase 6 implementation and verification

**Status:** Phase 6 implementation evidence. The later development review records final local acceptance and the four open Phase 5 production release gates. [Final development acceptance](spec-0004-final-acceptance.md)

## Implementation

- The Next.js frontend provides owner and staff sign-in with the existing account restrictions, restricted TOTP and recovery routes, fragment-based invitation, verification and reset flows, and an authenticated account shell.
- The security settings connect password change, reauthentication, code regeneration, session listing, self revocation and bulk revocation. The invitation list can revoke business sessions using the server-returned membership ID of an accepted invitation. Individual admin revocation has no session-discovery surface in this phase and remains covered at the API boundary.
- The client uses direct credentialed requests to the configured API, explicit challenge CSRF, in-memory session CSRF, no API response caching, stable error mapping, and fixed tab events with no secret payload. Uncertain one-time writes discard the local proof and prompt the user to check state or reopen the original link. The protected shell verifies on entry and foreground transitions and uses a local expiry timer.
- The server-rendered sign-in and challenge pages disable submission until React has attached their handlers. The public forms declare POST so credential fields cannot be appended to the URL by a native form submission.
- Existing backend runtime, authorization contracts, account roles, migrations and indexes stay in place. The additional backend code is test coverage and a guarded test fixture. Customer accounts remain deferred. Synthetic staff evidence covers the authentication contract, while production activation requires SPEC 0005.
- `@playwright/test` was approved separately and added as an exact dev dependency. Tests use the installed Edge channel. Trace, screenshots and video are disabled for these suites. API-boundary browser simulation and retaining browser evidence are distinct. [Playwright browser channels](https://playwright.dev/docs/browsers)

## Verification results

Verification used the working tree based on `a4449f5` with Node.js 24.21.0.

| Check | Result |
|---|---|
| Offline Supertest | 40 passed across seven suites. |
| Backend units | 101 passed across 21 suites with `--testTimeout=30000`. The original run passed 100 and timed out at the default five-second limit while generating a full recovery-code set. |
| Initial retaining onboarding attempt | Three passed. The reissue and rollback case timed out at its original 90-second limit. The test retains its assertions and now allows 180 seconds. |
| Retaining onboarding rerun | Four passed. |
| Password mutation versus factor replacement | All four controlled commit orderings passed on Atlas for password reset and signed-in password change. The initial reset-only run passed both cases. Each targeted run filtered out 16 other cases. |
| Four-suite retaining Atlas run | 35 passed and one timed out at the original 30-second limit in the concurrent sign-in case. |
| Retaining session suite rerun | All eight passed after the concurrent sign-in case limit increased to 120 seconds with its assertions preserved. |
| Retaining membership transitions | All four cases passed. The two orderings for sign-in and replacement verified stale proof denial after reactivation. |
| Retaining recovery-code cutover | Both commit orders passed. The initial run passed one case and observed the documented `403 REAUTHENTICATION_REQUIRED` when replacement invalidated the regeneration grant. The test now checks that contract and confirms that each commit order leaves a single active code set. Combined retaining results cover 46 distinct cases across five suites. |
| Production builds | `npm.cmd run build` passed for Next.js and NestJS with a loopback API origin baked into the frontend test build. The final frontend-only rebuild also passed. |
| TypeScript | `npm.cmd run typecheck` and the direct frontend TypeScript command passed. |
| ESLint | Both workspace commands passed. |
| Documentation and whitespace | The readiness matrix matched 13 acceptance IDs and 25 checklist rows. Local links resolved, and `git diff --check` passed with Git's line-ending notices. |
| Browser with API simulation | The standalone Next.js run finished with 13 passing cases in Edge and exit code 0. Coverage includes the JavaScript-disabled form check, rotated CSRF, one-time proof handling and two-tab sign-out. The earlier run reported all 13 cases individually and stalled in teardown. |
| Initial browser simulation | Five passed and seven failed. Six assertions matched both the form alert and Next.js's route announcer. The seventh exposed a self-delivered tab broadcast that cleared the new CSRF proof after rotation. The intermediate rerun passed 11 and reproduced the rotation failure before that fix. |
| Earlier browser runs with the real API | The first journey stopped at the alert selector collision, then at the verification request form on retry. A later retry reached the confirmation screen and hit a test assertion that compared an unresolved promise to a boolean. The serial fixture skipped downstream journeys on those attempts. |
| Real API browser retries on December 26, 2026 | After scoping the invitation form locator, the first journey passed owner verification, TOTP setup, secure session-cookie assertions and invitation acceptance. The second journey timed out waiting for the displayed code set, and the third was skipped. The next attempt waits for the confirmation response and then asserts all ten displayed codes. |
| Retaining browser follow-up | Three journeys passed against the loopback NestJS API backed by Atlas. They covered verified owner onboarding and invitation acceptance, synthetic staff and customer-only policy, code redemption and authenticator replacement after reload, current-session revocation and capture-mail notices, and password reset, prior-session invalidation, reauthentication, bulk revocation and password change. |

The standard commands are in the readiness checklist. These targeted retries use the same guarded configuration:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
```

The approved test runner was installed with:

```powershell
npm.cmd install --save-dev --save-exact --workspace=frontend @playwright/test --no-audit --no-fund
```

The lockfile resolved Playwright 1.65.2. The installed Edge executable supplies Chromium for local verification. The initial runs used Edge 158.0.4370.61. The December 26 runs used Edge 159.0.4402.78.

From `backend/` with `AUTH_PERSISTENCE_TEST_DATABASE=salon_test_002` and `AUTH_PERSISTENCE_REQUIRED=1`:

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'password and factor cutover race'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'authority when .* commits first'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'recovery code cutover race'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-session-persistence.e2e-spec.ts
```

See [Phase 6 readiness](spec-0004-phase-6-readiness.md) for the exact full commands and browser prerequisites. Retaining verification uses only the authorized `salon_test_002` target, verifies the 39 indexes and both ledger records around its fixtures, and removes run-owned data.

The final loopback runs used separate Next.js test ports. Run from the repository root:

```powershell
$env:NEXT_PUBLIC_AUTH_API_ORIGIN = 'http://localhost:4191'
npm.cmd run build --workspace=frontend
$env:P6_BROWSER_WEB_PORT = '3194'
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts --reporter=list
$env:NODE_ENV = 'production'
$env:P6_REAL_BROWSER = '1'
$env:P6_BROWSER_WEB_PORT = '3192'
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=.env node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth-retaining.spec.ts
```

The simulation also ran with Next.js started separately. Run the first command in one terminal and the remaining commands in another:

```powershell
node node_modules/next/dist/bin/next start frontend --hostname localhost --port 3195
```

```powershell
$env:P6_BROWSER_WEB_ORIGIN = 'http://localhost:3195'
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts --reporter=dot
```

## Evidence still required

- B01–B13 remain the release browser checklist. An API-boundary simulation exercises browser rendering and client behavior. A loopback Nest run establishes integration in the local topology. Trusted HTTPS, two independently configured trusted business API origins, the full role matrix, and complete browser lifecycle observations require the deployment-shaped test environment.
- R04 and R05 include both controlled commit orders for password reset, signed-in password change and code regeneration versus factor replacement. Remaining regression cases include invitation and verification transition orderings in R03 and the remaining inverse rotation and lifecycle cases in R06.
- The public guest booking surface belongs to the booking specifications. The existing customer-only authentication denial stays in force. The administered member projection supplies a membership ID for scoped bulk revocation. A legitimate individual-admin-session entry point is required to exercise the separate admin API endpoint in a browser.

## Outstanding production requirements

The trusted HTTPS browser rehearsal, representative mobile and screen-reader observations, live Resend inbox delivery, approval of the 180-day audit retention policy, and coordinated rollout and rollback rehearsal require their own evidence. Production staff activation requires the real staff-profile lifecycle in SPEC 0005. Both release trackers keep the production gates open. [Phase 6 release tracker](spec-0004-phase-6-readiness.md#production-release-gates) · [Phase 5 assessment](spec-0004-phase-5-release-closure.md)
