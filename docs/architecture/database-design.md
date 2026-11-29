# Database Design

## Conventions
- MongoDB + Mongoose, ObjectId identifiers.
- `businessId` on every business-owned record.
- Integer kobo for money.
- UTC BSON Date for instants.
- IANA timezone string on business configuration; default `Africa/Lagos`.
- `createdAt` and `updatedAt`.
- Compound indexes support business-scoped queries.
- Deactivate referenced catalogue records instead of hard deletion.

## Collections
1. `businesses`: identity, contact, timezone, currency and booking settings.
2. `users`: owner, manager and staff login identities.
3. `sessions`: hashed opaque session tokens, expiry and revocation.
4. `service_categories`: salon service groupings.
5. `services`: name, slug, priceKobo, durationMinutes, bufferMinutes, eligible staff and deposit policy.
6. `staff`: profiles, specialties, active state and linked user.
7. `staff_schedules`: weekly working hours and breaks.
8. `schedule_exceptions`: staff or business closures/custom hours.
9. `business_hours`: weekly opening hours and breaks.
10. `customers`: name, normalised phone, optional email/account association.
11. `bookings`: reference, business/customer/staff/service IDs, status, source, UTC interval, timezone, snapshots, deposit snapshot and idempotency key.
12. `slot_reservations`: unique occupied slot keys used to prevent concurrent overlap.
13. `payments`: amountKobo, method, status, type, booking and provider references.
14. `gallery_items`: image URLs, captions, publication state and ordering.
15. `notifications`: recipient, channel, template and delivery state.
16. `audit_logs`: actor, action, entity and concise change summary.

## Important indexes
- `businesses`: unique `{ slug: 1 }`.
- `users`: unique business + normalised email/phone where present.
- `sessions`: unique token hash; TTL on expiry; validate expiry in application code.
- `services`: unique business + slug; business + active + sort order.
- `staff`: unique business + slug; business + active + display order.
- `staff_schedules`: unique business + staff + day of week.
- `customers`: unique business + normalised phone where present.
- `bookings`: unique business + reference; business + startAt + status; business + staffId + startAt + endAt + status; business + customerId + startAt descending; partial unique idempotency key.
- `slot_reservations`: unique `{ businessId: 1, staffId: 1, slotStartAt: 1 }`.
- `payments`: business + booking + createdAt; partial unique business + provider reference.

## Booking snapshots
At creation, snapshot service name, price, duration, buffer and staff display name. Later catalogue edits must not rewrite historical bookings.

## Booking status
`PENDING`, `PENDING_PAYMENT`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `NO_SHOW`.

## Payment status
`PENDING`, `SUCCEEDED`, `FAILED`, `REFUNDED`, `PARTIALLY_REFUNDED`.

## Payment method
`CASH`, `BANK_TRANSFER`, `POS`, `PAYSTACK`, `OTHER`.

## Deposit policy
`NONE`, `OPTIONAL`, `REQUIRED`; amount type `FIXED` or `PERCENTAGE`. Store fixed values in kobo and percentage in basis points. Snapshot calculated deposit amount at booking creation.

## Concurrency requirement
A normal compound index on booking start/end fields cannot prevent arbitrary interval overlap. Use transaction-backed slot reservation records with a documented fixed slot granularity (initially 15 minutes) or another reviewed atomic reservation strategy. The selected MongoDB environment must support transactions. Booking and reservation writes/deletes must occur atomically. Integration tests must prove only one overlapping concurrent request succeeds.

## Privacy
Never store plaintext passwords or session tokens. Avoid sensitive free-text customer notes. Do not expose customer data publicly.
