# System Architecture

## Stage A acceptance and Phase 1 authorization (2026-12-31)

The developer explicitly accepted Stage A, policies D1 through D11 and the nineteen-index additive plan. The consolidated decision report in the conversation is the approval record. Phase 1 alone is authorized: payment/event/refund persistence, financial invariants, internal atomic counter foundations, deposit expiry persistence and migration 0007 (12 indexes, total 69; seven ledger records). Online collection, provider calls, actual payments/refunds, operational expiry, review implementation, notification workers and checkout UI remain deferred. Reviews add four indexes only in Phase 4; notifications add three only in Phase 5.

Acceptance clarifications: providerPaidAt is verified provider occurrence time, receipt receivedAt is arrival time and verifiedAt/history at is local verification/processing time. Late verification never resurrects cancelled/expired appointments. Historical deposit satisfaction is separate from gross collected, successful refunded, reserved refunds and net retained amounts. Uncertainty is not definitive failure. Refund initiation and replay require current OWNER authority and backend verified password/TOTP reauthentication within ten minutes.

Review-only proof never grants appointment management or payment access. Missing email leaves required deposit and confirmation obligations intact; it does not auto-confirm a booking. Online BALANCE/FULL enum values authorize no collection route. Timestamped webhook mode is explicitly approved without automatic legacy downgrade. Notification cleanup must not reopen historical delivery: originating operation replays return existing outcomes without re-enqueue, and automated recreation of purged historical intents is prohibited. Any future archive replay requires a separately approved deduplication strategy before use. This is the replay boundary accompanying the 30/90 day terminal-state retention policy.

All four SPEC 0004 production gates remain open. Dedicated retaining database authorization is limited to salon_test_002, using existing dedicated credentials and fixture-only cleanup. No production/development database access, new dependency, commit or push is authorized.

## Summary

The product is a modular monolith with separate web and API applications. MongoDB uses shared collections and business scoped access. The design serves one salon first while keeping future reuse possible without adding SaaS billing or separate tenant infrastructure.

## Architecture style

The Next.js web application and NestJS API deploy separately. The API contains business modules in one codebase and one runtime boundary. Microservices, Redis, and a message broker are not part of the initial architecture.

The repository currently uses `frontend/` and `backend/` npm workspaces. Architecture documents use those current paths. A later repository cleanup may rename them only through a separate approved change.

## Applications

| Area | Technology | Responsibility |
|---|---|---|
| `frontend/` | Next.js 16, React, TypeScript, Tailwind CSS 4 | Public website, booking flow, customer account screens, and dashboard |
| `backend/` | NestJS 11, Express, TypeScript, Mongoose | REST API, validation, authorization, business rules, transactions, and integrations |
| MongoDB Atlas | MongoDB with transaction support | Application persistence and atomic slot reservation |
| `packages/shared/` | Reserved | Add only when a real shared contract exists |

## Data flow

Browser to Next.js web to versioned NestJS REST API to MongoDB Atlas.

External payment, email, and file storage providers are called only by backend adapters. Provider calls must not remain open inside MongoDB transactions.

## Tenant boundary

The first deployment has one configured business. The API still resolves a trusted `businessId` for every business operation. Protected requests derive it from the authenticated membership. Public requests resolve the server only `DEFAULT_BUSINESS_SLUG` through the unique business slug index. Hostname mapping belongs to a future multi salon increment.

Controllers and clients must not choose the authorization scope. Service and persistence methods require a trusted business context and include it in every business owned query.

## Backend modules

| Module | Responsibility | Primary collections |
|---|---|---|
| `auth` | Login, sessions, recovery, and CSRF controls | Defined by SPEC 0004 |
| `businesses` | Public identity, settings, categories, hours, and tenant resolution | `businesses` |
| `users` | Global identities | `users` |
| `memberships` | Business roles and ownership | `memberships` |
| `services` | Service catalogue and deposit overrides | `services` |
| `staff` | Account linked profiles, embedded service assignments with staff specific durations, public directory discovery, and later schedule eligibility | `staffProfiles`, `staffSchedules` |
| `appointments` | Availability, booking, lifecycle, and history | `appointments`, `slotReservations` |
| `payments` | Manual records, gateway verification, and refunds | `payments` |
| `reviews` | Future verified two way appointment ratings and moderation, pending SPEC 0007 reconciliation | `reviews` |
| `notifications` | Delivery intent and result | `notifications` |
| `analytics` | Read only business metrics | Reads appointments and payments |

