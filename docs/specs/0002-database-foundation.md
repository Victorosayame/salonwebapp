# SPEC 0002: Configuration and Database Foundation

**Date:** 2026-11-30
**Status:** Complete. Verified on 2026-12-05.

See the [SPEC 0002 verification report](../verification/spec-0002.md) for the live evidence.

The 2026-12-04 live verification attempt stopped at credential preflight. Live startup and health checks, the transaction probe, and deployment and migration recording remain pending. See the [verification runbook](../database-verification.md#live-verification-attempt-2026-12-04).

The later root Atlas attempt parsed the existing configuration and stopped at TLS connection setup. See [root Atlas verification](../database-verification.md#root-atlas-verification-2026-12-04).

On 2026-12-05, the dedicated Atlas account connected to the exact test target but could not list its collections. Live verification stopped before startup, the transaction probe and deployment. See the [dedicated Atlas attempt](../database-verification.md#dedicated-atlas-verification-2026-12-05).
**Architecture decision:** Accepted
**Depends on:** SPEC 0001

## Summary

Complete the MongoDB and Mongoose foundation used by every later business module. The current API already has a basic Atlas connection and readiness check. This specification keeps that work, adds validated configuration, transaction capability checks, schema conventions, controlled index management, and a safe migration pattern.

## Objective

Provide one reliable database connection layer and one set of persistence rules before domain schemas are implemented.

## Scope

1. Validate required API and MongoDB configuration at startup.
2. Configure Mongoose connection behavior for development, test, and production.
3. Keep process health separate from MongoDB readiness.
4. Verify that the target MongoDB deployment supports transactions.
5. Establish shared schema, ObjectId, timestamp, money, timezone, and tenant conventions.
6. Establish explicit index creation and migration procedures.
7. Provide test helpers that do not connect routine unit tests to Atlas.

## Non goals

1. No business domain collections.
2. No authentication or session schema.
3. No appointment, slot reservation, payment, review, or notification schema.
4. No production data migration.
5. No new deployment provider.
6. No application feature endpoints.

## Current repository state

`backend/src/app.module.ts` already loads `MONGODB_URI` and creates a Mongoose connection. `backend/src/app.service.ts` already pings MongoDB for readiness. Implementation should refine these files and preserve their working behavior rather than add a second connection path.

## Data models

This specification introduces no business domain model. A migration runner may use an internal `databaseMigrations` collection.

### Database migration record

| Field | Type | Required | Rule |
|---|---|---|---|
| `_id` | ObjectId | yes | MongoDB identity |
| `migrationId` | string | yes | Stable ordered identifier |
| `checksum` | string | yes | Detects a changed migration after application |
| `appliedAt` | Date | yes | UTC instant |
| `durationMs` | integer | yes | Zero or greater |
| `appliedBy` | string | yes | Safe deployment identity, no secret |

## Relationships

The migration record has no business relationship and no `businessId`. It is operational metadata for one database. All later business owned schemas must reference `businesses._id` through required `businessId` fields.

## Mongoose conventions

1. Define explicit collection names.
2. Use explicit TypeScript field types and Mongoose validators.
3. Use `strict: "throw"` for domain schemas.
4. Use Mongoose timestamps for `createdAt` and `updatedAt`.
5. Use ObjectId references and validate referenced records inside the same business.
6. Use response DTOs and mappers. Never return raw documents.
7. Store money as integer kobo.
8. Store instants as UTC Date values.
9. Store recurring local schedule values separately from instants.
10. Set `autoIndex: false` in production.
11. Keep cross collection business rules in services, not Mongoose hooks.

## Indexes

1. Unique `{ migrationId: 1 }` on `databaseMigrations`.
2. Every later common business query index begins with `businessId`.
3. Unique indexes that allow null values use a partial filter, not a plain sparse assumption.
4. Index names are explicit and stable so deployment checks can compare expected and actual definitions.
5. Obsolete indexes are removed only through a reviewed migration after old code stops using them.

## Validation rules

1. `MONGODB_URI` is required outside tests that supply a mocked connection.
2. `API_PORT` is an integer from 1 through 65535.
3. `FRONTEND_ORIGIN` is an allowed absolute origin.
4. Production fails startup when required configuration is missing or invalid.
5. The application database name must not be inferred from untrusted request data.
6. Migration identifiers and checksums are immutable after application.

## Transaction support

The booking engine requires replica set transactions. Readiness for booking must verify more than TCP connectivity. A startup and deployment check opens a session, inserts a random valid probe record into `databaseMigrations` inside a transaction, aborts it, and reports failure without exposing connection details. A read only transaction is not sufficient proof.

Routine health requests should not open a transaction. They use a bounded database ping. Transaction capability is checked during deployment and may be cached as application readiness metadata.

## Environment contract

| Variable | Required | Purpose |
|---|---|---|
| `NODE_ENV` | yes | Runtime mode |
| `API_PORT` | yes | API listen port |
| `FRONTEND_ORIGIN` | yes | CORS origin |
| `MONGODB_URI` | yes for a live API | Server only Atlas connection string |
| `MONGODB_AUTO_INDEX` | no | Development override, production remains false |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | no | Bounded startup and readiness wait |
| `DEFAULT_BUSINESS_SLUG` | yes outside isolated tests | Server only business selected by public routes |
| `GUEST_ACCESS_TOKEN_CURRENT_KID` | required before guest booking | Identifier of the active HMAC signing key |
| `GUEST_ACCESS_TOKEN_KEYS_JSON` | required before guest booking | Server only key map containing the active key and retained verification keys |

`.env.example` contains placeholders only. MongoDB credentials never use a `NEXT_PUBLIC_` prefix.

## Health contract

1. `GET /api/v1/health/live` answers whether the NestJS process can serve requests.
2. `GET /api/v1/health/ready` answers HTTP `200` only when MongoDB is connected, responds to a ping, and the startup transaction probe succeeded.
3. Dependency readiness answers HTTP `503` when MongoDB is unavailable.
4. Responses expose status, service name, database state, and time only.
5. Responses never expose URI, host, database credentials, topology, or stack trace.
6. Preserve `GET /api/v1/health` as a compatibility alias for dependency readiness.

## Migration and index management

The deployment commands use declarations from the business, user, membership, and migration schemas. Production disables automatic index and collection creation. The controlled deployment records its initial core index migration with a SHA-256 checksum after verifying the indexes. A changed checksum blocks replay. The [verification runbook](../database-verification.md) covers deployment and recovery.

Each database change includes an idempotent migration function, checksum, forward steps, validation, and rollback notes. Data backfills use bounded batches and can resume safely.

Production deployment order is:

1. Validate configuration and transaction capability.
2. Inspect data for conflicts.
3. Apply compatible backfills.
4. Create new indexes.
5. Verify index definitions.
6. Deploy code that depends on the new contract.
7. Remove old fields or indexes only in a later release.

## Security requirements

1. Use a least privilege MongoDB application user.
2. Use a separate controlled identity for migrations when elevated index permissions are needed.
3. Redact connection strings and credentials from logs and errors.
4. Do not allow request values to select a database or collection.
5. Use TLS through the managed MongoDB connection.
6. Limit connection pool and server selection waits to protect the API during dependency failure.

## Acceptance criteria

1. **AC-1:** The API validates required configuration before accepting traffic.
2. **AC-2:** The API uses one shared Mongoose connection configured from server only environment values.
3. **AC-3:** Process health and MongoDB readiness have distinct meanings and return safe responses.
4. **AC-4:** Startup and deployment checks prove the configured MongoDB environment can execute transactional writes by inserting and aborting a random probe.
5. **AC-5:** Production disables automatic index creation.
6. **AC-6:** The repository contains an idempotent pattern for applying and recording migrations and indexes.
7. **AC-7:** Unit and HTTP tests can replace the database boundary without Atlas access.
8. **AC-8:** No business domain schema is created by this specification.

## Testing requirements

1. Unit test valid and invalid configuration values.
2. Unit test readiness for connected, disconnected, missing database, and ping failure states.
3. HTTP test `/api/v1/health/live` and `/api/v1/health/ready` status codes and safe response shape.
4. Integration test a transaction against an isolated transaction capable database when explicit test credentials are available.
5. Test migration idempotency by applying the same migration twice.
6. Test checksum mismatch detection.
7. Test index verification against expected names and definitions.

## Dependencies

1. SPEC 0001 project foundation.
2. A MongoDB Atlas deployment or local replica set that supports transactions.
3. Existing NestJS Config and Mongoose integration.
4. SPEC 0004 owns sessions and password authentication.

## Implementation sequence

1. Reconcile current connection and readiness code with this contract.
2. Add typed startup configuration validation.
3. Separate process health from dependency readiness.
4. Add the transaction capability deployment check.
5. Add shared persistence conventions and test providers.
6. Add the migration record and idempotent runner pattern.
7. Add controlled index creation and verification commands.
8. Update `.env.example` and setup documentation.
9. Run the required unit, HTTP, transaction, type, lint, and build checks during implementation.

## Important tradeoffs

Explicit migrations and disabled production auto index behavior add deployment work. They avoid surprise index changes and make unique constraint rollout safer.

Transaction verification adds one deployment prerequisite. It prevents the appointment engine from reaching production on a MongoDB topology that cannot uphold its concurrency contract.

## Deferred decisions

1. The hosting platform and deployment pipeline.
2. Production backup and point in time restore policy.
3. Formal retention and data residency requirements.
