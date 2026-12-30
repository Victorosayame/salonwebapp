# SPEC 0006 Phase 3 implementation

Phase 3 implements transactional holds, direct and assisted booking, hold conversion and verified appointment lookup. The developer approved holdInputFingerprint and strict holdIntent storage before implementation. No new dependency, collection, index, backfill or migration record was introduced. Production release readiness remains open.

## Transaction architecture and fencing

BookingService resolves the trusted business from configured DEFAULT_BUSINESS_SLUG for public requests or the current authenticated context for protected requests. Clients cannot supply business ownership, authoritative prices, assignment durations or initial appointment status.

Each candidate acquisition transaction takes actual writes in the approved order. Business catalogueWriteVersion contends on the authoritative business document. Selected staff and applicable actor user documents are locked in ObjectId order with active and verified identity checks and internal version increments. The linked active STAFF membership and applicable actor membership are then locked in ObjectId order. The scoped staff schedule is updated conditionally on its observed version, incrementing reservationFence without changing the schedule ETag.

The transaction reads current business settings, categories, service prices and policies, profile status, active assignments, memberships, verified users and calendar rules through the same session. It calculates the complete ordered service sequence and occupied quarter hour set, intersects the existing working windows and exclusions, checks notice and horizon, and checks existing appointments and live reservations. Public availability is never accepted as proof of eligibility or ownership.

Specific selection examines only the requested profile. ANY enumerates active profiles in sortOrder then ObjectId order, up to the established 200 candidate resource limit. Each attempt resolves that candidate's full sequence independently. A slot or candidate eligibility conflict aborts that attempt before trying another in a fresh transaction. Inactive selected accounts are candidate failures, while failure of the requesting actor's identity remains an authorization failure. Hold conversion uses only the actual held profile and never falls back to another professional.

The shared runTransactionWithRetry helper still delegates transient work and ambiguous commit handling to the installed MongoDB driver. Its new optional timeout parameter leaves existing authentication callers unchanged. Booking bounds callback execution to five attempts with 50, 100, 200 and 400 millisecond waits and sets a 15 second driver transaction deadline. Unknown commit recovery checks the scoped operation winner before returning a retryable failure. No provider or mail operation runs inside a transaction.

Structured transaction logs contain a server request id, operation, attempt count and controlled result code. They contain no retry key, proof, customer contact or raw driver error. HTTP correlation ids come from the established request id helper.

## Approved hold intent schema

| Field | Storage and rule |
|---|---|
| holdInputFingerprint | Server SHA 256 of normalized original intent and actor scope. Immutable. Required on new HOLD anchors. |
| holdIntent.serviceIds | Ordered ObjectId array with one to 16 entries. Order and repetitions remain significant. |
| holdIntent.selection | Original SPECIFIC or ANY mode. |
| holdIntent.requestedStaffProfileId | Required only for SPECIFIC, and must match the actual anchor owner. Null for ANY. |
| holdIntent.startAt | Requested service start as an aligned UTC Date. Distinct from the occupied first slot, which can include a before buffer. |

The parent holdIntent is strict and immutable after creation. The actual assigned professional remains the existing reservation staffProfileId. No second assigned professional field is introduced. Only the earliest slot is an anchor and carries original intent metadata. All rows carry the resolved fingerprint, ownership group, version and common expiry. These rows and their anchor commit atomically.

holdInputFingerprint identifies the original request. holdRequestFingerprint binds that request to the resolved professional, ordered assignment ids, names, fixed prices, durations, buffers, resolved deposits, timezone, confirmation mode and complete slot set. reservationId and the unique staff quarter hour keys establish ownership. The fields serve separate purposes.

Legacy holds missing required intent fail with a controlled conflict and require a new hold. They are not backfilled or inferred from occupied duration. Malformed intent, changed client intent, changed professional, inconsistent rows, invalid signatures, superseded versions and expired grants cannot convert.

## Hold and booking lifecycle

A new hold expires five minutes after server issuance. Identical active retries return the same group, expiry and proof scope. Expired same key groups are removed in a bounded cleanup transaction before a new acquisition, so reuse does not depend on releasing a unique key within an uncommitted delete. New occupied keys are acquired atomically. Existing expired rows on those keys can be conditionally replaced, comparing tenant, staff, slot, old reservation id, HOLD state and expiry. The fresh group id defines a new logical hold with its own immutable intent.

Reclamation never matches BOOKED rows. A release proof matches its exact business, reservation id, fingerprint, version and expiry. A stale client's release cannot match a new owner. TTL remains eventual cleanup only.

Conversion reconstructs intent from the authoritative anchor, revalidates all source inputs under fences and compares the current resolved fingerprint. Changed price, duration, buffer, deposit, staff display or confirmation terms produce 409 HOLD_TERMS_CHANGED and require reconfirmation. The client can explicitly release its old hold and obtain a fresh preview and hold. No amount is silently substituted or marked paid.

