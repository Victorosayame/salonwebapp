# SPEC 0004 Phase 5 release readiness

**Assessment date** 2026-12-08

**Status** Production release on hold.

## Outstanding verification matrix

| Gate | Acceptance criteria | Evidence or exact prerequisite |
|---|---|---|
| Concurrent credential and authorization changes | P5-06, P5-09, P5-10 | Both commit orders passed for logout, password change and password reset against reauthentication. Membership suspension before rotation, TOTP sign-in completion or replacement confirmation denied the held proof. Actor logout and promotion of the target to manager denied a pending administrative revocation. The other business retained its session. |
| Recovery worker capacity and storage failure | P5-11 | Passed. Two held lookups occupied both process-local slots. The third returned `429` with `Retry-After: 1`. Injected storage and limiter failures returned sanitized `503`. Challenge attempts and recovery-code state stayed intact. The same proof succeeded once capacity returned. |
| Multi-process rate limiting | P5-11, P5-14 | Passed. Two separate Node processes used the built limiter service and MongoDB adapter with one test-specific HMAC key. Four attempts per policy yielded two combined account admissions and one capped bucket for each policy. The admission stress test used synthetic account limits. Production ingress and clock configuration remain part of rollout verification. |
| Frontend and browser | P5-13 | Blocked on the Phase 5 client surfaces. The current Next.js app has no sign-in, replacement, security or session inventory screens. Requires a runnable client, matching HTTPS origins, isolated backend/Atlas fixtures, controlled synthetic identities with mixed memberships, and a browser runner. |
| Live Resend notices | P5-12, P5-13 | Blocked on an approved sender and controlled inboxes. See the live delivery procedure below. Captured mail and mocked HTTP acceptance are backend evidence only. |
| Audit retention | P5-12, P5-14 | Recommend adopting the existing 180-day setting. Final production signoff is outstanding. |
| Coordinated backend rollout | P5-04, P5-10, P5-14 | Requires a named release owner, hosting traffic controls, all API and lifecycle writer inventory, and a rehearsal against an isolated environment. See the cutover steps below. |

## Browser release gate

1. Use two tabs for one synthetic user and a second browser context for a session in a different business. Show that recovery starts from password proof and gives access only to replacement. Refresh with both cookie types present and retrieve the challenge CSRF explicitly. Failed, abandoned and expired setup must preserve the old factor.
2. Confirm with a fresh TOTP. Show the ten recovery codes once, allow explicit copy or local download and clear them on exit. Exercise lost response, new-factor sign-in, and regeneration. Verify browser history, network caches, analytics, console, URLs and storage contain no secret.
3. Rotate the session through reauthentication. Let a stale tab attempt a write with its previous CSRF value. It must refresh credentials or prompt for sign-in without auto-replaying the write. Confirm bulk revocation retains the current session and the other business. Confirm individual current-session revocation clears local CSRF state and routes to sign-in.
4. Capture keyboard navigation, accessible labels, focus and announcements for expired, denied, pending and error states. Record browser and client build, synthetic scenario, statuses and redacted screenshots or traces.

## Live delivery gate

