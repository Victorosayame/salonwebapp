# 0001. Stabilise MongoDB tests and readiness checks

**Date**: 2026-11-30
**Status**: In Progress

## Summary

Keep the working Atlas integration and make the backend test runner understand the ESM package format used by NestJS Mongoose. Tests use the real connection token helper and controlled connection doubles. This keeps unit and HTTP integration tests independent of Atlas while preserving a separate live connectivity check.

## Requirements

**User stories**:

1. As a backend engineer, I want deterministic database readiness tests so that local and continuous integration checks do not depend on Atlas.
2. As an operator, I want the health route to distinguish a connected database from an unavailable database.

**Acceptance criteria**:

1. **AC-1**: Backend unit tests load `@nestjs/mongoose` without a package mock or an ESM execution error.
2. **AC-2**: Test providers use the exact token returned by the installed `getConnectionToken()` helper.
3. **AC-3**: Unit tests cover connected, disconnected, and failed ping behavior without opening a real MongoDB connection.
4. **AC-4**: HTTP integration tests return 200 for a connected double and 503 for an unavailable double at `/api/v1/health`.
5. **AC-5**: Backend type checking, linting, production build, unit tests, and HTTP integration tests pass on Node.js 24.
6. **AC-6**: Development startup connects to the configured Atlas database and `/api/v1/health` returns 200 without exposing the URI or credentials.
7. **AC-7**: No frontend behavior, database schema, authentication, booking, payment, or dashboard feature changes.

## Decision

**Chosen option**: Configure Jest for ESM and use the real token helper.

Keep the production TypeScript `NodeNext` settings and Atlas module wiring. Configure unit and HTTP integration Jest runs for ESM, remove the package mock, and use `getConnectionToken()` for test providers.

## Feature design

**Data model sketch**: No persistence or schema change.

**API surface**:

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/v1/health` | GET | Active Mongoose connection | Service status, database status, timestamp | Public | 503 when disconnected or ping fails |

**Value sourcing**:

| Action | Value produced or displayed | Source |
|---|---|---|
| Read health | `status` | Connection readiness and ping result |
| Read health | `service` | Stable backend service identifier |
| Read health | `database` | Active connection state and admin ping |
| Read health | `timestamp` | Server clock at request time |

**Key invariants**:

1. The default connection token comes from `getConnectionToken()`.
2. Ordinary unit and HTTP integration suites never open an Atlas connection.
3. A disconnected connection or failed ping produces `ServiceUnavailableException` and HTTP 503.
4. Test output and committed configuration never contain MongoDB credentials.

**Security model**: The readiness route is public and returns only service state. It must not return database names, hosts, connection strings, credentials, or raw errors.

**Critical test scenarios**:

1. Connected state and successful ping return the healthy payload, verifies **AC-1**, **AC-2**, and **AC-3**.
2. Disconnected state returns a service unavailable exception, verifies **AC-3**.
3. Ping rejection returns a service unavailable exception, verifies **AC-3**.
4. HTTP requests receive 200 and 503 from controlled providers, verifies **AC-4**.
5. Live development startup reports connected through the configured local secret, verifies **AC-6**.

## Build plan

1. Configure both Jest suites for ESM execution while preserving production `NodeNext` compilation, satisfies **AC-1** and **AC-5**.
2. Replace the package mock and guessed provider with `getConnectionToken()` and connection doubles, satisfies **AC-2** and **AC-3**.
3. Align HTTP integration setup with the global API prefix and add healthy and unavailable route cases, satisfies **AC-4**.
4. Add a backend type check command and run the complete backend quality gate, satisfies **AC-5** and **AC-7**.
5. Start the development API with the ignored root environment and verify Atlas health without printing secret values, satisfies **AC-6**.
6. Update setup and test documentation with the real commands and test boundaries, satisfies **AC-5** and **AC-7**.

## Consequences

**Positive**:

1. Tests use the real NestJS Mongoose integration contract.
2. Database readiness behavior is deterministic and covered at service and HTTP boundaries.
3. Atlas is not required for routine test runs.

**Negative and tradeoffs**:

1. Jest commands require Node VM module support.
2. Any future Jest configuration must preserve ESM handling for ESM only dependencies.

**Neutral**:

1. Production MongoDB configuration and application module structure remain unchanged.

## Migration plan

**Strategy**: No migration needed.

**Rollback**: Revert the test configuration and test changes. Production data and Atlas configuration are unaffected.

**Risks**: A partially updated unit or HTTP integration configuration could make one suite pass while the other still executes as CommonJS.

## Rationale

Reasoning and options: see [rationale.md](rationale.md).
