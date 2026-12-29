# SPEC 0005: Services, Staff, and Schedules

**Date:** 2026-12-27
**Status:** Development Complete
**Architecture decision:** Stage A accepted for Phase 1 on 2026-12-28
**Depends on:** SPEC 0002, SPEC 0003, and SPEC 0004 development acceptance
**Consumers:** SPEC 0006, SPEC 0007, SPEC 0008, and SPEC 0009

## Summary

Build the catalogue, professional roster, service eligibility, business hours, and staff schedules needed by booking. Categories stay embedded in the business, while services, staff profiles, and staff schedules use the accepted collections. Every active professional must have an active login membership, service prices remain fixed, and each professional's service assignment supplies the appointment duration.

This specification is the canonical SPEC 0005 contract. Development acceptance covers catalogue, staff, schedules and their API integration. [Final development acceptance](../verification/spec-0005-final-acceptance.md)

## Context

Provide tenant safe catalogue and scheduling inputs for the public website and SPEC 0006 without introducing another identity system, an unapproved collection, or appointment behavior.

## Product contract

1. Every active staff member has a login account and an active same business membership.
2. A service has one fixed price across all staff members.
3. A customer may choose one professional or `ANY` eligible professional. Staff selection belongs to SPEC 0006.
4. The business has opening hours and each professional has an individual schedule.
5. The owner manages service categories. Existing manager catalogue permission remains available under the accepted SPEC 0003 role baseline.
6. Duration belongs to the staff and service assignment, not to the service.
7. Commission and payroll are deferred.
8. Optional deposits, NGN, 15 minute boundaries, and the `Africa/Lagos` default remain unchanged.
9. Ratings belong to SPEC 0007. SPEC 0005 only preserves stable staff profile and membership identifiers.

## Scope

1. Embedded business service category management.
2. `services`, `staffProfiles`, and `staffSchedules` persistence.
3. Fixed service prices and service deposit overrides.
4. Mandatory account linkage for active staff through the existing membership and invitation system.
5. Bounded staff service assignments with staff specific durations.
6. Business opening hours, recurring staff schedules, breaks, days off, and date exceptions.
7. Non destructive lifecycle management.
8. Public projections and protected management contracts.

## Non goals

1. No appointment, availability, hold, or slot reservation endpoint.
2. No customer account implementation.
3. No image upload provider or binary storage.
4. No payroll, commission, rating, or performance aggregation.
5. No multi location schedule.
6. No overnight interval input or recurring rules beyond weekly hours and bounded date exceptions.
7. No alternative login, invitation, session, CSRF, or tenant system.
8. No public website screens or full dashboard.

## Options considered

### Fix the accepted model in place

Keep categories embedded, preserve the three accepted SPEC 0005 collections, keep membership as the account authority, and embed bounded duration assignments in profiles.

### Add a staff service assignment collection

This gives each assignment independent database uniqueness and pagination, but expands the accepted domain collection set and migration surface for a relationship that is bounded per profile.

### Keep optional profile accounts and service wide duration

This minimizes document changes but directly conflicts with the approved mandatory account and staff specific duration decisions.

## Decision

### Existing contracts retained

1. Service categories and business opening hours remain bounded subdocuments in `businesses`.
2. `services`, `staffProfiles`, and `staffSchedules` remain the only SPEC 0005 domain collections.
3. `memberships.staffProfileId` remains the authoritative staff profile link. A staff profile does not duplicate `userId` or `membershipId`.
4. The existing partial unique membership index `{ businessId: 1, staffProfileId: 1 }` prevents two memberships from linking the same profile in one business.
5. Protected calls use the live session context and server resolved `businessId`. No SPEC 0005 DTO accepts `businessId`.
6. Owner and manager catalogue permissions retain the accepted SPEC 0003 role baseline. Only an owner may perform a future action that changes ownership or grants owner or manager authority.
7. Public catalogue routes use the existing `/api/v1/public` family. Protected catalogue routes use the existing `/api/v1/admin` family.

