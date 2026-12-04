# SPEC 0005: Services, Staff, and Schedules

**Date:** 2026-11-30
**Status:** Ready for implementation
**Architecture decision:** Accepted
**Depends on:** SPEC 0002 and SPEC 0003

## Summary

Create the service catalogue, public staff profiles, service eligibility, and recurring staff schedules. Staff profiles remain independent from login accounts. Schedule data stays in business local time while appointment instants are calculated and stored in UTC.

## Objective

Provide the catalogue and availability inputs required by the public website and appointment engine.

## Scope

1. `services`, `staffProfiles`, and `staffSchedules` schemas.
2. Service category references, prices, durations, buffers, images, and deposit overrides.
3. Public staff profiles, specialties, and service eligibility.
4. Weekly working intervals, recurring breaks, days off, and custom date exceptions.
5. Active and inactive lifecycle behavior.
6. Public read and protected management contracts.

## Non goals

1. No appointment availability endpoint implementation beyond reusable schedule calculations.
2. No slot reservations.
3. No image upload provider selection or binary storage.
4. No payroll, commission, or performance scoring.
5. No multi location schedules.
6. No recurring rules more complex than weekly hours and date exceptions.

## Data models

### Service

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Existing business |
| `categoryId` | ObjectId | yes | Active or retained embedded category in same business |
| `name` | string | yes | Trimmed, 2 through 120 characters |
| `slug` | string | yes | Lowercase safe slug |
| `description` | string | yes | Zero through 2000 characters |
| `priceKobo` | integer | yes | Zero or greater |
| `durationMinutes` | integer | yes | Positive multiple of 15 |
| `bufferBeforeMinutes` | integer | yes | Zero or positive multiple of 15 |
| `bufferAfterMinutes` | integer | yes | Zero or positive multiple of 15 |
| `imageUrls` | string array | yes | Bounded list of managed HTTPS URLs |
| `depositPolicy` | object | yes | Mode and optional fixed kobo or basis point value |
| `sortOrder` | integer | yes | Zero or greater |
| `isActive` | boolean | yes | Defaults true |
| `deactivatedAt` | Date or null | no | Required when inactive through deactivation |
| `createdByUserId` | ObjectId | yes | Authorized actor |
| `updatedByUserId` | ObjectId | yes | Authorized actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

Deposit modes are `INHERIT`, `NONE`, `OPTIONAL`, and `REQUIRED`. Amount types are `FIXED` and `PERCENTAGE`. Fixed values are kobo. Percentage values are basis points.

### Staff profile

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Existing business |
| `userId` | ObjectId or null | no | Optional global user |
| `slug` | string | yes | Lowercase safe slug |
| `displayName` | string | yes | Trimmed, 2 through 120 characters |
| `bio` | string | yes | Zero through 2000 characters |
| `specialties` | string array | yes | Bounded, trimmed, unique values |
| `serviceIds` | ObjectId array | yes | Same business active or retained services |
| `imageUrl` | string or null | no | Managed HTTPS URL |
| `sortOrder` | integer | yes | Zero or greater |
| `isActive` | boolean | yes | Defaults true |
| `deactivatedAt` | Date or null | no | Deactivation time |
| `createdByUserId` | ObjectId | yes | Authorized actor |
| `updatedByUserId` | ObjectId | yes | Authorized actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

### Staff schedule

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Existing business |
| `staffProfileId` | ObjectId | yes | Same business staff profile |
| `timezone` | string | yes | Business timezone |
| `weeklyRules` | array | yes | One record per ISO weekday from 1 through 7 |
| `weeklyRules.intervals` | array | yes | Local `HH:mm` start and end pairs |
| `breaks` | array | yes | Day plus local start and end pairs |
| `exceptions` | array | yes | Local date, type, and optional intervals |
| `effectiveFromLocalDate` | string | yes | Valid `YYYY-MM-DD` |
| `version` | integer | yes | Starts at 1 and increments on change |
| `reservationFence` | integer | yes | Starts at 0 and increments in booking transactions |
| `createdByUserId` | ObjectId | yes | Authorized actor |
| `updatedByUserId` | ObjectId | yes | Authorized actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

Exception types are `DAY_OFF` and `CUSTOM_HOURS`. A custom hours exception replaces the weekly rule for that local date.

## Relationships

