# SPEC 0004 Phase 5 implementation and verification

The backend implements the [approved Phase 5 specification](../specs/0004-phase-5-authenticator-and-sessions.md). The [verification checklist](spec-0004-phase-5-readiness.md) defines the complete acceptance matrix.

## Implementation

- Password proof and a single-use recovery code produce a five-minute replacement challenge bound to the global user, membership history and active factor. The old factor remains active until the pending factor proves a fresh TOTP. The winning transaction consumes the challenge, swaps factors, retires the old code set, revokes global sessions and incomplete password proofs, and issues one new session.
- Ten independent 128-bit codes use individually salted Argon2id hashes. Replacement and regeneration return codes once, after commit. Regeneration consumes the same session's recent password and TOTP grant.
- Session listing uses a scope-bound signed cursor and leaves the idle deadline untouched. Self and administrative revocation use the authenticated business. Bulk self revocation keeps the caller's session. Revoking the caller individually clears the session and challenge cookies. Administrative revocation checks the live actor and target roles before the write.
- Reauthentication rotates the opaque credential and derived CSRF proof, preserves the original absolute expiry and caps the grant at ten minutes or the effective session deadline. Sign-in, reauthentication and password change share the active factor's rolling failure state.
- Authorization changes revoke sessions and pending proofs in the membership or identity transaction. Global suspension also revokes outstanding password resets. Security events use the existing store. Notices use the existing Resend-capable mail port after commit, with sanitized delivery audit and an event-derived idempotency key.
- Phase 5 uses existing collections, indexes, migrations and dependencies. The two optional proof and failure state fields need no backfill.

## Executed checks

| Gate | Observed result |
|---|---|
| Jest unit | 101 tests passed across 21 suites. |
| Offline HTTP and contract regression | 40 tests passed across 7 suites. |
| TypeScript | Passed with the root workspace command. |
| ESLint | Backend and frontend passed. |
| Production builds | Next.js and NestJS builds passed on Node.js 24.21.0. |
| Retaining Atlas, Phase 5 and Phases 1, 2 and 4 | 21 tests passed across 4 suites on `salon_test_002`. The run verified all 39 index definitions and the full two-row migration ledger before and after testing. The transaction probe, partial unique pending and active factor handoff, and indexed inventory page queries passed. |
| Retaining Atlas, Phase 3 onboarding | All 4 regression tests passed on rerun on `salon_test_002`. |
| Retaining Atlas, expanded Phase 5 | All 3 Phase 5 tests passed on the focused rerun. This run repeats the Phase 5 tests included in the 21-test retaining run. |
| Documentation | Local links and anchors verified in 8 documents. All 14 acceptance IDs matched the checklist. |
| Diff | `git diff --check` passed. The migration directory and dependency lockfile have no changes. |

Repository root commands

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth-factor-sessions.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

Retaining checks from `backend/` used the explicitly authorized Atlas database `salon_test_002`.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts test/auth-password-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-factor-sessions-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts
```

The initial retaining run timed out during the replacement scenario. The rerun used a longer timeout for that scenario. The initial Phase 3 regression timed out during manager onboarding and a later test read a request ID from overlapping traffic. The Phase 3 test now reads the ID from the tested response and allows additional time for the multi-step onboarding scenario. The Phase 4 reset fixture now marks its two enrolled user's pre-existing sessions as TOTP proven, so that the reset regression starts with sessions that are valid under the approved global factor policy.

## Acceptance evidence

| Criteria | Executed evidence |
|---|---|
| P5-01, P5-02 | Recovery-code race, second code blocked while replacement is live, distinct challenge CSRF with both cookies, full-session denial, resumed setup, expiry before TTL cleanup, stale pending-slot reclamation and consumed challenge denial. |
| P5-03, P5-04 | Real Atlas rollback on audit failure, one successful promotion under competing confirmations, global revocation, unrelated-session sentinel, distinct hashes, and denial of password-only access when a factor exists. |
| P5-05, P5-06 | Code entropy and individual salts, one winner on concurrent regeneration, replay denial, password-only and TOTP reauthentication, old credential invalidation and original absolute expiry. |
| P5-07, P5-08 | Cursor tie-break and cross-business denial, projection, unchanged idle expiry, indexed first and continuation queries, current-session cookie clearing, denial of ten-minute-old proof and idempotent business-scoped peer revocation. |
| P5-09, P5-10 | Manager matrix with a receptionist, mixed privileged roles, self and foreign targets. Scoped membership suspension, global session and reset-token revocation, and reactivation with terminal sessions. |
| P5-11, P5-12 | Input, origin, CSRF, oversized admin body, numeric retry response, combined sign-in and password-change failures enforcing the block in reauthentication, recovery during that block, one committed replacement audit event, captured notices and rollback on an audit failure. |
| P5-13, P5-14 | Real HTTP cookies and explicit challenge CSRF selection. Index and migration ledger comparison, transaction probe, fixture cleanup, session sentinel and earlier authentication regression suites. |

The [release closure matrix](spec-0004-phase-5-release-closure.md) records follow-up verification for race variants, separate limiter processes, recovery worker saturation and deployment dependencies.

## Production dependencies

- Verify the production Resend sender domain and configuration. Run delivery smoke checks for recovery-code use, authenticator replacement, regeneration and session revocation.
- Integrate the owning frontend screens and verify the restricted recovery flow, one-time code screen, stale tab behaviour, session rotation, and accessible expiry and permission states in a browser.
- Confirm production audit retention and the coordinated backend rollout. Earlier writers do not apply the Phase 5 factor or lifecycle fences. Pre-cutover TOTP sign-in challenges lacking a factor ID restart sign-in.

Complete factor-loss support, optional enrollment, routine replacement and authenticator disablement remain deferred under the approved scope.