### Superseded SPEC 0005 assumptions

1. A staff profile without an account is no longer an active professional. A pending inactive profile may exist only to complete the existing invitation flow.
2. `staffProfiles.userId` is removed from the design because the membership already owns the authoritative user and profile relationship.
3. `services.durationMinutes` is removed. Duration is required on each active staff service assignment.
4. `staffProfiles.serviceIds` is replaced by bounded `serviceAssignments` subdocuments carrying stable assignment identity and duration.
5. No `staffServiceAssignments` collection is introduced. The accepted database collection set remains intact.
6. The proposed `/business/services` and `/business/staff` aliases are rejected. Existing `/admin` resource routes remain canonical.

## Rationale

Fixing the accepted model in place is the smallest design that satisfies the new product decisions. It reuses the existing membership uniqueness boundary and avoids a second account link. Bounded embedded assignments preserve the accepted collection architecture while still giving every relationship a stable id, lifecycle, duration, and version.

## Feature design

### Data models

### Embedded service category

The category is a subdocument in `businesses.serviceCategories` and has a stable ObjectId.

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated once and never replaced |
| `name` | string | yes | Trimmed, 2 through 80 characters |
| `slug` | string | yes | Lowercase safe slug, unique within the business |
| `description` | string | yes | Trimmed, 0 through 500 characters, default empty |
| `sortOrder` | integer | yes | Zero or greater |
| `isActive` | boolean | yes | Defaults true |
| `deactivatedAt` | Date or null | yes | Set when inactive, null when active |
| `version` | integer | yes | Starts at 1 and increments on each change |

The parent business `updatedByUserId` and timestamps record the protected write actor and time. A category is never removed by an application route. Deactivation fails with `409 CATEGORY_HAS_ACTIVE_SERVICES` while an active service references it.

Phase 1 category and service writes take the same business document write in a transaction through an internal `catalogueWriteVersion` counter. This serializes category changes with writes that could create an active child. Older category subdocuments read with version 1 and optional field defaults until first edited.

### Service

Collection name: `services`.

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated and stable |
| `businessId` | ObjectId | yes | Trusted tenant owner |
| `categoryId` | ObjectId | yes | Category in the same business |
| `name` | string | yes | Trimmed, 2 through 120 characters |
| `slug` | string | yes | Lowercase safe slug, unique within the business |
| `description` | string | yes | Trimmed, 0 through 2000 characters, default empty |
| `priceKobo` | integer | yes | Safe integer, zero or greater |
| `bufferBeforeMinutes` | integer | yes | Zero or positive multiple of 15 |
| `bufferAfterMinutes` | integer | yes | Zero or positive multiple of 15 |
| `imageUrls` | string array | yes | At most 8 unique HTTPS URLs, each at most 2048 characters |
| `depositPolicy` | object | yes | Service override defined below |
| `sortOrder` | integer | yes | Zero or greater |
| `isActive` | boolean | yes | Defaults true |
| `deactivatedAt` | Date or null | yes | Set when inactive, null when active |
| `version` | integer | yes | Starts at 1 and increments on each change |
| `schemaVersion` | integer | yes | Starts at 1 |
| `createdByUserId` | ObjectId | yes | Authorized actor |
| `updatedByUserId` | ObjectId | yes | Authorized actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

`depositPolicy.mode` is `INHERIT`, `NONE`, `OPTIONAL`, or `REQUIRED`. `INHERIT` and `NONE` require null `amountType` and `amountValue`. `OPTIONAL` and `REQUIRED` require `FIXED` or `PERCENTAGE`. A fixed value is a safe integer from zero through `priceKobo`. A percentage value is an integer from 1 through 10000 basis points. Deposit calculation and rounding remain owned by SPEC 0006.

Service price is the only staff independent amount. A service contains no duration and no staff price override.

### Staff profile

