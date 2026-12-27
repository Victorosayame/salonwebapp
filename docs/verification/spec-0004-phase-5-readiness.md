# SPEC 0004 Phase 5 verification plan

**Status:** Backend implemented. See the [Phase 5 specification](../specs/0004-phase-5-authenticator-and-sessions.md) and [implementation report](spec-0004-phase-5-implementation.md) for executed checks and outstanding evidence.

## Release closure checklist

- [x] Record the focused concurrency, worker failure and multi-process results in the [release closure matrix](spec-0004-phase-5-release-closure.md). The matrix lists the exercised orderings and limits of the evidence.
- [ ] Complete the recovery and session screens and capture the two-tab browser evidence using synthetic identities and an isolated nonproduction test target.
- [ ] Verify live delivery of each Phase 5 notice from the approved Resend sender to controlled inboxes. Confirm the recipient, rendered content and audit outcome.
- [ ] Obtain accountable production signoff on the proposed 180-day security-event retention, including access, backup handling and expiry.
- [ ] Rehearse traffic gating, removal of prior writers, consistent configuration across instances and a rollback that preserves Phase 5 security controls.

## Acceptance checks

| ID | Planned automated evidence |
|---|---|
| P5-01 | Supertest and Atlas exchange a password proven challenge with one valid code, race the same and different codes against separate challenges, check no second code is consumed while replacement is live, reject wrong user, unverified email, factor mismatch, nonactive membership and invitation onboarding. |
| P5-02 | Exercise challenge kind and user, membership and factor binding on setup, confirmation and CSRF retrieval, including requests with both cookies present. Deny access to full session routes. Check stale and orphaned slots, repeat setup without expiry extension, denial exactly at `expiresAt` while the row still exists, consumed challenge replay, and unchanged old factor on abandonment. |
| P5-03 | Reject a code from the old factor and expired or incorrect pending-factor proof. Verify the old factor remains active before commit and after injected rollback. Race two fresh confirmations and assert exactly one committed promotion, consumed challenge, complete old code set invalidation, ten new individually salted hashes, one plaintext response and one new full session. Verify prior sessions across businesses end and unrelated users stay unaffected. Test lost response and new factor sign in. |
| P5-04 | Verify login, pending proof completion and live access when a user has a mandatory role in one business and a receptionist role in another. Assert a password only session cannot bypass a globally active factor. Preserve initial enrollment, invitation, staff and password reset requirements. No complete-loss override route or operator shortcut is exposed. |
| P5-05 | Verify canonical entropy shape, unique salts, no plaintext persistence, conditional code reuse denial and one active set. Regenerate after password plus TOTP reauth, race the same grant, and prove old codes and in-flight replacement proofs fail while the factor and current session remain live. |
| P5-06 | Exercise password only eligible receptionist and enrolled factor paths. Deny invalid password and reused, stale or blocked code. Race reauth against logout and Phase 4 mutations. Verify old cookie and old CSRF fail, deadlines never extend beyond the original absolute expiry, and the fresh grant ends at the earlier required bound. |
| P5-07 | Assert stable timestamp and ID tie-break paging, bounds, scope-bound cursor rejection, expiry and history filtering, projection redaction, no writes and no idle extension. Capture Atlas query plans for both first and subsequent pages with representative synthetic fixtures. |
| P5-08 | Revoke current and noncurrent own sessions and assert the empty `204` cookie contract. For bulk, reject missing, stale, exactly ten-minute-old or unrelated proof, password-only proof when TOTP applies, and proof that expires before commit. Accept current password and fresh TOTP where required. Preserve the exact current session and its CSRF, and prove other businesses' sessions and pending proofs remain valid. |
| P5-09 | Check owner and manager matrices with staff, receptionist, mixed roles, self, foreign and missing targets. Race target promotion and actor revocation against admin action. Assert scoped denial, idempotent retained no-op and preservation of other businesses. |
| P5-10 | Race membership role and status writes with login completion, replacement and session rotation. Prove scoped transactional revocation and global status revocation, identical ledger after rollback, and owner invariants under concurrent changes. Check no terminal proof returns on reactivation. |
| P5-11 | Drive malformed DTO, oversized JSON, unapproved Origin and invalid CSRF at every write family. Verify trusted proxy behavior, IP first admission, shared challenge counters, two processes hitting the same MongoDB limiter, rolling active factor lockout across routes, numeric retry headers, and fail closed storage and worker saturation. |
| P5-12 | Assert recovery-code use, replacement and each effective Phase 5 revocation write security history with the mutation and attempt one notice after commit. Confirm membership history changes only for role or status transitions. Test no duplicate event or notice on retries, no send on rollback, a sanitized skipped outcome without verified email, and safe data in logs and mail metadata. Use capture, delay and failure fakes and verify stable HTTP outcomes and safe provider retry keys. |
| P5-13 | Model recovery and multi-tab refresh with actual HTTP cookies. When frontend integration lands, run a two-tab browser check for restricted navigation, rotation, no automatic replay, local code save, current revoke and accessible expired state. Verify no analytics or cache receives a secret. |
| P5-14 | Verify all 39 index definitions and the two checksums before and after a transaction probe and run-owned fixtures. Compare full ledger and unrelated sentinels. Confirm no Phase 1–4 contract changes outside the approved global factor and lifecycle behavior. |

## Verification sequence

1. Run unit tests for factor state, code proof, cursor, scopes, rate counters and safe events.
2. Run offline Supertest for all Phase 5 routes and the Phase 1–4 HTTP regression.
3. Get fresh authorization for an exact disposable retaining `salon_test_<runid>` database. Use the dedicated test URI. Guard URI path, driver database and expected name, and compare against the application target without connecting to it.
4. With automatic indexing disabled, verify all existing definitions and both ledger rows. Run the insert-and-abort probe. Prove the partial unique active and pending slot handoff before enabling replacement. Use fixtures owned by this run, compare unrelated sentinels, and clean up only tracked IDs and keys. If the transaction or query-plan gate fails, stop and report it before a schema decision.
5. Run typecheck, both linters, both production builds and `git diff --check`. Verify internal links and this criterion map. Write actual results, test counts, target and blockers to `docs/verification/spec-0004-phase-5-implementation.md`.
6. Production requires a configured and verified mail sender, the frontend handoff above and production audit retention signoff. Keep delivery and browser evidence separate from mocked transport and HTTP evidence. Complete factor-loss support recovery is outside this phase.

### Commands for implementation verification

Run from the repository root after adding the named Phase 5 suites:

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-factor-sessions.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

Run from `backend/` only after the target has been explicitly authorized:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = '<exact authorized salon_test_<runid> name>'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts test/auth-password-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
```

The existing onboarding suite requires `salon_test_002`. Run it separately only if that exact target is authorized for this implementation:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts
```

| Baseline migration | SHA-256 |
|---|---|
| `0001-core-indexes` | `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc` |
| `0002-auth-indexes` | `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870` |

See the [Phase 1 baseline evidence](spec-0004-phase-1.md) and [retaining database safeguards](../database-verification.md).