Conversion checks the complete expected slot set and updates all rows conditionally with state HOLD, the exact proof expiry, fingerprint and version. Expiry must be greater than fresh application time and MongoDB $$NOW at the ownership write. Partial counts abort the transaction. Appointment insertion and conversion to BOOKED commit together. BOOKED rows have appointmentId and expiresAt null, preserving them independently of temporary TTL.

Direct creation allocates every occupied quarter hour and inserts the appointment in the same transaction. Every committed record snapshots service and assignment identities, category and service names, fixed NGN prices, selected durations, buffers, resolved per service deposit policy, staff display name, timezone and confirmation mode. All money is integer kobo. Financial counters remain zero.

With no unmet required deposit, MANUAL starts PENDING and AUTOMATIC starts CONFIRMED. Unmet required deposits start PENDING_PAYMENT in either mode. Optional deposits never prevent automatic confirmation. Pending visits keep their BOOKED rows until an explicitly authorized later lifecycle action. No payment provider or payment evidence writer is implemented.

## Reverse writer coverage

The existing catalogue and assignment writers already contend on the business document, and membership and user writers already contend on their authoritative documents. Booking now takes the matching real writes.

SchedulingService now checks unresolved future and ongoing appointments under its business write before replacing business hours or staff schedules. It evaluates complete occupied spans against proposed windows, including visits beyond today's booking horizon. Incompatible changes return 409 SCHEDULE_HAS_FUTURE_APPOINTMENTS and roll back the edit. Compatible changes retain the original snapshots.

StaffService applies the same approved conflict protection to routine profile deactivation. Security membership suspension and global user deactivation remain immediate. They preserve appointment and reservation records and prevent new eligibility. Phase 4 must supply the management listing, exception review and explicit resolution workflows. No appointment is silently moved or cancelled.

## API contracts

All routes use /api/v1 and Cache-Control no-store. DTOs reject unknown fields and oversized or malformed structures.

| Route | Input and response |
|---|---|
| POST /public/appointment-holds | Idempotency-Key header and ordered serviceIds, a specific staffProfileId or staffSelection ANY, and explicit offset startAt. Returns reservationId, actual staffProfileId, occupied bounds, expiresAt and signed holdToken. |
| DELETE /public/appointment-holds/:id | X-Booking-Hold-Token. Conditionally releases only that HOLD group and returns an idempotent acknowledgement. |
| POST /public/appointments | Idempotency-Key, customer object with name, phone and optional email, plus either intent or reservationId with X-Booking-Hold-Token. An optional echoed intent on conversion is checked against stored intent. |
| POST /admin/appointments | Session, CSRF and current OWNER, MANAGER or RECEPTIONIST permission. Same creation body plus source STAFF or WALK_IN. Controlled CUSTOMER_REQUEST or WALK_IN override reason can bypass public notice and horizon only. |
| GET /public/appointments/:reference | Valid X-Appointment-Access-Token or authenticated customer ownership in the trusted business. Returns a minimal appointment view and never reissues a grant. |

Public guest creation needs no user or membership. Existing authenticated public customers require a current CUSTOMER membership. Ambient session cookies trigger normal authentication and CSRF checks for writes. Malformed or ambiguous cookies cannot downgrade to anonymous guest access. Staff use the protected assisted channel.

Guest name is trimmed, phone uses the existing strict Nigerian and international E.164 normalizer and optional email is lowercase. Creation returns reference, actual staff, status, timing, safe service snapshots, integer totals and the guest access token when applicable. Responses omit customer contact, membership and user identities, raw hashes and reservation internals. Signed credentials are returned only to their intended creator or authorized replay caller, not through unauthenticated reference lookup.

The existing RateLimitService gains bookingHold and bookingCreate defaults of 10 requests per IP per minute and bookingLookup at 30 per minute. The hold policy also covers release. Overrides use the existing AUTH_RATE_LIMIT_POLICIES_JSON configuration. Trusted origin CORS permits Idempotency-Key, X-Booking-Hold-Token and X-Appointment-Access-Token. Booking JSON bodies have an 8 KB limit, and malformed input errors never echo submitted credentials or contact fragments.

Expected errors include 400 INVALID_BOOKING_INPUT or INVALID_IDEMPOTENCY_KEY, 401 invalid session or proof, 403 role or CSRF denial, 404 hidden lookup or business, 409 slot, policy, idempotency, intent, terms, expiry or consumption conflicts, 429 with Retry-After and 503 dependency, configuration, capacity or retry failure.

## Idempotency and credentials