Collection name: `staffProfiles`. This model is implemented in Phase 2.

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated and stable |
| `businessId` | ObjectId | yes | Trusted tenant owner |
| `slug` | string | yes | Lowercase safe slug, unique within business |
| `displayName` | string | yes | Trimmed, 2 through 120 characters |
| `bio` | string | yes | Trimmed, 0 through 2000 characters |
| `specialties` | string array | yes | At most 20 unique trimmed values, each at most 80 characters |
| `serviceAssignments` | array | yes | At most 100 bounded assignment subdocuments |
| `imageUrl` | string or null | yes | Managed HTTPS URL or null |
| `sortOrder` | integer | yes | Zero or greater |
| `status` | enum | yes | `PENDING`, `ACTIVE`, or `INACTIVE` |
| `deactivatedAt` | Date or null | yes | Required for `INACTIVE` |
| `version` | integer | yes | Starts at 1 and increments on each change |
| `schemaVersion` | integer | yes | Starts at 1 |
| `createdByUserId` | ObjectId | yes | Authorized actor |
| `updatedByUserId` | ObjectId | yes | Authorized actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

Each service assignment contains stable `_id`, same business `serviceId`, `durationMinutes`, `isActive`, `deactivatedAt`, `version`, `createdAt`, and `updatedAt`. Duration is an integer from 15 through 480 and divisible by 15. A profile may contain only one assignment for a service. Reactivation reuses the same assignment subdocument.

An `ACTIVE` profile is operationally eligible only when one live active same business membership references it, includes `STAFF`, and belongs to an active eligible user. `PENDING` supports invitation preparation but is never public or bookable.

### Staff schedule

Collection name: `staffSchedules`. This model is implemented in Phase 3.

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated and stable |
| `businessId` | ObjectId | yes | Trusted tenant owner |
| `staffProfileId` | ObjectId | yes | Same business profile |
| `timezone` | string | yes | Matches the business timezone |
| `weeklyRules` | array | yes | Seven ISO weekday records with bounded intervals |
| `breaks` | array | yes | Bounded recurring break intervals |
| `exceptions` | array | yes | Bounded local date exceptions |
| `effectiveFromLocalDate` | string | yes | Valid `YYYY-MM-DD` business local date |
| `version` | integer | yes | Starts at 1 and increments on replacement |
| `reservationFence` | integer | yes | Starts at zero and is shared with SPEC 0006 transactions |
| `schemaVersion` | integer | yes | Starts at 1 |
| `createdByUserId` | ObjectId | yes | Authorized actor |
| `updatedByUserId` | ObjectId | yes | Authorized actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

Exceptions remain embedded and bounded. A local date supports one `DAY_OFF`, `CUSTOM_HOURS`, or `TIME_OFF` rule. A full day off uses empty intervals, custom hours replace the recurring working windows for the date, and time off subtracts one or more intervals. Business opening hours still bound custom hours. Existing recurring breaks and applicable closures subtract from the resulting windows. Business date closures are embedded in `businesses.closures`. An empty closure interval list closes the entire date.

## Indexes and migrations

### Preserved baseline

The following definitions are immutable:

1. The 39 existing managed index definitions.
2. Migration `0001-core-indexes`, checksum `9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc`.
3. Migration `0002-auth-indexes`, checksum `e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870`.

SPEC 0005 adds independent schema manifests. It must not append SPEC 0005 schemas to `coreIndexManifest()` because doing so would change the recorded `0001` checksum.

### Phase 1 additive migration

Migration id: `0003-services-staff-schedules`. Phase 1 registers the service schema and the following three named indexes. The migration checksum is derived only from the new SPEC 0005 manifest.

| Name | Ordered keys | Options | Purpose |
|---|---|---|---|
| `service_business_slug_unique` | `{ businessId: 1, slug: 1 }` | unique | Stable tenant scoped public identity |
| `service_business_active_category_order` | `{ businessId: 1, isActive: 1, categoryId: 1, sortOrder: 1, _id: 1 }` | none | Public and filtered catalogue order |
| `service_business_updated` | `{ businessId: 1, updatedAt: -1, _id: -1 }` | none | Stable management list order |

