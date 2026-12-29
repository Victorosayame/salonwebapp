# SPEC 0006 Phase 2 availability implementation

Phase 2 adds the advisory public availability endpoint and professional selection. The accepted Phase 1 persistence baseline is unchanged. No migration, schema change or dependency was added. Booking transactions and reservation allocation remain Phase 3 work.

## Algorithm

1. Validate the query and exactly one professional choice before reading business data. Resolve the active business from DEFAULT_BUSINESS_SLUG. Reject an unavailable service or inactive category with a uniform 404. Client business ownership is never accepted.
2. Resolve active professionals, active same business STAFF memberships and verified active global users with the established directory eligibility checks. Require a configured schedule in the business timezone and an active assignment for every ordered service. Repeated service ids retain their positions and durations. Specific selection considers only that professional. ANY sorts by sortOrder then ObjectId and considers each candidate's own assignments.
3. Load the authoritative fixed service prices, buffers and resolved deposit policies. Business defaults apply to INHERIT. Return the selected assignment's duration. Percentage deposits use exact BigInt intermediates with half up kobo rounding. Reject unsafe totals. No amount is reported paid.
4. Read BOOKED reservations and HOLD reservations whose expiresAt is strictly greater than captured server time. An expired hold at equality is free even when TTL has not removed it. Read overlapping noncancelled appointments as a conservative fallback, including earlier occupied starts crossing the query boundary. Completed and no show visits preserve their occupied interval. Project only the staff id and interval internally.
5. Group, sort and merge occupied intervals per professional. Calculate ordered duration with the larger adjacent service buffers at each join, plus outer before and after buffers. Reuse effectiveWorkingWindows to intersect business and staff calendars and subtract breaks, closures and leave. Require the full occupied span to fit one continuous window.
6. Build a local quarter hour grid once per date using localClockInstants. Reject missing, repeated, unaligned or discontinuous UTC boundaries throughout the occupied interval. Overnight sequences are excluded. Compare start with captured server time plus configured notice. Include today and the following N minus one local dates for a horizon of N days. Clip dates outside that horizon to empty results.
7. For each start, choose the first candidate whose complete interval is available. Use binary search over merged intervals and half open overlap comparisons. Adjacent endpoints remain free. Return that actual professional and candidate specific timing. A different start may select a different professional.

One captured server timestamp controls notice and logical hold expiry throughout a request. Reads are advisory and may observe concurrent changes. They acquire no fences and never establish slot ownership.

## HTTP contract

GET `/api/v1/public/availability` accepts the following query fields. Unknown fields are rejected.

| Field | Contract |
|---|---|
| serviceIds | Comma separated ObjectIds, or repeated query values forming an array, one to 16 entries, order preserved |
| fromDate | First inclusive business local date, YYYY-MM-DD |
| toDate | Last inclusive local date, at most 31 dates including fromDate |
| staffProfileId | Optional specific public profile ObjectId |
| staffSelection | Optional literal ANY, mutually exclusive with staffProfileId |

Example request uses `serviceIds=<serviceId>&fromDate=2027-01-05&toDate=2027-01-05&staffSelection=ANY`.

The JSON response contains advisory true, generatedAt, timezone, currency NGN and slots. Each slot contains UTC startAt, endAt, occupiedStartAt, occupiedEndAt, localDate, localTime, staff id and displayName, ordered services, subtotalKobo and depositRequiredKobo. Each service contains its public id and name, fixed price, selected duration, buffers and resolved deposit mode, source, type, value and calculated amount. There are no customer contacts, appointment ids, tokens, membership ids, account ids, private absence reasons or internal reservation details. Responses use Cache-Control no-store. An eligible professional with no available start, an absent schedule or an unrelated professional id produces an empty slots list.

Malformed queries return 400 INVALID_AVAILABILITY_INPUT. Invalid or oversized date ranges return 400 INVALID_DATE_RANGE. Unavailable business or catalogue entries return 404 AVAILABILITY_NOT_FOUND. Resource bounds return 503 AVAILABILITY_CAPACITY_EXCEEDED without a partial result. The existing RateLimitService and trusted ingress handling apply the new availability policy, default 60 requests per IP per 60 seconds. Operators can override it through the existing AUTH_RATE_LIMIT_POLICIES_JSON setting. The inherited error codes are AUTH_RATE_LIMITED with Retry-After for 429 and AUTH_DEPENDENCY_UNAVAILABLE for rate store failure. AuthExceptionFilter supplies the established safe error envelope and requestId.

## Files and boundaries

The new availability DTO, reader, pure domain calculation, service, controller and module live under backend/src/appointments. AppModule imports AvailabilityModule. The existing rate policy registry gains only the availability entry. Database schemas, index manifests, migration source and package manifests are untouched.

The reader uses native typed MongoDB collections through the existing connection. Tenant filters precede every business owned query. Global user reads use only ids taken from those scoped memberships and project ids only. Response mapping selects fields explicitly. The directory retains its existing bookingEligible false flag until actual booking enablement. The retaining test uses the real reader and service through the production HTTP setup, with the limiter replaced to isolate booking mutation assertions. The offline HTTP suite exercises the real limiter with a memory admission double.

## Verification coverage

