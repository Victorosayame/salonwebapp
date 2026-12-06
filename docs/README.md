# Documentation Index

## Product
- `product/product-overview.md`
- `product/business-requirements.md`
- `product/user-journeys.md`

## Architecture
- `architecture/system-architecture.md`
- `architecture/database-design.md`
- `architecture/api-contracts.md`
- `architecture/security.md`

## Specifications
- [0001 Project foundation](specs/0001-project-foundation.md) — implemented and manually verified.
- [0002 Database foundation](specs/0002-database-foundation.md) — complete and verified.
- [0003 Core business, users and memberships](specs/0003-core-business-users-memberships.md) — live persistence and public HTTP verified, full specification verification pending.
- [0004 Authentication and authorisation](specs/0004-authentication-authorisation.md) — architecture accepted. See the [Phase 1 foundation report](verification/spec-0004-phase-1.md) and [Phase 2 sign-in and session report](verification/spec-0004-phase-2.md).
- [0005 Services, staff and schedules](specs/0005-services-staff-schedules.md) — ready for implementation after its prerequisites.
- [0006 Appointment engine and slot reservations](specs/0006-appointment-engine-slot-reservations.md) — ready for implementation after its prerequisites.
- [0007 Payments, reviews and notifications](specs/0007-payments-reviews-notifications.md) — ready for implementation after its prerequisites.
- [0008 Premium public website](specs/0008-premium-public-website.md) — planned, not implementation ready.
- [0009 Administrative dashboard](specs/0009-administrative-dashboard.md) — planned, not implementation ready.
- [0010 Testing, hardening and deployment](specs/0010-testing-hardening-deployment.md) — planned, not implementation ready.

The sequence is dependency aligned. Protected routes in SPEC 0003 remain blocked until SPEC 0004 defines authentication and active membership resolution. The persistence portion of SPEC 0003 may proceed independently. Implement no later specification without explicit instruction.

## Rule
Implement one specification at a time. Update its status and relevant documentation only after acceptance criteria have been verified.