After Phase 1, the controlled manifest contains 42 named definitions and three migration records. Replay must create zero indexes. Checksum mismatch must fail before apply. No baseline index may be dropped or rebuilt.

### Later additive indexes

Phase 2 and Phase 3 use new additive migrations such as `0004-staff-profiles` and `0005-staff-schedules`. Phase 1 applies `0003` to the retaining target, so its contents and checksum become immutable as soon as Phase 1 verification runs.

Planned profile indexes are unique `{ businessId: 1, slug: 1 }`, `{ businessId: 1, status: 1, sortOrder: 1, _id: 1 }`, and `{ businessId: 1, "serviceAssignments.serviceId": 1, status: 1 }`. The schedule indexes are unique `{ businessId: 1, staffProfileId: 1 }` and `{ businessId: 1, updatedAt: -1, _id: -1 }`. Exact later migration names and checksums are finalized immediately before their phase and do not affect Phase 1 approval.

## Migration plan

**Strategy:** Additive, phase gated migration.

**Phases:**

1. Phase 1 adds the independent SPEC 0005 manifest, the `services` schema, three indexes, and migration record `0003-services-staff-schedules`.
2. Later accepted phases add new immutable migrations for staff profiles and schedules. They never edit an applied checksum.

**Rollback:** Before shared apply, revert the code and migration definition. After apply, disable the Phase 1 routes and revert application code while retaining the additive collection, indexes, and ledger record. Removing deployed indexes or data requires a separate approved cleanup migration.

**Risks:** Accidentally placing the service schema in `coreIndexManifest()` would invalidate `0001`. Applying a later phase by editing `0003` would invalidate the recorded Phase 1 checksum. Unit and retaining Atlas tests must prove both failure modes are prevented.

## Validation and lifecycle rules

1. Every business owned query begins with trusted `businessId`.
2. ObjectId input must be valid before repository access. Foreign and absent scoped resources use the same safe `404` response.
3. Category and service slugs are lowercase normalized before uniqueness checks.
4. Money and percentage values use safe integer arithmetic only.
5. Buffers and staff assignment duration align to 15 minute boundaries.
6. A service may be created or reactivated only under an active category in the same business.
7. Deactivating a category with active services returns `409 CATEGORY_HAS_ACTIVE_SERVICES`.
8. Deactivating a service preserves its `_id`, assignments, and future appointment snapshots. It does not delete or mutate history.
9. `If-Match` carries `"category-<version>"`, `"service-<version>"`, `"staff-profile-<version>"`, or `"schedule-<version>"` for protected updates. A stale tag returns the corresponding `409 *_VERSION_CONFLICT`.
10. A client cannot write actor identifiers, version values, schema versions, tenant identifiers, timestamps, membership links, or lifecycle timestamps directly.
11. Unknown SPEC 0005 DTO properties are rejected by a controller scoped Nest `ValidationPipe` with transformation, whitelist, and forbidden non whitelisted fields. This avoids changing the accepted authentication route validation behavior.
12. Public discovery in Phase 2 requires an active business and staff profile, a verified login account, an active same business STAFF membership, and at least one active assignment to an active service in an active category. A schedule is not a directory prerequisite. Phase 3 booking eligibility additionally requires a configured valid schedule and compliance with opening hours, breaks, closures, and time off. SPEC 0006 adds actual availability using assignment duration, reservations, existing bookings, and booking policies.
13. No application route hard deletes a category, service, profile, assignment, or schedule referenced by operational data.

## Schedule calculation contract

For a requested business local date, the scheduling service:

1. Load the active business and its opening hours.
2. Load the active professional, active linked staff membership, active service, and active assignment.
3. Take duration from the assignment and price and buffers from the service.
4. Load the professional schedule and use a matching date exception or recurring weekday.
5. Intersect staff intervals with business opening intervals.
6. Subtract recurring breaks and date closures.
7. Convert bounded local intervals to UTC using the business timezone.
8. Return deterministic candidate windows and the schedule version to SPEC 0006.