Retry keys must be canonical unpadded base64url with at least 16 decoded random bytes and at most 128 characters. The server stores only a SHA 256 digest scoped by business, guest or authenticated actor, and operation. Canonical create fingerprints preserve normalized contact, source, override and either ordered direct intent or the reservation id and submitted hold token digest, including any optional echoed intent. Matching retries return the original winner. Different normalized payloads return 409 IDEMPOTENCY_CONFLICT. ANY replay preserves the originally assigned professional.

Hold input fingerprints preserve original service order, mode, requested profile and UTC start separately from resolved terms. Replaying an active hold does not resolve a different professional or extend expiry. A retained consumed anchor returns HOLD_ALREADY_CONSUMED. An expired key can identify a new logical hold only after old anchor cleanup.

HMAC proofs encode key id, purpose, business, subject, version, absolute expiry and applicable fingerprint. HOLD subjects are reservation ids and carry the resolved fingerprint. APPOINTMENT subjects are appointment ObjectIds. Purpose separation prevents cross use. Signature encodings are canonical and comparisons use timingSafeEqual.

Guest grants begin at version 1 and expire exactly 30 days after appointment end. Revocation increments the stored version. A matching create replay issues only an active unexpired original version 1 grant. It never extends expiry or restores a revoked privilege. Reference alone grants nothing. Tokens travel in proof headers and are never stored in plaintext or placed in route paths.

GUEST_ACCESS_TOKEN_CURRENT_KID and GUEST_ACCESS_TOKEN_KEYS_JSON configure a server only keyring of 32 byte keys. No keys were written to local environment files. Tests use an isolated in memory keyring. Missing keys disable booking routes with BOOKING_NOT_CONFIGURED while preserving existing authentication and advisory availability. Partial or invalid key configuration fails startup. With keys configured, BookingService startup verifies the existing managed index and migration baseline and performs the established aborted transaction probe before accepting traffic. Rotation must retain old verification keys through the latest expiry of every issued grant, including future appointments.

## Verification implementations and commands

| File | Evidence |
|---|---|
| backend/src/appointments/booking.spec.ts | Ordered SPECIFIC and ANY intent normalization, strict schema bounds and immutability, scoped retry digest consistency, purpose separation, tampering, exact expiry equality and optional signing configuration. |
| backend/test/booking.e2e-spec.ts | Guest DTOs, forbidden authoritative input, authenticated assisted creation and CSRF, malformed cookies, sanitized and bounded JSON, trusted CORS proof headers and admission before service execution. |
| backend/test/booking-persistence.e2e-spec.ts | Real holds and conversion, competing writes, fingerprints, snapshots, incomplete or stale holds, expiry orderings, rollback, transient and commit retry, status and payment boundaries, grants, staff assistance and the actual writer fence matrix. |
| backend/test/booking-fixture.ts | Schema validated fictional business, catalogue, staff, schedules, users and memberships on salon_test_002, including startup verification and fixture scoped failure cleanup. |

The live matrix forces booking first using an appointment insert barrier after fences and slot writes. It exercises real catalogue, staff, calendar, membership and user mutation services or repositories. Edit first tests hold an authoritative mutation transaction open, start the real booking operation, commit the edit and verify current data or rejection. These tests prove the persistence writer contract, rather than claiming new management UI or global session invalidation workflows. Existing auth retaining tests supply the separate operational regression.

From the root in PowerShell on Node 24.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/appointments/booking.spec.ts
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/booking.e2e-spec.ts test/availability.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run typecheck --workspace=salon-api
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
git diff --check
```

From backend with AUTH_PERSISTENCE_TEST_DATABASE set to salon_test_002 and AUTH_PERSISTENCE_REQUIRED set to 1, using only the existing dedicated URI from the ignored root environment file.

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/booking-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/booking-persistence.e2e-spec.ts --testNamePattern 'creates a complete ordered'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/booking-persistence.e2e-spec.ts --testNamePattern 'protects guest grant|resolves confirmation'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/booking-persistence.e2e-spec.ts test/availability-persistence.e2e-spec.ts test/appointments-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/booking-persistence.e2e-spec.ts test/auth-onboarding-persistence.e2e-spec.ts test/service-catalogue-persistence.e2e-spec.ts --testNamePattern 'creates a complete ordered|uses the exact five|allows one winner|expiry commits before|arbitrates expiry|rolls back transient|provisions only one owner|links and activates real staff|onboards a manager with TOTP|catalogue retaining'
```

## Actual results and corrections

The first focused unit run passed 11 tests and the first HTTP boundary suite passed 12. The full unit regression passed 169 tests across 29 suites. Offline HTTP regression passed 70 tests across ten suites. Workspace typecheck, frontend lint and both production builds passed during implementation. The expanded retaining run passed all 40 cases across booking, availability and persistence. The final changed path and auth/catalogue regression passed 10 selected cases across three suites, with 35 unrelated or already covered cases intentionally filtered. The startup verification, database expiry conditions and inactive account ANY fallback were included. Final backend typecheck, lint and rebuild passed after the source corrections. The additional registered ownership and deposit state run passed both selected cases, with 32 already covered cases filtered. The final focused unit and shared transaction helper run passed 14 tests, including the configured public tenant guard. Final HTTP boundary rerun passed all 12 cases. Formatting, local document file links and git diff whitespace checks passed.

