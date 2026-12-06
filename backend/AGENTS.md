# Backend API

## Overview

This workspace contains the NestJS API and its MongoDB connectivity. It owns HTTP configuration, dependency readiness, backend tests, and future server side business modules.

## Key files

| File | Owns |
|---|---|
| `src/main.ts` | API bootstrap, version prefix, CORS, and port binding |
| `src/app.module.ts` | Root configuration and MongoDB module wiring |
| `src/app.service.ts` | Process and database readiness response |
| `src/app.controller.spec.ts` | Unit coverage with no live database dependency |
| `test/app.e2e-spec.ts` | HTTP integration coverage |

## Commands

Codex runs routine backend checks and records the results. Use only a separately authorized disposable database for persistence tests and index deployment verification. The developer manages credentials and owns dependency approvals, commits, and pushes.

```bash
npm run start:dev --workspace=salon-api
npm run build --workspace=salon-api
npm run lint --workspace=salon-api
npm run typecheck --workspace=salon-api
npm run test --workspace=salon-api
npm run test:e2e --workspace=salon-api
```

## Conventions

Unit tests must replace database boundaries with explicit Nest providers and must not connect to Atlas.

HTTP integration tests must use the same API prefix and application setup as production bootstrap.

Database readiness must return HTTP 503 when MongoDB is unavailable and must never expose connection strings or credentials.

Keep controllers thin and keep readiness logic in the service layer.

Keep authentication indexes in `0002-auth-indexes` and preserve the core manifest and checksum. Auth policies use `RateLimitService` rather than the counter model. See the [Phase 1 runbook](../docs/verification/spec-0004-phase-1.md).

Use the shared HTTP setup for authentication integration tests. Follow the [retaining auth runbook](../docs/verification/spec-0004-phase-2.md) for Atlas tests that preserve indexed collections and the migration ledger.

## Gotchas

The default Mongoose connection token must come from the installed NestJS Mongoose integration. Do not guess or duplicate its string value.

Jest runs TypeScript tests as ESM through Node VM modules and `tsconfig.spec.json`. ESM tests import the `jest` object from `@jest/globals`.

The root environment file is local and ignored. Tests that require a database must use an explicit test environment and isolated credentials.

## Related specs

See `../docs/specs/0002-database-foundation.md` for database conventions and `../docs/specs/0003-core-business-users-memberships.md` for the current persistence slice.

_Drafted by /audit from the repo, worth a quick human pass. Edit freely: once a line stops matching this draft, later runs treat it as curated and will flag rather than overwrite it._