1. A business has many services and staff profiles.
2. A service belongs to one embedded business category.
3. A staff profile may perform many services in the same business.
4. A service may be performed by many staff profiles.
5. A staff profile has at most one current schedule document.
6. A staff profile may link to one global user, but it does not require a login.
7. Appointment snapshots retain names, price, duration, buffers, and staff display name after these records change.

## Indexes

### Services

1. Unique `{ businessId: 1, slug: 1 }`.
2. `{ businessId: 1, isActive: 1, categoryId: 1, sortOrder: 1 }`.
3. `{ businessId: 1, updatedAt: -1 }` for management lists.

### Staff profiles

1. Unique `{ businessId: 1, slug: 1 }`.
2. Partial unique `{ businessId: 1, userId: 1 }` where the user id exists.
3. `{ businessId: 1, isActive: 1, sortOrder: 1 }`.
4. `{ businessId: 1, serviceIds: 1, isActive: 1 }`.

### Staff schedules

1. Unique `{ businessId: 1, staffProfileId: 1 }`.
2. `{ businessId: 1, updatedAt: -1 }` for schedule administration.

## Validation rules

1. Every referenced business, category, service, staff profile, and optional user must belong to the expected scope.
2. Service price and deposit values use integer arithmetic only.
3. Service duration and both buffers align to 15 minutes.
4. Slugs are unique after lowercase normalization.
5. Staff service ids are unique within the array.
6. Weekly intervals and breaks cannot overlap, touch invalid time values, or have zero duration.
7. A break must fall inside a working interval for the same day.
8. Date exceptions are unique by local date.
9. Custom hours intervals follow the same overlap rules as weekly intervals.
10. Schedule timezone matches the business timezone in the first release.
11. Optimistic schedule updates require the current `version`.
12. Referenced services and staff profiles are deactivated, not hard deleted.
13. Weekdays use ISO numbering, Monday is 1 and Sunday is 7.
14. Time intervals are half open. `24:00` is allowed only as an end and normalizes to the next local midnight.
15. Overnight intervals with an end earlier than the start are rejected in this release.
16. A schedule update runs in a transaction, writes the schedule document, and checks future booked slots against the proposed rules.
17. A change that would invalidate a future booked slot returns `409 SCHEDULE_HAS_FUTURE_APPOINTMENTS`. A separate authorized reschedule or cancellation flow must resolve those appointments first.

Before SPEC 0006, schedule management has no booking data to check. SPEC 0006 must wire the future slot check before booking writes are enabled. Changes to business opening hours use the same protocol across affected staff schedules, writing the schedule documents in staff ObjectId order in the transaction. New schedules and business hours edits also serialize through the business document so a new schedule cannot escape the check. Use the new rules only on and after their effective local date. The initial schedule replacement takes effect on the current business local date and preserves existing appointments.

## Availability calculation contract

For a requested business local date:

1. Load business hours and settings.
2. Load the active staff profile and confirm service eligibility.
3. Load the staff schedule.
4. Use a matching date exception when present. Otherwise use the weekly rule.
5. Intersect staff intervals with business opening intervals.
6. Subtract recurring breaks.
7. Convert candidate local intervals to UTC with the business timezone.
8. Apply booking notice and horizon rules.
9. Hand the bounded interval to SPEC 0006 for slot reservation checks.

The schedule calculation does not promise a slot. SPEC 0006 obtains ownership through the unique slot reservation index.

Implementation should add `@js-temporal/polyfill` to the backend because the project Node.js 24 runtime does not expose Temporal as a global. Nonexistent local times are rejected. Repeated local times require an explicit offset in the request before conversion.