The first retaining setup failed on the fictional category's missing required sortOrder, before creating booking data. That fixture was corrected and partial setup failure cleanup was added. The next full retaining run passed all 25 original booking cases, including live race and rollback checks. A separate narrow conversion run passed one case with the other cases intentionally filtered. The expanded matrix adds staff schedule and routine deactivation orderings, separate conversion keys, explicit expiry first, superseded and substituted holds, and driver retry injection.

Review corrected ANY prematurely stopping on an inactive selected staff account, while preserving denial for an inactive requesting actor. It also corrected public session routing to keep the configured public business authoritative and reject a mismatched authenticated tenant, with a focused regression. It also added a database $$NOW predicate at conversion and takeover, strict signature encoding checks, complete hold response bounds, configured startup verification and controlled correlation logging. TypeScript caught the inferred UUID template type on correlation ids, corrected with an explicit string type. ESLint caught test method binding and enum typing issues, corrected without weakening checks.

Automatic approval review blocked a final live command because of a usage limit. It did not execute or identify the action as unsafe. After the developer instructed continuation, the authorized live command started successfully. No approval check was bypassed.

## Database preservation and acceptance

The harness refuses any target other than salon_test_002 and refuses the ordinary application URI. It compares all 57 managed index definitions and all six migration records and checksums before and after cleanup. Only generated fixture business and user ids are removed or reset. Collections and the migration ledger are retained. No new manifest or migration entry is present. Anchor fields do not change declared index definitions.

Phase 3 supplies creation and hold portions of AC-1 through AC-6, AC-9 through AC-20. Cancellation and rescheduling AC-7 and AC-8, and the later lifecycle portions of AC-11 and AC-15, remain Phase 4 obligations. Acceptance of the entire numbered specification is not claimed by this phase alone.

## Phase 4 handoff and remaining release risks

Phase 4 owns protected appointment lists and management exception review, confirmation, cancellation, rescheduling, service start, completion and no show actions. It must use expected event versions, immutable history and transactional reservation changes, and preserve payment evidence when SPEC 0007 exists. Generic service snapshot edits are currently blocked. Staff changing reschedules need a dedicated controlled path that records former assignments and durations in scheduleHistory while retaining original pricing, buffers and deposit policies. Pending manual and deposit visits are retained and identifiable by persisted status, but management resolution screens and actions are not implemented by Phase 3.

Security suspension preserves visits and their reservations. Phase 4 must expose affected visits to tenant scoped management and provide explicit resolution without delaying suspension or silently modifying the visit. Compatible calendar changes retain existing snapshots, and incompatible edits already reject with 409.

Guest grant recovery and later rating submission policy remain outside this phase. No payment provider, rating, cancellation or rescheduling workflow or frontend booking interface was implemented. Existing public directory bookingEligible flags remain unchanged pending the public booking interface contract.

Booking signing keys must be configured before enabling routes. All four SPEC 0004 production gates remain open for trusted HTTPS browser verification, live Resend delivery, production audit retention approval, and coordinated deployment and rollback rehearsal. The changed booking writers, optional key configuration and new CORS headers must be included in that rehearsal. No commit or push was performed.

## Verification manifest preservation

The fresh compiled manifest checksums must match the accepted baseline below. Retaining preflight and postflight verify the actual index names and options and compare all six ledger rows without modifying them.

| Manifest | SHA 256 |
|---|---|
| coreIndexManifest | 9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc |
| authIndexManifest | e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870 |
| spec0005IndexManifest | 131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd |
| staffIndexManifest | 6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807 |
| scheduleIndexManifest | b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4 |
| appointmentIndexManifest | 542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407 |

From the root after build.

```powershell
node -r reflect-metadata -e "const m=require('./backend/dist/database/core-indexes');const h=require('node:crypto');for(const k of ['coreIndexManifest','authIndexManifest','spec0005IndexManifest','staffIndexManifest','scheduleIndexManifest','appointmentIndexManifest'])console.log(k,h.createHash('sha256').update(JSON.stringify(m[k]())).digest('hex'))"
```

Changed source includes the new booking service, crypto, DTOs, controllers, module and appointment impact guard, the reservation schema, optional transaction deadline support, signing environment validation, HTTP setup, rate policies, AppModule wiring and the two affected management writers. Tests include the new unit, HTTP and retaining booking suites and fixture helper, plus updated earlier hold fixtures. Documentation updates include the canonical spec, readiness report, architecture contracts, docs index and this report. Package manifests and package-lock.json are unchanged.