The user facing word booking describes the flow. `appointments` is the canonical backend module and persistence name.

Phase 2 publishes eligible staff as directory entries. Phase 3 evaluates configured staff schedules against working time, and SPEC 0006 evaluates appointment availability against occupied duration and reservations.

## Layering

1. Controllers handle HTTP input, guards, DTO validation, and status codes.
2. Application services coordinate use cases and transactions.
3. Domain services hold rules such as status transitions and deposit calculations.
4. Persistence services run business scoped Mongoose queries.
5. Schemas define storage validation and indexes.
6. Mappers return explicit API response DTOs.
7. Provider adapters isolate email, storage, and payment integrations.

Business logic must not live in controllers or Mongoose hooks. Hooks may normalize local fields, but they must not perform cross collection writes or external calls.

## Frontend route direction

Public pages include `/`, `/services`, `/barbers`, `/gallery`, `/about`, `/contact`, and `/book`. Authentication uses `/login` and `/forgot-password`. Optional customer accounts add `/my-bookings` and `/account`. The dashboard groups appointments, calendar, services, staff, customers, payments, reports, and settings under `/dashboard`. The public website specification owns the gallery contract.

## Appointment transaction boundary

Hold creation, release, conversion, direct booking, cancellation and rescheduling use MongoDB transactions. Appointment and slot reservation changes commit or abort together. Every acquisition or move writes the business, selected user, linked membership and schedule in that order. The user write covers global deactivation even when it touches no business. Schedule edits also need a check for affected appointments before booking traffic starts. See [SPEC 0006 readiness](../verification/spec-0006-readiness.md).

The unique index on `{ businessId, staffProfileId, slotStartAt }` is the final concurrency control. Availability queries improve the user experience but do not guarantee ownership of a slot.

SPEC 0006 Phase 2 provides a read only availability module. A trusted business reader resolves catalogue, linked active staff identities, schedules and occupied intervals. A pure calculation reuses effective working windows and returns advisory starts in deterministic professional order. Live holds block only before expiry, and BOOKED rows remain independent of hold expiry. An appointment overlap fallback conservatively protects occupied spans. The endpoint performs no booking writes or transactional allocation. [Phase 2 implementation](../verification/spec-0006-phase-2-implementation.md).

Provider calls and notification delivery occur after commit. Appointment and payment history entries carry stable event ids. A later notification integration creates one intent from that event in the same business transaction, then a leased delivery worker calls the provider outside the transaction.

BookingModule implements Phase 3 temporary holds, direct and assisted creation, conversion and verified lookup. It revalidates through the existing write fence contract and established MongoDB transaction runner, with at most five booking callback attempts and a 15 second driver deadline. If the signing keyring is absent, writes fail closed while existing authentication and advisory availability remain available. If configured, startup verifies the managed baseline and performs the established aborted transaction probe before traffic is accepted. Calendar and ordinary staff deactivation writers now reject incompatible unresolved appointments under their shared business write. Security suspension preserves visits for Phase 4 management review.

Phase 4 adds protected appointment management in the same module. Lifecycle transactions fence current actor and serving identities as applicable, compare the expected appointment event version and persist one append only event. Rescheduling reuses the booking resolver with immutable financial snapshots and replaces only reservation differences atomically. Completion records the serving profile, global user and tenant membership separately from the recording actor. Management review derives eligibility exceptions from current authoritative records without delaying security suspension. [Phase 4 evidence](../verification/spec-0006-phase-4-implementation.md).

Manual payment recording and verified webhook processing create the payment record, update appointment payment counters, update original payment refund counters when applicable, and apply any resulting appointment confirmation transition in one transaction.

## Time and money boundaries

The API converts appointment instants to UTC before persistence. Recurring schedules remain business local wall clock rules and use the business timezone, initially `Africa/Lagos`. Weekdays use ISO values 1 through 7 and schedule intervals are half open. Node's built-in `Intl` resolves scheduling eligibility across UTC and local calendar boundaries.

All amounts cross API and persistence boundaries as integer kobo. Percentage settings use integer basis points. The frontend may format naira for display, but it never sends a floating point amount as an authoritative financial value.

## API conventions