## API contracts

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/v1/public/services` | Active public services by category |
| `GET` | `/api/v1/public/services/:slug` | Active public service detail |
| `GET` | `/api/v1/public/staff` | Active public staff profiles |
| `GET` | `/api/v1/public/staff/:slug` | Staff detail and eligible services |
| `GET` | `/api/v1/admin/services` | Paginated active and inactive service list |
| `POST` | `/api/v1/admin/services` | Create service |
| `PATCH` | `/api/v1/admin/services/:id` | Update or deactivate service |
| `GET` | `/api/v1/admin/staff` | Paginated staff list |
| `POST` | `/api/v1/admin/staff` | Create staff profile |
| `PATCH` | `/api/v1/admin/staff/:id` | Update or deactivate staff profile |
| `GET` | `/api/v1/admin/staff/:id/schedule` | Read schedule |
| `PUT` | `/api/v1/admin/staff/:id/schedule` | Replace a schedule using `If-Match: "schedule-<version>"` |

## Security requirements

1. Public routes expose active records and public projections only.
2. Owner and permitted manager roles manage services, staff, and schedules.
3. A staff member may read their own private schedule only when policy grants it.
4. Business scope comes from trusted server context.
5. Image fields accept validated managed storage URLs, not arbitrary HTML or binary data.
6. Bio and description values are treated as plain text and safely rendered.
7. Actor identifiers are recorded for protected writes.

## Acceptance criteria

1. **AC-1:** Active services expose valid category, price, duration, buffer, image, and deposit data.
2. **AC-2:** Service money uses integer kobo and percentage deposits use integer basis points.
3. **AC-3:** Staff profiles work without user accounts and may optionally link to one same business user.
4. **AC-4:** Staff service eligibility cannot reference a service from another business.
5. **AC-5:** Weekly hours, breaks, days off, and custom hours produce deterministic business local working intervals.
6. **AC-6:** Schedule calculation converts local intervals to UTC using the business timezone.
7. **AC-7:** Public catalogue routes never expose inactive records or private actor fields.
8. **AC-8:** Deactivating a service or staff profile preserves historical appointment references.
9. **AC-9:** Concurrent schedule edits reject a stale version.
10. **AC-10:** All declared indexes are created and verified through SPEC 0002.
11. **AC-11:** A booking and a schedule update cannot both commit against the same stale schedule state.
12. **AC-12:** A schedule change cannot silently place an existing future appointment outside working time.

## Testing requirements

1. Unit test service price, duration, buffer, slug, image, and deposit validation.
2. Unit test staff eligibility and same business references.
3. Unit test weekly schedules, breaks, exceptions, days off, and boundary times.
4. Unit test timezone conversion around date boundaries.
5. Unit test optimistic schedule version conflicts.
6. Integration test all uniqueness and partial uniqueness indexes.
7. Integration test cross business reference rejection.
8. HTTP test public projection and protected role rules.
9. Test that deactivation does not remove records used by appointment fixtures.
10. Integration test a simultaneous booking and schedule edit, proving one retries or rejects against the new state.
11. Integration test schedule closure with and without future booked slots.
12. Test ISO weekday mapping, half open boundaries, `24:00`, nonexistent local times, and repeated local times.

## Dependencies

1. SPEC 0002 database foundation and index process.
2. SPEC 0003 businesses, users, memberships, settings, categories, and hours.
3. A later storage decision supplies managed image URLs.
4. SPEC 0006 consumes these services, profiles, and schedules.
5. Backend implementation adds `@js-temporal/polyfill` for IANA timezone arithmetic.

## Implementation sequence

1. Add service schema, deposit value object, validation, and indexes.
2. Add staff profile schema, eligibility validation, and indexes.
3. Add staff schedule schema and local interval validators.
4. Implement reusable schedule resolution without appointment queries.
5. Implement schedule updates with `If-Match`, a transaction, and future reservation validation once SPEC 0006 exists.
6. Implement protected management services and response mappers.
7. Implement public catalogue projections.
8. Add role, tenant isolation, validation, index, concurrency, and timezone tests.
9. Apply migrations and indexes through SPEC 0002 controls.

## Important tradeoffs

Embedding schedule exceptions makes one staff schedule easy to load and replace. A very long exception history could grow the document, so old exceptions may need an approved retention rule later.

Service eligibility stored on staff profiles makes staff lookup direct. Updates that remove a service from many staff profiles require bounded bulk changes, while appointment snapshots remain unaffected.

`@js-temporal/polyfill` is the recommended implementation dependency because the repository Node.js 24 runtime does not provide Temporal. It adds one focused dependency in exchange for explicit IANA timezone arithmetic and daylight transition handling.

## Deferred decisions

1. Image storage provider and image transformation rules.
2. Retention period for past schedule exceptions.
3. Overnight shifts that cross local midnight.
4. Service variants, add ons, and resource based capacity beyond staff time.

## Renumbering history

This specification was previously SPEC 0011. It preserves the services, staff profiles, service eligibility, and schedules portion separated from the superseded SPEC 0004 business management placeholder.
