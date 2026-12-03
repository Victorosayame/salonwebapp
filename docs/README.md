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
- `specs/0001-project-foundation.md` — Ready for implementation.
- [0002 Database foundation](specs/0002-database-foundation.md)
- [0010 Core business, users and memberships](specs/0010-core-business-users-memberships.md)
- [0011 Services, staff and schedules](specs/0011-services-staff-schedules.md)
- [0012 Appointment engine and slot reservations](specs/0012-appointment-engine-slot-reservations.md)
- [0013 Payments, reviews and notifications](specs/0013-payments-reviews-notifications.md)

Review SPEC 0001 status, then implement the database foundation in SPEC 0002. SPEC 0010 persistence can follow while SPEC 0003 is specified. Protected routes depend on authentication and active membership resolution. Continue with SPEC 0011, SPEC 0012, and SPEC 0013 in that order. SPEC 0004, SPEC 0006, and SPEC 0008 point to their replacements. The public website, dashboard, and deployment placeholders still need their own reviews.

## Rule
Implement one specification at a time. Update its status and relevant documentation only after acceptance criteria have been verified.
