# SPEC 0003: Core Business, Users, and Memberships

**Date:** 2026-11-30
**Status:** Live persistence and public HTTP verified. Full specification verification pending.

See the [SPEC 0003 verification report](../verification/spec-0003.md) for the passing persistence checks and remaining acceptance criteria.
**Architecture decision:** Accepted
**Depends on:** SPEC 0002. Protected endpoints also depend on a completed SPEC 0004.

The [database verification runbook](../database-verification.md) covers the index deployment and verification required by AC-9. HTTP and staff linkage criteria follow the dependencies below.

The 2026-12-04 live verification attempt stopped at credential preflight. The eight core persistence integration cases and live index verification remain pending. See the [attempt record](../database-verification.md#live-verification-attempt-2026-12-04).

The suite now supports explicitly opting in to the fixed isolated database `salon_test_001` on the existing Atlas cluster. The first root Atlas run remains blocked at TLS connection setup. See [root Atlas verification](../database-verification.md#root-atlas-verification-2026-12-04).

The 2026-12-05 dedicated Atlas account attempt stopped before the suite could verify target emptiness because Atlas denied collection listing. See the [dedicated Atlas attempt](../database-verification.md#dedicated-atlas-verification-2026-12-05).

## Summary

Create the tenant root, global user identity, and business membership models. Business roles live in memberships so one user can join more than one salon later. Guest customers remain appointment snapshots and never need an account.

## Objective

Implement the minimum data contracts needed to identify a salon, configure its operational defaults, and authorize users inside that salon.

## Scope

1. `businesses`, `users`, and `memberships` schemas.
2. Business identity, branding, contact, hours, booking settings, deposit settings, and service categories.
3. Global users with optional email or phone identities.
4. Business roles for owners, managers, receptionists, staff, and customers.
5. Business ownership and tenant scope rules.
6. Soft deactivation and actor metadata.
7. Public business read contract and protected business and membership management contracts.

## Non goals

1. No session, password recovery, or CSRF implementation beyond the fields SPEC 0004 requires.
2. No standalone guest customer collection.
3. No service, staff, schedule, appointment, or payment schema.
4. No multi branch hierarchy.
5. No SaaS plan or subscription model.
6. No invitation email delivery.

## Data models

### Business

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `name` | string | yes | Trimmed, 2 through 120 characters |
| `slug` | string | yes | Lowercase, 2 through 80 characters, safe slug pattern |
| `status` | enum | yes | `ACTIVE` or `INACTIVE` |
| `ownerChangeVersion` | integer | yes | Starts at zero and serializes changes to active ownership |
| `timezone` | string | yes | Valid IANA value, default `Africa/Lagos` |
| `currency` | string | yes | Must be `NGN` initially |
| `contact` | object | yes | Normalized public phone, optional email and WhatsApp, configured address fields |
| `branding` | object | yes | External asset URLs, colours, public text |
| `serviceCategories` | array | yes | ObjectId, name, slug, sort order, active state |
| `openingHours` | array | yes | Seven local day records with nonoverlapping intervals |
| `bookingSettings` | object | yes | Confirmation mode, 15 minute interval, notice, horizon, cancellation rule |
| `depositSettings` | object | yes | Default policy, amount type and value when used |
| `notificationSettings` | object | yes | Channel enablement and sender configuration keys |
| `createdByUserId` | ObjectId or null | no | Bootstrap may have no actor |
| `updatedByUserId` | ObjectId or null | no | Protected update actor |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

The configured booking horizon defaults to 30 days and can differ by business. The existing nested address and branding fields are approved.

### User

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `displayName` | string | yes | Trimmed, 2 through 120 characters |
| `emailNormalized` | string or null | conditional | Lowercase valid email |
| `phoneE164` | string or null | conditional | Valid normalized international number |
| `passwordHash` | string or null | no | Argon2id output only |
| `status` | enum | yes | `ACTIVE`, `SUSPENDED`, or `DEACTIVATED` |
| `emailVerifiedAt` | Date or null | no | UTC instant |
| `phoneVerifiedAt` | Date or null | no | UTC instant |
| `lastLoginAt` | Date or null | no | UTC instant |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

At least one of email or phone is required. A guest appointment does not create a user.

### Membership

| Field | Type | Required | Validation |
|---|---|---|---|
| `_id` | ObjectId | yes | Generated |
| `businessId` | ObjectId | yes | Existing business |
| `userId` | ObjectId | yes | Existing global user |
| `roles` | enum array | yes | Nonempty unique values from `OWNER`, `MANAGER`, `RECEPTIONIST`, `STAFF`, `CUSTOMER` |
| `status` | enum | yes | `INVITED`, `ACTIVE`, `SUSPENDED`, or `REVOKED` |
| `staffProfileId` | ObjectId or null | no | Same business staff profile when linked |
| `invitedByUserId` | ObjectId or null | no | Same business authorized actor |
| `activatedAt` | Date or null | no | Required for active membership |
| `revokedAt` | Date or null | no | Required for revoked membership |
| `history` | array | yes | Append only role and status change events |
| `createdAt` | Date | yes | UTC timestamp |
| `updatedAt` | Date | yes | UTC timestamp |

## Relationships

1. One business has many memberships.
2. One user may have one membership in each business.
3. One membership may link to one staff profile in the same business.
4. One active business must retain at least one active owner membership.
5. Business service category ObjectIds are referenced by services in the same business.

## Indexes

### Businesses

1. Unique `{ slug: 1 }`.
2. `{ status: 1 }`.

### Users

1. Partial unique `{ emailNormalized: 1 }` where the field is a string.
2. Partial unique `{ phoneE164: 1 }` where the field is a string.
3. `{ status: 1, createdAt: -1 }` for controlled administration.

### Memberships

1. Unique `{ businessId: 1, userId: 1 }`.
2. `{ businessId: 1, status: 1, roles: 1 }`.
3. Partial unique `{ businessId: 1, staffProfileId: 1 }` where the field is an ObjectId.

## Validation rules

1. Category slugs are unique inside one business document.
2. Opening intervals and recurring breaks cannot overlap or cross midnight. A split interval represents overnight business hours if later approved.
3. `slotIntervalMinutes` is fixed at 15 in this release.
4. Fixed deposit values are integer kobo. Percentage values are integer basis points from 1 through 10000.
5. A membership cannot reference users or staff from another business.
6. The last active owner cannot be suspended, revoked, or stripped of `OWNER`.
7. Deactivated users cannot activate memberships or authenticate.
8. Critical branding and contact strings use length limits. Asset fields store URLs only.
9. Active roles grant the union of their permissions. Membership status other than `ACTIVE` grants no operational permission.
10. An active membership containing `STAFF` requires `staffProfileId` from the same business.
11. Each membership history item stores an event id, prior roles and status, new roles and status, actor, reason code, and UTC time.
12. Phone input uses Nigeria as the default national region and persists canonical E.164. Implementation should add `libphonenumber-js` to the backend rather than maintain custom prefix rules.
13. Business opening hours use ISO weekdays 1 through 7 and half open local intervals. `24:00` is allowed only as an interval end.

An owner counts only when both user and membership are active. In a transaction, increment the business `ownerChangeVersion` before checking the proposed owner set and writing a membership or user status change that affects ownership. If a global user status change affects multiple businesses, update those business documents in ObjectId order in the same transaction. Retry a write conflict with fresh reads. Bootstrap creates the business and its first active owner in one transaction.

## Business ownership and authorization

Ownership is an active membership containing `OWNER`. The business document does not duplicate an owner user id.

| Action | Allowed actor |
|---|---|
| Read public business projection | Public |
| Read private business settings | Active owner or manager |
| Update branding and operational settings | Owner or permitted manager |
| Change critical ownership roles | Owner only |
| Invite manager, receptionist, or staff | Owner or permitted manager |
| Suspend or revoke owner | Another active owner, while at least one owner remains |
| Read own memberships | Authenticated user |

Every protected query uses both `_id` and trusted `businessId` where the resource is business owned. A client value never selects the authorization scope. Multiple active roles grant the union of allowed actions, while an explicit membership status denial takes precedence.

### Role permission baseline

| Role | Allowed baseline |
|---|---|
| `OWNER` | All business settings, ownership changes, catalogue, staff, appointments, customers, payments, reviews, notifications, and reports |
| `MANAGER` | Daily settings, catalogue, staff schedules, appointments, customers, manual payments, reviews, notifications, and reports, but not owner role changes |
| `RECEPTIONIST` | Appointments, customer lookup, and manual payment recording, but not refunds, catalogue, staff, or critical settings |
| `STAFF` | Own assigned appointments, own schedule read, and only the appointment transitions named in SPEC 0006 |
| `CUSTOMER` | Own account and own eligible appointments through authenticated customer routes |

An actor with several active roles receives the union. Resource ownership restrictions still apply to `STAFF` and `CUSTOMER` actions.

## API contracts

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/v1/public/business` | Resolve server only `DEFAULT_BUSINESS_SLUG` and return public identity and safe settings |
| `GET` | `/api/v1/admin/business` | Return private business settings |
| `PATCH` | `/api/v1/admin/business/settings` | Update permitted settings |
| `GET` | `/api/v1/admin/memberships` | Paginated business membership list |
| `POST` | `/api/v1/admin/memberships` | Deferred direct attachment. Invitations use the canonical business route defined in SPEC 0004. |
| `PATCH` | `/api/v1/admin/memberships/:id` | Change roles or status |
| `GET` | `/api/v1/auth/me` | Return the user and active memberships through SPEC 0004 |

## Security requirements

1. Password hashes never appear in response DTOs or logs.
2. Public business responses expose only approved contact, branding, hours, and booking policy fields.
3. Membership changes require recent authenticated context and CSRF protection for cookie sessions.
4. Cross business identifiers return `404` or `403` according to the security policy without leaking the other business.
5. Role checks occur in guards or policies and in the service use case.
6. Owner role changes append actor and time metadata.
7. User contact search is restricted to authorized business operations.
8. Role and status history is append only and cannot be edited through the API.
9. Protected route implementation remains blocked until SPEC 0004 defines authentication, session, and active membership resolution.

## Acceptance criteria

1. **AC-1:** A business stores valid Nigeria focused defaults with timezone `Africa/Lagos`, currency `NGN`, and slot interval 15.
2. **AC-2:** Global users contain no business role or trusted business scope.
3. **AC-3:** Memberships grant one user roles in one business and prevent duplicate business membership.
4. **AC-4:** An active business cannot lose its last active owner.
5. **AC-5:** Public business reads expose only a safe projection.
6. **AC-6:** Protected reads and writes reject cross business access even when a valid foreign ObjectId is supplied.
7. **AC-7:** Guest customer activity requires no user or membership record.
8. **AC-8:** Deactivation preserves records referenced by later appointments or payments.
9. **AC-9:** All declared indexes are created and verified through the SPEC 0002 process.
10. **AC-10:** Membership role and status changes preserve prior and new authorization values with actor and reason.
11. **AC-11:** Nigerian national phone input normalizes to canonical E.164 and invalid numbers are rejected.

## Testing requirements

1. Unit test business settings, category uniqueness, hours, money, and timezone validation.
2. Unit test role and status transitions, including last owner protection.
3. Test partial uniqueness for user email and phone.
4. Test duplicate membership and staff link conflicts.
5. Integration test business bootstrap and first owner creation in one transaction.
6. Integration test cross business reads and writes for every protected repository method.
7. HTTP test public projection and protected settings responses.
8. Test that response DTOs never contain password hashes or private configuration.
9. Test union permission behavior, inactive membership denial, and required staff profile linkage.
10. Test append only membership history for owner, manager, receptionist, staff, and customer changes.
11. Test Nigerian national and international phone inputs through the approved normalization library.
12. Test simultaneous removal of two owners and suspension of the last active owner's global identity.

## Dependencies

1. SPEC 0002 database foundation.
2. SPEC 0004 authentication and session contracts before protected routes are implemented.
3. SPEC 0005 supplies `staffProfiles` for optional membership linkage.

The membership schema may carry a nullable staff profile reference before SPEC 0005 exists. Application code must not activate a `STAFF` role until that schema is available. The persistence portion of this specification may proceed before SPEC 0004, but protected HTTP work may not.

The public business route depends only on SPEC 0002. Protected business and membership routes and their role checks remain SPEC 0003 requirements that can be wired only after SPEC 0004 supplies authentication, CSRF, and trusted active membership resolution. `GET /api/v1/auth/me` is owned by SPEC 0004.

SPEC 0006 owns guest appointment creation and verifies that it leaves user and membership records untouched (AC-7). The core soft-deactivation invariant belongs here (AC-8). Verifying that real appointment and payment references survive those changes requires the models and history flows in SPEC 0006 and SPEC 0007. The original acceptance criteria remain open until that evidence exists.

## Implementation sequence

1. Add business schema, settings value objects, validation, and indexes.
2. Add user schema aligned with SPEC 0004 identity requirements.
3. Add membership schema and trusted business context types.
4. Implement business bootstrap with the first owner transaction.
5. Implement public business projection.
6. Implement protected business settings and membership services.
7. Add policies for owner, manager, receptionist, staff, and customer roles.
8. Add append only membership authorization history.
9. Add repository, service, HTTP, tenant isolation, and index tests.
10. Apply migrations and indexes through SPEC 0002 controls.

## Important tradeoffs

Shared collections reduce cost and operational work, but every repository query must apply business scope. Global users plus memberships add a join style lookup, but avoid duplicating identity and credentials when future users join more than one business.

Embedded service categories and opening hours keep the initial collection set small. They require whole business document validation when edited and are suitable only while each list remains bounded.

`libphonenumber-js` is the recommended implementation dependency for Nigerian and international E.164 parsing. It adds one focused dependency but avoids fragile custom phone prefix logic.

## Deferred decisions

1. Whether users may hold more than one staff profile in the same business.
2. Whether ownership transfer requires an additional approval step.
3. Invitation token and expiry behavior in SPEC 0004.

## Renumbering history

This specification was previously SPEC 0010. It also preserves the useful history from the superseded SPEC 0004 business management placeholder: business identity, users, memberships, roles, and tenant scope were separated from services, staff profiles, eligibility, and schedules, which now belong to SPEC 0005.
