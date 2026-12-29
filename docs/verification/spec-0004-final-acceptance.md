# SPEC 0004 final development acceptance

**Review date:** 2026-12-27

**Development acceptance:** Complete

**Production release readiness:** Open

The accepted Phase 1 through 6 implementation is the review baseline. This review covers the remaining local concurrency and accessibility checks, frontend and backend integration, credential exposure, and regression gates. [Phase 6 baseline evidence](spec-0004-phase-6-implementation.md)

## Acceptance criteria and evidence

| Criterion | Verification |
| --- | --- |
| Invitation and email proof ordering | Retaining HTTP tests pause one request at the service boundary to check both orders for invitation acceptance versus reissue and email confirmation versus first sign-in. Assertions cover the old proof, the eligible invitation, the pending membership, and the count of issued sessions. The existing forced rollback case checks that a failed acceptance leaves the invitation pending and the password unset. |
| Authorization ordering | Retaining tests cover admin revocation before and after actor logout or target promotion. Suspension after session rotation revokes the successor, preserves the other business session, and keeps the old proof invalid after reactivation. Existing cases cover suspension first, logout and password changes against rotation, and factor replacement. |
| Authentication accessibility | Edge exercises labeled controls, tab order, keyboard submission, focus on errors and confirmations, focus return on cancel, progress announcements, disabled submissions, and horizontal fit at 320 and 390 CSS pixels. The browser checks verify descriptive page titles and the no-script submission guard. |
| Frontend and backend integration | Three retaining Edge journeys exercise owner verification and invitations, synthetic staff sign-in and authenticator replacement, and reset and password change with stale-session invalidation and revocation. The API simulation suite separately exercises presentation and error states. |
| Credential exposure | Review the client storage and navigation paths, API response boundaries, cookie flags, controlled logger calls, and provider error handling. Browser assertions cover Web Storage, IndexedDB, Cache Storage and script-readable auth cookies. The simulated factor journey watches console output, uncaught errors and request URLs for fixture credentials. A simulated login dependency failure checks the Nest logger and the response for credential canaries. The retaining onboarding test checks the verification audit record for the proof, password and challenge credentials. |
| Retention and database invariants | The environment parser validates the development default and alternate retention values. Retaining onboarding checks the event expiry at a fixture override. The existing retaining harness verifies the approved database target, the 39 required indexes and both migration records before and after fixture cleanup. |

## Defects corrected

- Authentication routes inherited the same page title, which gave the Next.js route announcer the same label on different screens. Each authentication and account route now declares a descriptive title.
- Authentication actions disabled controls without a progress announcement. Shared feedback now announces work while the request is pending. Confirmation panels move focus to their headings and return focus to the available trigger on cancellation. Cancellation is disabled while a confirmation is committing.
- Three audit writers embedded the 180-day value. They now use the validated `AUTH_AUDIT_RETENTION_DAYS` setting, which defaults to 180 and applies to newly written events. The TTL index still expires documents by their stored `expiresAt`.

## Verification commands and results

| Check | Observed result |
| --- | --- |
| Backend units | 103 passed across 21 suites, including retention default, override and invalid value validation. |
| Offline HTTP integration | 40 passed across seven suites. The focused authentication suite then passed 11 cases, adding one logger and response redaction case for 41 distinct passing HTTP cases. |
| Retaining HTTP on `salon_test_002` | Ten selected tests passed in the initial run. The final run passed 11 cases across both suites, including the rollback case, the 90-day audit expiry override, and the credential projection assertion. The final filter left 24 baseline cases unselected. |
| Edge with simulated API | 15 passed. The additional keyboard tests checked sign-in progress, error focus, session confirmation and focus return on cancellation. The factor journey also checked storage and browser log canaries. |
| First retaining Edge attempt | An email confirmation assertion matched more than one status element after the progress announcement was added. The serial suite stopped before the two downstream journeys. The assertions now identify each expected outcome by its message. |
| Retaining Edge retry | All three integrated journeys passed against the built frontend and guarded NestJS fixture. The checks covered private browser state during authenticator enrollment and replacement and after owner sign-in. The harness removed its fixtures and verified the same 39 indexes and both migration records and checksums after the run. |
| TypeScript and ESLint | Workspace TypeScript, direct frontend TypeScript, and both ESLint commands passed. |
| Production builds | Next.js and NestJS builds passed. The local acceptance frontend was built for the loopback fixture API. |
| Documentation and migration files | Local documentation links, the development status and all four open release gates passed the consistency check. `git diff --check` passed with Git's line-ending notices. The two migration source files had an empty diff. |

Run the workspace checks from the repository root. The offline HTTP run explicitly selects suites that use isolated test doubles.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
Remove-Item Env:AUTH_PERSISTENCE_TEST_MONGODB_URI -ErrorAction SilentlyContinue
Remove-Item Env:AUTH_PERSISTENCE_REQUIRED -ErrorAction SilentlyContinue
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/auth.e2e-spec.ts
npm.cmd exec --offline --workspace=salon-api -- eslint test/auth.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
$env:NEXT_PUBLIC_AUTH_API_ORIGIN = 'http://localhost:4191'
npm.cmd run build
git diff --check
git diff --exit-code -- backend/src/database/migrations.ts backend/src/database/migration-record.ts
```

Run the retaining HTTP checks from `backend/`. The test environment points to `salon_test_002` and the harness verifies the driver-resolved database before fixture writes.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'R03|R06|provisions only one owner'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'R03|R06|provisions only one owner|rolls back a failed acceptance'
```

Run the browser simulation with the built frontend. Start Next.js from the repository root in one terminal and run Playwright in a second terminal.

```powershell
node node_modules/next/dist/bin/next start frontend --hostname localhost --port 3195
```

```powershell
$env:P6_BROWSER_WEB_ORIGIN = 'http://localhost:3195'
node node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth.spec.ts --reporter=dot
```

Run the retaining browser journeys from the repository root with the built frontend and backend and an isolated capture mailbox.

```powershell
$env:NODE_ENV = 'production'
$env:P6_REAL_BROWSER = '1'
$env:P6_BROWSER_WEB_PORT = '3192'
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=.env node_modules/@playwright/test/cli.js test --config frontend/playwright.config.ts auth-retaining.spec.ts
```

## Remaining limitations and SPEC 0005 handoff

The SPEC 0004 browser suite uses synthetic staff identities to exercise authentication. SPEC 0005 retaining onboarding verifies real same-business staff profile linkage and activation. Customer accounts remain outside the approved authentication scope. [SPEC 0005 Phase 2 evidence](spec-0005-phase-2-implementation.md)

Automated accessibility checks inspect browser focus, semantics and viewport fit. Assistive technology and representative device observations still belong to the production browser gate. Explicit recovery code copy and download are user-directed export actions. Deployment log sinks, the production mail provider and browser-managed password storage are outside local application verification.

## Production release gates

| Gate | Status | Required evidence |
| --- | --- | --- |
| Trusted HTTPS browser verification | Open | Deployment-shaped HTTPS with two trusted business origins, supported browser and assistive technology observations, and the full release checklist. |
| Live Resend delivery | Open | Verified sender, approved credentials and controlled inbox receipts using the release configuration. |
| Production audit retention approval | Open | Privacy and security signoff on the retention duration, access, backups and expiry monitoring. |
| Coordinated deployment and rollback rehearsal | Open | Recorded rehearsal that includes all authentication writers, ingress, readiness, index and checksum comparison, and rollback evidence. |

[Production release gate tracker](spec-0004-phase-6-readiness.md#production-release-gates) · [Phase 5 release assessment](spec-0004-phase-5-release-closure.md)