| Implementation | Evidence |
|---|---|
| backend/src/appointments/availability.spec.ts | Twelve pure domain tests cover specific and ANY, stable order and fallback, distinct staff durations, ordered services and buffers, working hours, breaks, partial and full closures, time off, overlap and adjacency, notice equality, local horizon, Lagos midnight, repeated New York clock times, percentage rounding and request dates. |
| backend/test/availability.e2e-spec.ts | Ten HTTP cases cover production setup, safe response fields, cache policy, malformed and oversized queries, forbidden tenant input, professional choice, rate limits and Retry-After. |
| backend/test/availability-persistence.e2e-spec.ts | Four retaining HTTP cases cover real assignments, active identity and membership checks, inactive categories and services, suspended and revoked memberships, missing and mismatched schedules, inactive assignments, account deactivation, real BOOKED slots, active and expired HOLD rows, appointment fallback, foreign ids, privacy and unchanged booking snapshots. |
| Existing suites | Existing authentication, catalogue, scheduling, migration, HTTP and domain tests remain regression gates. |

This supplies the availability and selection portions of SPEC 0006 AC-2, AC-3, AC-9, AC-12, AC-13, AC-19 and AC-20. Creation, concurrency, lifecycle mutation, guest grants and transactional acceptance remain open. Full SPEC 0006 is not complete.

Fixture preparation alone inserts appointments and reservations in the retaining test. The production endpoint contains only reads. The test compares appointments, live reservations and payments before and after queries. Expired holds are excluded from the snapshot comparison because server TTL may remove them independently. Only generated fixture business and user ids are cleaned up. No collection, index or migration record is dropped.

## Commands and actual results

From the repository root in PowerShell on Node 24.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000 --runTestsByPath src/appointments/availability.spec.ts
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/availability.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/auth-password.e2e-spec.ts test/auth-factor-sessions.e2e-spec.ts test/service-catalogue.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
npm.cmd run build --workspace=salon-api
git diff --check
```

The retaining commands run from backend with AUTH_PERSISTENCE_TEST_DATABASE set to salon_test_002 and AUTH_PERSISTENCE_REQUIRED set to 1. Existing dedicated credentials are loaded from the ignored root environment file. The test refuses the ordinary application URI and any other database.

```powershell
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/availability-persistence.e2e-spec.ts
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=180000 --runTestsByPath test/availability-persistence.e2e-spec.ts test/auth-onboarding-persistence.e2e-spec.ts test/service-catalogue-persistence.e2e-spec.ts --testNamePattern 'retaining availability|provisions only one owner|links and activates real staff|onboards a manager with TOTP|catalogue retaining'
```

The full unit run passed 157 tests across 28 suites. Offline HTTP regression passed 58 cases across nine suites. The first successful retaining run passed all four availability cases and verified 57 index definitions plus six unchanged migration records before and after cleanup. Root TypeScript, frontend ESLint and production builds passed. The final retaining regression passed all three suites with eight selected cases passed and seven unrelated cases intentionally skipped by the established onboarding filter. It included the strengthened missing schedule and inactive assignment cases. Compiled checksums for all six manifests match Phase 1. The post-optimization calculation rerun passed 11 cases, followed by 12 passed cases after adding the regression for candidate specific sequences longer than one day. Final backend lint, typecheck and production rebuild passed after that fix. Formatting, local documentation links and git diff whitespace checks passed.

Initial HTTP and Atlas test discovery found an ESM runtime import of Mongoose Connection. Converting it to a type import corrected the defect. TypeScript found raw string enum comparisons in the typed reader, corrected to the established enums. ESLint found two additional enum comparisons in deposit calculation and formatting issues, corrected without changing policies. A final combined retaining attempt was initially blocked by automatic approval review's usage limit and did not execute. After the developer instructed continuation, the authorized retry completed successfully. Final review fixed a case where an ordered sequence exceeding one day for one professional could fail the whole ANY request. That candidate now yields no starts while other candidates retain independent calculation.

## Performance and operational limits

Requests are bounded to 31 local dates, 16 ordered services and 200 active roster candidates. At most 1000 membership rows and 100000 rows from each occupancy source are loaded. The engine permits 100000 candidate start evaluations and returns a controlled 503 on exceeding a limit. These are technical workload limits chosen for this phase, not business eligibility rules. No eligible candidate or result is silently truncated.

MongoDB reads use existing indexes beginning with businessId for staff, service, schedule, membership, appointment and slot filters. Reservation reads bound slotStartAt. Appointment fallback uses occupied overlap to include earlier starts. It may scan more tenant appointment history because occupied bounds have no dedicated index. No additional index is introduced. Reassess with production shaped explain evidence before proposing a migration.

Intervals are grouped and merged once per professional. Overlap checks then use binary search. Timezone resolution happens once per local date grid. Maximum response count is 2976 starts, each with at most 16 service lines. No cache is introduced, so results use current stored inputs. Existing rate limit buckets are the only possible persistence side effect of an actual public request. Booking collections are never changed.

## Phase 3 handoff

Reuse the line resolution and full timing rules, but repeat all eligibility, catalogue, calendar, booking policy and expiry decisions inside the booking transaction. Resolve the trusted business again. Write business, selected user, membership and schedule fences in the established order and use expected revisions. Claim the full unique quarter hour key set. For ANY, abort a losing candidate before trying another in a fresh transaction. Replays preserve the actual winner. Availability never authorizes a hold or guarantees price or capacity.

Phase 3 must supply signed hold and guest proof, immutable authoritative snapshots, idempotency, safe expired group reclamation and conversion, rollback and both commit order race tests. Existing incompatible schedule edit handling and security suspension resolution must be integrated before booking traffic is enabled. No public booking frontend, payment, rating or notification implementation is included here.

All four SPEC 0004 production gates remain open for trusted HTTPS and assistive technology verification, live Resend delivery, audit retention approval, and coordinated deployment and rollback rehearsal. No commit or push is performed.