Intervals are half open. ISO Monday is 1 and Sunday is 7. Starts, ends, and breaks use 15 minute boundaries. `24:00` is allowed only as an end. Overnight input is rejected. Empty or missing schedules fail closed. SPEC 0005 does not promise an available slot.

Phase 3 uses Node's built-in `Intl.DateTimeFormat` to resolve business local dates and UTC instants. The date-specific eligibility check rejects any occupied segment that crosses a gap or ambiguous wall time. SPEC 0006 owns acceptance of explicit offsets in booking requests. Recurring replacements take effect on the current business-local date. A different effective date returns `422 INVALID_WORKING_HOURS`. Dated closures and time off support future exceptions without preserving prior recurring versions.

Schedule and business hours updates use a real transactional business write before writing the selected schedule. Staff schedule revisions and business hours versions serve ETags. Booking fence increments do not change these client-facing versions. The [booking fence coverage matrix](../verification/spec-0005-phase-3-implementation.md#write-fence-coverage) defines the required business, user, membership, and schedule writes for SPEC 0006.

## API contracts

All paths use `/api/v1`. Lists use opaque cursors, default `limit` 25, maximum 100, and `_id` as the final tie breaker.

### Phase 1 protected catalogue

| Method | Route | Input | Success | Access |
|---|---|---|---|---|
| `GET` | `/admin/service-categories` | Optional `isActive`, cursor, limit | `{ items, nextCursor }` | Active `OWNER` or `MANAGER` |
| `POST` | `/admin/service-categories` | `name`, `slug`, optional `description`, `sortOrder` | `201` category DTO with ETag | Active `OWNER` or `MANAGER`, session CSRF |
| `PATCH` | `/admin/service-categories/:id` | Allowed metadata or `isActive`, required `If-Match` | `200` category DTO with new ETag | Active `OWNER` or `MANAGER`, session CSRF |
| `GET` | `/admin/services` | Optional `categoryId`, `isActive`, cursor, limit | `{ items, nextCursor }` | Active `OWNER` or `MANAGER` |
| `GET` | `/admin/services/:id` | Scoped service id | Service DTO with ETag | Active `OWNER` or `MANAGER` |
| `POST` | `/admin/services` | Category, identity, price, buffers, images, deposit, order | `201` service DTO with ETag | Active `OWNER` or `MANAGER`, session CSRF |
| `PATCH` | `/admin/services/:id` | Allowed catalogue or lifecycle fields, required `If-Match` | `200` service DTO with new ETag | Active `OWNER` or `MANAGER`, session CSRF |

Phase 2 adds `/public/services`, `/public/services/:slug`, `/public/staff`, and `/public/staff/:slug` with allowlist projections based on active staff service assignments.

### Later staff and schedule routes

| Method | Route | Purpose | Access |
|---|---|---|---|
| `GET`, `POST` | `/admin/staff` | List profiles or create a pending profile | Owner or manager |
| `GET`, `PATCH` | `/admin/staff/:id` | Detail or versioned profile update | Owner or manager; limited self read later |
| `PUT` | `/admin/staff/:id/services/:serviceId` | Versioned update of one assignment with `durationMinutes` and optional `isActive`. The `If-Match` tag is the current staff profile ETag. | Owner or manager |
| `GET` | `/admin/staff/:id/schedule` | Read schedule | Owner, manager, or linked staff self |
| `PUT` | `/admin/staff/:id/schedule` | Replace schedule using `If-Match` | Owner or manager |
| `GET`, `PUT` | `/admin/business/hours` | Read or replace weekly business hours and dated closures. Replace with `If-Match: "business-hours-<version>"`. | Owner or manager |

The existing `POST /business/memberships/invitations` remains the only invitation creation route. Phase 2 extends its validated STAFF request with `staffProfileId`; it does not create a second onboarding route.

Public staff responses set `bookingEligible: false` through SPEC 0005. The internal scheduling service evaluates effective working hours separately. SPEC 0006 owns confirmation of appointment availability.

## Value sourcing

| Action or read | Value | Authoritative source |
|---|---|---|
| Category create or update | Tenant and actor | Live `AuthenticatedContext` |
| Category create or update | Identity and order | Validated request DTO |
| Category lifecycle change | `deactivatedAt` and next version | Server clock and conditional parent business update |
| Service create or update | Tenant and actor | Live `AuthenticatedContext` |
| Service create or update | Name, slug, description, price, buffers, images, deposit override, and order | Validated request DTO |
| Service create or reactivate | Category validity | Current embedded category from the scoped business |
| Service update | Expected version | Parsed `If-Match` header |
| Service response | Currency | Scoped business `currency`, fixed to `NGN` in this release |
| Public service response in Phase 2 | Duration | Active selected staff service assignment |
| Public service response in Phase 2 | Price and buffers | Active service record |
| Schedule calculation in Phase 3 | Timezone and opening intervals | Scoped business record |
| Schedule calculation in Phase 3 | Staff intervals and fence version | Scoped staff schedule record |

## Authorization boundaries

1. `SessionAuthGuard` authenticates protected requests. The service resolves the live membership again through the existing authentication path.
2. Reads require an active membership containing `OWNER` or `MANAGER`, except the later linked staff self reads named above.
3. Writes require session CSRF and the same live role check. Frontend visibility is never authority.
4. The current `AuthenticatedContext.businessId`, `membershipId`, `userId`, and roles supply trusted scope and actor identity.
5. The application service and repository both apply business scope. A valid foreign id is not enough to access a record.
6. Public projections never expose membership id, user id, role, email, phone, actor ids, internal reasons, or schedule internals.
7. Staff activation uses the accepted SPEC 0004 invitation, proof, TOTP, session, authorization history, and revocation rules. An accountless profile cannot become active.
8. Phase 1 extends the shared CORS configuration to allow `If-Match` and expose `ETag`. No other origin, credential, or method policy changes.

## Build plan

### Phase 1: catalogue

1. Extend embedded category shape and management use cases, satisfying `AC-01`, `AC-03`, `AC-11`, and `AC-12`.
2. Add service schema, validation, repositories, mappers, and owner or manager management endpoints, satisfying `AC-01`, `AC-03`, `AC-11`, and `AC-12`.
3. Add the independent SPEC 0005 index manifest and immutable additive migration `0003-services-staff-schedules`, satisfying `AC-13`.
4. Add unit, offline HTTP, and retaining Atlas tests, satisfying `AC-01`, `AC-03`, and `AC-11` through `AC-14` for this phase.
5. Update documentation and record exact evidence, satisfying `AC-14`.

Phase 1 excludes staff onboarding, assignments, schedules, public availability, appointments, payments, ratings, notifications, and dashboard work.

### Phase 2: staff and assignments

Add profiles, the authoritative membership link, assignment durations, invitation linkage, eligibility, and safe public catalogue projections. Verify real onboarding and revocation through the retaining harness. This satisfies `AC-02` through `AC-07` and advances `AC-11` through `AC-14`.

### Phase 3: schedules

Add schedule persistence, business hour management, deterministic effective windows, version checks, and reservation fencing inputs. Do not add booking writes. This satisfies `AC-08` through the SPEC 0005 portion of `AC-10` and advances `AC-11` through `AC-14`.

### Phase 4: integration

Verify public, owner, manager, and linked staff boundaries and document the SPEC 0006 handoff. This closes SPEC 0005 evidence for `AC-03`, `AC-06`, `AC-07`, `AC-11`, and `AC-12`.

The [Phase 4 integration report](../verification/spec-0005-phase-4-implementation.md) records the endpoint review, cross-domain evidence, and outstanding dependencies.

### Phase 5: final acceptance

Run all quality gates, live additive migration verification, regression checks, and documentation reconciliation. Keep SPEC 0004 production release gates open. This closes SPEC 0005 evidence for `AC-13` and `AC-14` without claiming SPEC 0006 evidence complete.

The final audit reused the verified Phase 4 Atlas baseline and records the local quality gates and handoff. [Phase 5 acceptance and handoff](../verification/spec-0005-final-acceptance.md)

## Requirements

### Acceptance criteria and automated evidence

| ID | Requirement | Automated evidence | Phase |
|---|---|---|---|
| `AC-01` | Owner or permitted manager manages categories and services with fixed NGN kobo pricing and valid deposit overrides. | DTO and domain unit tests; protected HTTP create, list, update, deactivate, reactivate tests | 1 |
| `AC-02` | Two professionals may perform one service with different 15 minute aligned durations and never override its price. | Assignment unit tests and HTTP tests using one service and two profiles | 2 |
| `AC-03` | Every reference is tenant scoped and duplicate logical relationships are prevented. | Foreign id HTTP tests; unique index and concurrent write Atlas tests | 1 onward |
| `AC-04` | A real active professional requires the exact same business membership, account, invitation proofs, and profile link. | Retaining invitation acceptance and activation tests; missing, foreign, and duplicate link negatives | 2 |
| `AC-05` | Concurrent link, reissue, activation, rollback, and deactivation preserve one authoritative relationship. | Retaining Atlas race and rollback tests in both sensitive orderings | 2 |
| `AC-06` | Public discovery requires active verified account, membership, profile, business, category, service and assignment. Booking eligibility also requires a valid schedule and effective working hours. | HTTP directory lists a qualifying professional without a schedule and marks the profile ineligible for booking. Revocation removes the profile from discovery. Phase 3 verifies working hours. | 2 and 3 |
| `AC-07` | The Phase 2 directory exposes safe profile and assignment durations. SPEC 0006 uses each candidate's duration for specific and `ANY` availability. | Public HTTP discovery and projection tests, then booking integration tests | 2 and SPEC 0006 |
| `AC-08` | Weekly windows, breaks, exceptions, weekdays, boundaries, and invalid overlaps are deterministic. | Pure schedule unit tests | 3 |
| `AC-09` | Effective windows intersect business and staff hours and subtract closures and time off. | Deterministic interval unit fixtures | 3 |
| `AC-10` | Concurrent schedule writes reject stale versions and future booking writes share the reservation fence. | Atlas stale write and rollback tests; booking race remains explicitly deferred to SPEC 0006 | 3 and SPEC 0006 |
| `AC-15` | Recurring replacements only take effect on the current business local date. Eligibility rejects working intervals that cannot be resolved unambiguously on the 15-minute UTC grid. | Retaining HTTP tests reject future and retrospective dates. Domain tests cover Lagos midnight, daylight saving gaps and repeated times. | 3 |
| `AC-11` | Management and staff self routes enforce session, CSRF, role, tenant, and safe projection rules. | HTTP authorization matrix and sensitive field assertions | 1 onward |
| `AC-12` | Deactivation and reactivation keep stable ids and do not remove referenced history. | Persistence lifecycle tests; appointment and payment reference proof remains in SPEC 0006 and 0007 | 1 onward |
| `AC-13` | Additive migrations preserve all 39 baseline definitions and both original checksums. | Manifest unit tests and retaining Atlas preflight, apply, replay, mismatch, and postflight assertions | 1 onward |
| `AC-14` | Existing auth, core, health, frontend, documentation, and build gates remain passing without closing SPEC 0004 production gates. | Existing regression suites, type checks, lint, builds, docs consistency, and `git diff --check` | Every phase |

## Critical test scenarios

1. Happy path: an owner and a manager each create and version update a tenant scoped category and fixed price service, verifying `AC-01` and `AC-11`.
2. Validation: malformed money, deposit, slug, URL, ObjectId, cursor, unknown fields, and stale ETags fail without a write, verifying `AC-01`, `AC-03`, and `AC-11`.
3. Tenant isolation: a valid foreign category or service id returns the same safe not found response as an absent id, verifying `AC-03` and `AC-11`.
4. Lifecycle: deactivate and reactivate in place while preserving stable ids; reject category deactivation with an active child, verifying `AC-12`.
5. Migration: verify 39 baseline definitions and two exact checksums, add three definitions and one record, replay with zero changes, and reject an altered checksum, verifying `AC-13`.
6. Regression: run auth, core, health, frontend, type, lint, build, and documentation gates while all four SPEC 0004 production gates remain open, verifying `AC-14`.

## Phase 1 verification commands

Use the actual scripts from the repository root. The retaining test command is run only after checking that the driver resolved `salon_test_002` and that the baseline has 39 managed definitions with exactly the two known migration records and checksums.

```powershell
npm.cmd run test --workspace=salon-api -- --runInBand --testTimeout=30000
Remove-Item Env:AUTH_PERSISTENCE_TEST_MONGODB_URI -ErrorAction SilentlyContinue
Remove-Item Env:AUTH_PERSISTENCE_REQUIRED -ErrorAction SilentlyContinue
npm.cmd run test:e2e --workspace=salon-api -- --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue.e2e-spec.ts test/auth-foundation.e2e-spec.ts test/auth.e2e-spec.ts test/app.e2e-spec.ts test/public-business.e2e-spec.ts test/test-database-name.e2e-spec.ts
npm.cmd run typecheck
npm.cmd exec --offline --workspace=frontend -- tsc --noEmit --incremental false -p tsconfig.json
npm.cmd run lint --workspace=salon-api -- --no-fix
npm.cmd run lint --workspace=frontend
npm.cmd run build
git diff --check
```

From `backend/`, with the root environment and existing dedicated test credential:

```powershell
$env:AUTH_PERSISTENCE_TEST_DATABASE = 'salon_test_002'
$env:AUTH_PERSISTENCE_REQUIRED = '1'
node --env-file=../.env --experimental-vm-modules ../node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand --testTimeout=60000 --runTestsByPath test/service-catalogue-persistence.e2e-spec.ts
```

The retaining suite must clean only its run owned category and service fixtures. It must not drop a collection, remove a baseline index, rewrite a ledger record, or access development, production, `salon_test_001`, or any database other than the exact authorized target.

## Consequences

### Positive

1. The design satisfies mandatory accounts and staff specific durations without adding a collection or duplicating identity authority.
2. Stable profile and membership identifiers support appointments and future two way ratings.
3. Phase 1 is independently demonstrable and leaves staff, schedules, and booking out of scope.

### Tradeoffs

1. Embedded assignments require bounded arrays and application validation rather than a database unique index per assignment.
2. Category writes update the parent business document and contend at that document boundary.
3. Public service routes wait until staff eligibility exists, so Phase 1 is an administrative catalogue slice.

## Deferred decisions

1. Image storage provider and transformations.
2. Explicit offset booking requests and handling of confirmed appointments affected by schedule changes remain in SPEC 0006.
3. Retention of past embedded schedule exceptions.
4. Overnight schedules, service variants, add ons, and non staff capacity.
5. SPEC 0007 rating moderation, visibility, submission period, and aggregation rules.

## Documentation handoff

1. SPEC 0006 must source each service snapshot duration from the selected staff assignment and price and buffers from the service.
2. SPEC 0006 must accept either a specific profile or the `ANY` choice and persist the actual selected stable `staffProfileId`.
3. SPEC 0007 may link completed appointment ratings to stable `staffProfileId`, `membershipId`, and verified guest appointment proof. It must not require a guest customer account.
4. SPEC 0004 production gates for trusted HTTPS, live Resend, retention approval, and coordinated deployment remain open.

## Renumbering history

This specification was previously SPEC 0011. It preserves the accepted service, staff, and schedule scope while superseding its optional staff account and service wide duration assumptions.