Use the existing auth mail port and set `AUTH_EMAIL_PROVIDER=resend`, `AUTH_EMAIL_FROM` and the secret `RESEND_API_KEY` on an approved isolated deployment. The sender must use a verified domain with provider DNS checks passing and open/click tracking disabled. Use a restricted sending key, HTTPS allowed origin and the matching `AUTH_PUBLIC_FRONTEND_URL`. Use controlled inboxes across representative recipient domains and synthetic accounts in the isolated test environment. [Resend verified domains](https://resend.com/docs/dashboard/domains/introduction)

Trigger recovery-code use, replacement, regeneration, and effective self, admin and lifecycle revocation. Check the committed audit event, one matching provider acceptance and receipt in the intended mailbox. Verify the message contains the action and UTC time and exposes no credentials. Record request correlation, redacted provider status and receipt time. Alert on delivery failures; a mail failure leaves the committed mutation in place. Existing in-process delivery attempts can be lost on shutdown. [Resend transactional email dashboard](https://resend.com/docs/dashboard/emails/introduction)

## Audit retention decision

The implemented baseline is 180 days from `occurredAt`, using a per-event `expiresAt` and the existing MongoDB TTL index. TTL deletion is asynchronous. The recommended release decision is to keep 180 days for the append-only authentication journal, including keyed network and user-agent evidence, and retain separate membership authorization history under its owning policy. The release owner and the accountable privacy/security reviewer must record approval of purpose, permitted readers, backup and export handling, and expiry monitoring. This assessment authorizes no change to the existing horizon or indexes.

## Coordinated rollout and rollback

1. In the isolated rehearsal, verify readiness, the transaction probe, 39 indexes and two migration records. Compare configuration across the new fleet. Use the same CSRF, audit and limiter HMAC keys, TOTP keyring, authoritative clock, trusted proxy rules, Origins and policy values across active instances. Keep automatic index creation disabled.
2. Gate the new mutation routes at ingress during the rollout. Drain and remove all earlier authentication and lifecycle writers before directing authentication traffic to the new fleet. Confirm deployment version and readiness across every active instance. Expect older in-flight second-factor challenges without a factor ID to restart sign-in.
3. Enable the new routes and owning client after smoke checks for login, recovery, scoped and global revocation, shared throttling, audit and delivery. Assign owners to monitor auth dependency failures, unexpected throttling, recovery completion and delivery failures.
4. To roll back exposure, gate the new routes and client entry points while keeping a backend version with global factor, revocation and lifecycle enforcement. Rehearse this path before release. Keep committed replacement factors, spent codes, revoked sessions and audit history terminal. Do not mix prior writers into live traffic after cutover.

## Commands and results

Run from the repository root:

```powershell
npm.cmd run build --workspace=salon-api
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-factor-sessions.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth.e2e-spec.ts
git diff --check
git diff --exit-code -- backend/src/database/migrations.ts backend/src/database/migration-record.ts package-lock.json
```

The build supplies the production limiter modules used by the two Node subprocesses. Run the retaining suite from `backend/`. The harness verifies the dedicated URI target and driver-selected database against the authorized name, with automatic collection and index creation disabled. The migration ledger and index definitions are checked around the suite, including its transaction probe. Cleanup is scoped to run-owned IDs, selectors and counter keys.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'shares Phase 5 limiter budgets'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts --testNamePattern 'stale manager revocation'
```

| Check | Result |
|---|---|
| NestJS production build | Passed. |
| TypeScript | Workspace typecheck passed. |
| Backend ESLint | Passed after formatting the added tests. |
| Documentation consistency | Local links and anchors checked in the four Phase 5 documents and security architecture. All 14 acceptance IDs present. |
| Migration sources, lockfile and whitespace | Migration sources and lockfile had no diff. `git diff --check` passed. |
| Offline HTTP regressions | 20 tests passed across 3 suites. |
| Retaining Atlas, initial closure attempt | 8 passed, 2 failed. The separate-process limiter case initially lacked a specific subprocess diagnostic. The pre-existing admin and regeneration scenario also hit an Atlas connection reset. |
| Retaining Atlas, expanded suite | 14 passed. Both prior failures cleared on rerun. All 39 index definitions and both migration checksums matched before and after the run. |
| Retaining Atlas, isolated limiter rerun | Passed. Two distinct Node process IDs shared the same two-admission account cap for each of the five policies. Five capped MongoDB buckets and the baseline checks passed. The other 13 cases were intentionally filtered out. |
| Retaining Atlas, stale admin races | Both new tests passed. The other 14 cases were intentionally filtered out. |

## Closure recommendation

Keep the production release open. The focused backend checks passed across the expanded run and the two additional admin race cases. The tests use barriers at selected request boundaries. They establish the orderings named above. Inverse membership transitions against every issuance path, combined password and factor cutover races, and a shared limiter at deployed ingress are outside this evidence.

Close production release readiness when the browser evidence, live Resend inbox evidence, 180-day retention approval and coordinated rollout rehearsal are recorded. The assessment connected only to `salon_test_002` and used a fake mail transport.