1. Use `/api/v1`.
2. Use JSON and ISO 8601 timestamps.
3. Validate params, query values, and bodies.
4. Return response DTOs, never raw Mongoose documents.
5. Use cursor pagination for unbounded lists.
6. Include stable error codes and request IDs.
7. Use `409` for slot and idempotency conflicts.
8. Resolve business scope from trusted server context.

## Process health and dependency readiness

`GET /api/v1/health/live` confirms that the API runtime can answer requests. `GET /api/v1/health/ready` confirms that MongoDB responds and that the startup transaction probe succeeded. The probe inserts a random valid internal migration record inside a transaction and aborts it. Booking routes must not accept traffic when transaction capable MongoDB is unavailable.

## Deployment

Development, preview, and production use separate MongoDB databases and credentials. Production uses managed MongoDB with replica set transactions. Database users receive only the permissions needed by the application or migration job.

Production disables automatic Mongoose index creation. A controlled deployment step applies and verifies indexes and migrations before traffic depends on them.

Server only configuration includes `DEFAULT_BUSINESS_SLUG`, `GUEST_ACCESS_TOKEN_CURRENT_KID`, and `GUEST_ACCESS_TOKEN_KEYS_JSON`. Signed tokens include the key id. Rotation signs with the new current key and retains old verification keys until every token they signed has expired. Secrets never use a `NEXT_PUBLIC_` prefix.

## Appointment development acceptance

SPEC 0006 appointment backend development is complete. The [final acceptance and SPEC 0007 handoff](../verification/spec-0006-final-acceptance.md) records the twenty-criterion audit, retained concurrency evidence and operational prerequisites. Payment evidence, two-way ratings and appointment notification delivery remain future work. The existing authentication mail port accepts authentication messages only; extending it for appointment templates requires SPEC 0007 implementation. Full booking interfaces and optional customer-account release remain separately scoped. All four SPEC 0004 production gates remain open.

## Explicit non goals

1. No marketplace.
2. No multi branch model.
3. No SaaS subscription billing.
4. No database or collection per salon.
5. No microservices.
6. No mandatory Redis or queue broker.
7. No automated WhatsApp Business API messaging.
8. No live gateway payment collection until verification and webhook handling are implemented and tested.

## Later decisions

1. Hosting products for the web and API.
2. Object storage provider for images.
3. Payment gateway and email provider.
4. Retention and formal audit log requirements.
5. Whether customer history needs a canonical guest customer collection.

## SPEC 0007 Stage A reconciliation

The [readiness proposal](../verification/spec-0007-readiness.md) defines Paystack hosted deposits/refunds, durable webhook receipts, verified two way reviews and a MongoDB email outbox. Paystack and the existing Resend adapter are the approved product direction, replacing their earlier listing as undecided providers. Detailed contracts and D1 through D11 are accepted. No application module, worker or collection is implemented by Stage A.

Use injected provider ports, existing Node fetch and an explicit appointment mail type extension. All I/O stays outside retryable transactions. Propose a worker process from the same modular monolith for durable reconciliation/expiry/mail, with atomic MongoDB row leases, bounded polling and shutdown drain. Worker ownership/supervision is not assigned. Redis/BullMQ is not needed.

Consume original persisted event ids/time/version, not replay response values. Production financial cutover requires transactional outbox verification. Gross counters preserve late/duplicate money, without restoring slots. Reviews distinguish historical serving participants from current authority. Separate review grants and historical deposit satisfaction after refunds require explicit protocol/domain acceptance. All four SPEC 0004 production gates stay open.

## SPEC 0007 Phase 1 persistence boundary

Payment and provider event schemas, internal financial counter/refund reservation helpers, nullable appointment deadline and historical satisfaction evidence, and the independent migration 0007 manifest are implemented. The authorized retaining target uses 69 managed indexes and seven ledger records, preserving the original 57 definitions and six digests. Review and notification indexes remain deferred. See the [Phase 1 implementation and verification report](../verification/spec-0007-phase-1-implementation.md).

This adds no payment/provider/refund HTTP route, gateway adapter, webhook verification, actual collection/refund, review credential or notification worker. Internal success evidence in tests is fictional and is not external payment verification. Existing required deposit rules still gate confirmation and service entry; historical satisfaction permits preserving completed visits after refunds but never substitutes for current funds when starting a visit. Phase 2 and Phase 3 require separate assignments. All existing production release gates remain open.
