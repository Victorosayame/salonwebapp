# SPEC 0004 Phase 4 readiness and verification plan

**Readiness:** The revised [Phase 4 specification](../specs/0004-phase-4-password-recovery-and-changes.md) and Resend provider were accepted on 2026-12-07. See the [implementation report](spec-0004-phase-4-implementation.md) for actual verification results.

## Evidence reviewed

1. Phases 1 through 3 implement Argon2id, opaque sessions, TOTP, CSRF, the MongoDB limiter, append only security events, owner provisioning, email verification, and invitation onboarding.
2. `passwordResetTokens` already exists with `auth_reset_selector_unique`, `auth_reset_user_active_unique`, and `auth_reset_expiry_ttl` inside the immutable `0002-auth-indexes` manifest.
3. `authSessions` already has `auth_session_user_revocation`. Password proven challenges already store `passwordProofFingerprint` and use a user and state index.
4. The retaining Atlas evidence verifies 39 named indexes and both migration checksums: `0001-core-indexes` is `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc`, and `0002-auth-indexes` is `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870`.
5. `OnboardingMail` is a concrete stub that always rejects. It supports only invitation and verification messages. Production delivery is not configured.
6. `passwordRecovery` is already a limiter policy. Shared token attempt and password change policy names are still missing.
7. The Phase 3 implementation report used `AUTH_PERSISTENCE_DATABASE` in one displayed command, while the suite reads `AUTH_PERSISTENCE_TEST_DATABASE`. The report is corrected with this architecture change.

## Documentation and implementation discrepancies

| Area | Documentation claim | Implemented state | Phase 4 treatment |
|---|---|---|---|
| Parent context | Login, sessions, invitations, TOTP, CSRF, and events do not exist | Phases 1 through 3 implement them | Correct the context to identify password recovery as the missing slice |
| Phase 3 API status | Phase 3 endpoints are pending | Phase 3 is implemented and verified | Correct the API document status |
| Mail abstraction | An internal delivery interface exists | A concrete rejecting `OnboardingMail` class is injected | Replace it with an auth mail port during implementation |
| Link configuration | `AUTH_PUBLIC_FRONTEND_URL` and `AUTH_EMAIL_FROM` are documented | Runtime onboarding links use `FRONTEND_ORIGIN`; neither auth mail variable is validated | Define and validate the separate production mail variables |
| Reset persistence | Existing reset token design lacks email binding | Schema has no email snapshot | Add required `emailNormalizedSnapshot` and `emailVerifiedAtSnapshot` before the first Phase 4 write, with no index or migration |
| Reset verification API | The original parent API listed reset consumption only | Neither verification nor reset is implemented | Specify nonconsuming `POST /auth/reset-password/verify` in both contracts |
| Limiter policies | Parent table defines reset confirmation and password change limits | Runtime config lacks those names | Add a shared token attempt policy and password change policy |
| Event coverage | Parent spec requires reset, password change, rate limit, and delivery events | Current flows record only the implemented Phase 2 and Phase 3 subset | Add the Phase 4 event set and redaction tests |

## Acceptance criterion to test map

