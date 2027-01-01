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
- SPEC 0004 authentication and authorisation is development complete. Production release readiness is open. [Specification](specs/0004-authentication-authorisation.md) · [Final acceptance report](verification/spec-0004-final-acceptance.md)
- [0005 Services, staff and schedules](specs/0005-services-staff-schedules.md) — development complete. [Readiness](verification/spec-0005-readiness.md) · [Phase 1](verification/spec-0005-phase-1-implementation.md) · [Phase 2](verification/spec-0005-phase-2-implementation.md) · [Phase 3](verification/spec-0005-phase-3-implementation.md) · [Phase 4](verification/spec-0005-phase-4-implementation.md) · [Final acceptance](verification/spec-0005-final-acceptance.md)
- [0006 Appointment engine and slot reservations](specs/0006-appointment-engine-slot-reservations.md) — Development complete within the approved backend scope. [Final acceptance and SPEC 0007 handoff](verification/spec-0006-final-acceptance.md). Production gates remain open; optional customer-account release and full booking frontend remain separately scoped. [Phase 5 report](verification/spec-0006-phase-5-implementation.md). [Phase 4 report](verification/spec-0006-phase-4-implementation.md). [Phase 3 report](verification/spec-0006-phase-3-implementation.md). [Phase 2 report](verification/spec-0006-phase-2-implementation.md). [Phase 1 report](verification/spec-0006-phase-1-implementation.md). [SPEC 0005 handoff](verification/spec-0005-final-acceptance.md#spec-0006-implementation-handoff)
- [0007 Payments, two way ratings and notifications](specs/0007-payments-reviews-notifications.md) — Stage A accepted; Phase 1 persistence and controlled migration development complete and verified. [Readiness and accepted policy decisions](verification/spec-0007-readiness.md). [Phase 1 implementation](verification/spec-0007-phase-1-implementation.md). Phase 2A deposit integration is development complete and verified with simulated provider responses. [Phase 2A report](verification/spec-0007-phase-2-implementation.md) and [Phase 2B checklist](verification/spec-0007-phase-2b-checklist.md). External provider operations remain prohibited in Phase 2A.
- [0008 Premium public website](specs/0008-premium-public-website.md) — planned, not implementation ready.
- [0009 Administrative dashboard](specs/0009-administrative-dashboard.md) — planned, not implementation ready.
- [0010 Testing, hardening and deployment](specs/0010-testing-hardening-deployment.md) — planned, not implementation ready.

SPEC 0004 also tracks [Phase 3 onboarding verification](verification/spec-0004-phase-3-implementation.md), the [accepted Phase 4 password design](specs/0004-phase-4-password-recovery-and-changes.md) and [Phase 4 implementation evidence](verification/spec-0004-phase-4-implementation.md).

The [approved Phase 5 authenticator and session specification](specs/0004-phase-5-authenticator-and-sessions.md), [verification checklist](verification/spec-0004-phase-5-readiness.md) and [implementation report](verification/spec-0004-phase-5-implementation.md) track the backend implementation and release dependencies.

Phase 6 covers browser integration. The final development acceptance report tracks local evidence and SPEC 0005 dependencies. Production release readiness remains open. [Phase 6 specification](specs/0004-phase-6-final-authentication-acceptance.md) · [Acceptance checklist](verification/spec-0004-phase-6-readiness.md) · [Final development acceptance](verification/spec-0004-final-acceptance.md) · [Production release assessment](verification/spec-0004-phase-5-release-closure.md)

The sequence is dependency aligned. Protected routes in SPEC 0003 remain blocked until SPEC 0004 defines authentication and active membership resolution. The persistence portion of SPEC 0003 may proceed independently. Implement no later specification without explicit instruction.

## Rule
Implement one specification at a time. Update its status and relevant documentation only after acceptance criteria have been verified.
