# SPEC 0004 Phase 3 readiness and verification

**Readiness:** The approved Phase 3 workflows passed implementation verification on the retaining Atlas target. The final policy uses local password input validation and Argon2id. See the [implementation report](spec-0004-phase-3-implementation.md) for test results and release dependencies.

## Evidence reviewed

- SPEC 0002 defines the transaction probe, controlled index deployment and immutable migration ledger. SPEC 0003 already supplies the bootstrap transaction, global email uniqueness, scoped membership uniqueness and owner protection.
- Phase 1 recorded 39 named indexes and the immutable checksums for `0001-core-indexes` and `0002-auth-indexes`. Phase 2 retained those indexes and records after its 10 live tests on `salon_test_002`. See the [Phase 1 evidence](spec-0004-phase-1.md#2026-12-06-authorized-live-run-after-the-access-correction) and [Phase 2 evidence](spec-0004-phase-2.md).
- The current auth schemas already define the pending invitation slot, purpose-specific email verification slots, TOTP partial indexes and expiry indexes. Phase 2 login rejects invited memberships and lacks the exact invitation challenge binding approved for this phase.
- The API role and route reconciliation follows the [original readiness review](spec-0004-readiness.md). Positive staff activation with real profile data depends on SPEC 0005.

## Verification checklist for implementation

| Coverage | Evidence to collect |
|---|---|
| P3-1, owner provisioning | Unit test approved password input and no credential leakage. Atlas tests verify atomic bootstrap, sequential and concurrent duplicate rejection, existing global email rejection, and a failure after a staged write that rolls back every record. HTTP verifies that the bootstrap route is absent. |
| P3-2, email verification | HTTP and Atlas prove initial proof, resend rotation, generic 202 for eligible/ineligible cases, exact expiry, token replay, changed email or membership rejection, wrong-purpose denial, concurrent confirmation and concurrent resend. Assert one active verification slot and one eligible confirmation. |
| P3-3, admin invitation policy | Test creation, list filters and pagination, resend, revocation, live inviter suspension, all permitted and denied role sets, mixed roles, and foreign IDs. Prove owner assignment is denied and last-owner tests still pass. |
| P3-4, acceptance | Test new identity with initial password, existing identity with correct and incorrect password, already verified global identity, revoked/expired invite, replay and foreign business. Race simultaneous acceptance and same-address creation. Assert one accepted transition, one scoped membership and one committed verification mail. Test rollback after conditional proof update. |
| P3-5, activation | Drive first owner and invited manager through verification and TOTP, invited receptionist through password-only activation, and an invitee with an existing factor through the Phase 2 proof route. Check `/auth/me` denial before activation, invitation binding across expiry and reissue, TOTP replay, challenge ownership, one-time recovery-code delivery, membership history and one session on successful completion. Prove missing or foreign profile denial and test the positive profile branch through a fake. |
| P3-6, cross-cutting | Test CSRF and Origin, input bounds, rate limits and numeric `Retry-After`, dependency outage, redaction, no mail on rollback, stable public responses on mail failure, and retry behavior. Check query plans, TOTP partial unique constraints, all 39 named indexes and full ledger equality before and after fixtures. |
| P3-7, canonical route and authority | Assert creation succeeds through the canonical route only. Assert obsolete creation paths are absent. Reject supplied inviter IDs, business IDs and actor roles. Test owner and permitted manager, mixed role denials, inactive actors, and foreign acceptance even with a valid token from the other business. |
| P3-8, new identity on resend and reissue | On Atlas, assert replacement uses a new ID and credential, retains the membership, and invalidates the prior invite, email token and challenges. Race resend with acceptance, reissue or activation. Assert one pending slot. Inject a failure after retiring the old row and verify complete rollback and no mail. Test expiry before and after TTL cleanup. |
| P3-9, exact challenge binding | Reject superseded, revoked, expired, missing, wrong-email, foreign-business and already consumed invitation proofs. Race completion and assert a single consumed challenge, history event and session. Inject an activation failure after consumption and verify rollback. Confirm null or absent invitation binding works for first-owner and existing-user flows, and cannot activate an invited membership. |
| P3-10, protected operator CLI | Verify no echo, arguments and environment cannot supply a password, terminal failures leave state untouched, and the password is absent from stdout, stderr and logs. Assert unpermitted or repeated bootstrap fails, concurrent requests create one business and membership, and a stored hash verifies as Argon2id. |
| P3-11, local password policy | Exercise both entry points with the 12 and 128 code point boundaries, too short and too long inputs, control characters, ill-formed Unicode, and accepted spaces, symbols and Unicode. Confirm the exact value verifies against its Argon2id hash, invalid inputs cause no password writes, and an existing hash is preserved. Confirm validation runs without a password dataset or external lookup. |

## Commands and result recording

Run from the repository root after implementation. The two Phase 3 test files below are planned deliverables. Codex runs the commands and records actual outcomes, counts, target name and any failed or skipped case.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath test/auth.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

For the live command, first obtain explicit authorization for the exact disposable target. Load the dedicated `AUTH_PERSISTENCE_TEST_MONGODB_URI` in a local environment file or process environment. Confirm the URI path, driver database and separately configured expected database all match. Compare the application database locally and fail closed if it matches. Run from `backend/`:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = '<exact authorized salon_test_<runid> name>'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/auth-onboarding-persistence.e2e-spec.ts test/auth-session-persistence.e2e-spec.ts test/auth-persistence.e2e-spec.ts
```

The retained target must already have the approved indexes and ledger. Verify exact index definitions and snapshot the full ledger before fixtures. Run the SPEC 0002 insert-and-abort probe. Register fixture IDs or selectors before each write so interrupted setup can be cleaned safely. Delete only run-owned fixtures, including rate buckets and events. Compare the full migration ledger, the index definitions and any test-owned sentinel records after cleanup. Keep automatic indexing disabled. Use the retaining auth harness as the reference, without the separate core suite's destructive teardown.

## Live readiness probe

On 2026-12-07, ran twice from the repository root using the dedicated URI in the local environment. The second run included revocation of a superseded unused email proof and verified its rollback. Both runs exited 0.

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
node --env-file=.env docs/verification/phase-3-invitation-probe.cjs
```

The [probe](phase-3-invitation-probe.cjs) follows the retaining auth harness. It reuses the compiled verify-only index runner, transaction probe and retry helper. It checks the exact URI and driver database before connecting, compares the application target locally and restricts cleanup to registered fixture ObjectIds. The readiness run predated the application schema update and used a driver insert for the proposed challenge reference on run-owned synthetic proof. The [implementation report](spec-0004-phase-3-implementation.md) records the later application checks.

| Requested test | Observed result |
|---|---|
| 1. Initial invitation | Invitation and `INVITED` membership committed together. |
| 2. Reissue | Retiring the old `PENDING` record and inserting its replacement committed under `auth_invitation_pending_unique`. Exactly one pending slot remained. |
| 3. New ID | Replacement had a different ObjectId and selector and retained the same membership. |
| 4. Superseded invitation | Prior token failed scoped acceptance. The second run also verified the old unused email proof was revoked. |
| 5. Old challenge | Superseded challenge failed the activation check. |
| 6. New challenge | Synthetic verified replacement challenge activated the membership once. Replay failed. |
| 7. Single active membership | `membership_business_user_unique` rejected a duplicate business/user membership with code 11000. One active row remained. |
| 8. Concurrent acceptance | Two transactions produced one acceptance and one rejection. Membership stayed `INVITED` until activation. |
| 9. Rollback | Injected failure after retiring the old invitation and revoking proof left old invitation, challenge and unused email proof intact, with no replacement row. |
| 10. Tenant isolation | The valid replacement credential failed acceptance from the foreign business context. |

Preflight verified 39 required indexes, both migration records and an insert-and-abort probe. Postflight verified all 39 indexes and exact migration-ledger equality. All registered fixture IDs were absent. No database or index conflict was observed in the tested handoff.

This is data-layer evidence. It uses fictional scoped identities and seeds synthetic password and email proof state. It does not exercise the future HTTP endpoints, actual factor or email verification, creation of a real session, reissue after TTL cleanup or production delivery. The full checklist and TOTP transition tests remain open.