| Criterion | Planned automated proof |
|---|---|
| P4-1 | Supertest compares exact `202` status and body for eligible, absent, inactive, passwordless and unverified accounts, and for provider acceptance, rejection and timeout. Prove the response does not await a delayed transport. Assert equivalent common work and sample response latency by case in the retaining suite. |
| P4-2 | Crypto unit tests prove token sizes, canonical parsing, digest storage, and constant time comparison. Redaction tests scan logs, events, errors, and provider tags for raw token and password fixtures. |
| P4-3 | Unit and Atlas tests assert the persisted global user ID, verified email snapshots, verifier digest and 30 minute deadline. Verify and reset reject wrong user binding, changed email, a changed verification timestamp for the same address, inactive state, mismatched digest and terminal or expired proof. |
| P4-4 | Atlas tests race initial issuance, resend, and resend against reset. They assert one active slot, old proof rejection, transaction rollback, and no mail for an aborted attempt. |
| P4-5 | Simulate scanner `GET` and `HEAD` requests and assert no mutation or proof attempt. Supertest verifies a live token twice, compares its stored state before and after, then resets exactly once. Assert policy errors and rolled back resets leave proof usable. Before releasing the later landing page, automate a browser test showing that page load and hydration send no proof POST and that the same link works after a preview. Verify and reset share quota buckets. |
| P4-6 | Shared policy tests cover 12 and 128 code point boundaries, spaces, symbols, Unicode, control characters, ill formed Unicode, exact value hashing, reuse denial, and no external lookup. |
| P4-7 | Atlas reset test asserts one password write, token consumed, every existing session and password proven challenge revoked across two businesses, one committed event and an empty `204` without `Set-Cookie`. Inject a failure after staged writes and prove the old password, usable token and sessions all survive. Assert unrelated users and other token purposes are unaffected. |
| P4-8 | Supertest and Atlas tests retain active TOTP, deny inactive users, and require the next login to complete the existing factor. |
| P4-9 | Supertest covers live session, current password, Origin, JSON, CSRF, conditional TOTP requirement, invalid code, and replay. |
| P4-10 | Atlas and Supertest assert atomic password, TOTP step and revocation changes, including the caller, with an empty `204` on commit. Assert both environment-specific auth cookie expirations match issuance attributes, no new CSRF value, and denial of old session and CSRF proof. Assert errors emit no cookie changes. When the client is built, verify it clears its in-memory CSRF value and returns to sign-in. |
| P4-11 | Atlas tests race reset and change against each other, login completion, TOTP completion, challenge exchange and session creation. Race change against logout and state changes to the business, membership or user. Each race asserts a valid serial outcome and no usable proof based on superseded state. |
| P4-12 | Unit and HTTP tests prove exact defaults, canonical subjects, IP first admission, trusted proxy handling, shared token attempt buckets, numeric `Retry-After`, generic `429`, and fail closed store outage. |
| P4-13 | Inject mail fakes for auth orchestration. Mock HTTP for the Resend adapter and verify its contract, timeout, retry and safe idempotency key. Prove mail runs after commit, a failed send records a sanitized event without altering the API result, and resend replaces undelivered proof. Production delivery smoke tests remain a release dependency. |
| P4-14 | Event tests assert each required controlled event, success events inside mutation transactions, best effort failure events, 180 day expiry, and secret free projections. |
| P4-15 | Preflight and postflight verify all 39 exact index definitions, both exact ledger records, transaction capability, run owned cleanup, and unchanged unrelated sentinel records. |

## Verification checklist

1. Confirm the worktree is clean enough to isolate Phase 4 changes and preserve unrelated user work.
2. Confirm no implementation changes the `authIndexManifest`, `coreIndexManifest`, `0001-core-indexes`, or `0002-auth-indexes` definitions.
3. Add narrow unit coverage for mail adapters, token lifecycle, password policy, rate policies, events, and transaction helpers.
4. Add offline Supertest coverage for all four Phase 4 routes, guards, response shapes, cookies, errors, redaction, and dependency failures.
5. Add `test/auth-password.e2e-spec.ts` for offline HTTP and `test/auth-password-persistence.e2e-spec.ts` for retaining Atlas coverage. Reuse the existing exact target and cleanup safeguards.
6. Before a live run, obtain explicit authorization for the exact transaction capable retaining target. Never fall back to `MONGODB_URI` or a development database.
7. Snapshot all 39 index definitions, both complete migration records, and unrelated sentinels before fixtures. Compare them after run owned cleanup.
8. Run the full backend regression, workspace type checks, nonmutating lint, builds, documentation consistency search, and `git diff --check`.
9. Record actual counts, target name, skipped cases, provider state, and release blockers in `docs/verification/spec-0004-phase-4-implementation.md`.

## Exact automated commands for implementation

Run from the repository root unless a command says otherwise.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-password.e2e-spec.ts test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

Run the retaining Atlas suite only after explicit target authorization. From `backend/`:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = '<exact authorized salon_test_<runid> name>'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-password-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
```

The suites must reject missing URI, a database name mismatch, a non test target, failed transaction support, and missing baseline indexes or migration records before any fixture write. Run the existing onboarding regression separately if its hard coded target `salon_test_002` is explicitly authorized for this run. From `backend/`:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts
```

## Documentation consistency checks for this architecture task

```powershell
rg -n "Phase 3.*pending|AUTH_PERSISTENCE_DATABASE|AUTH_PUBLIC_FRONTEND_URL|AUTH_EMAIL_FROM|reset-password/verify|passwordResetTokens|39 named indexes|0002-auth-indexes" docs .env.example backend/src
git diff --check
```

## Open dependencies

1. Resend adapter verification through its HTTPS API using the existing Node.js runtime.
3. Verified sender domain, DNS ownership, API key, sender address, and public frontend URL.
4. A production delivery smoke target and acceptance owner.
5. The engineer authorized `salon_test_002` for the Phase 4 retaining run.
6. Production security event retention confirmation.
7. Later frontend implementation of the reset fragment and no referrer contract.
