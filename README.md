# Premium Barbershop & Unisex Salon Platform

A premium, custom-branded booking and business management platform for a Nigerian unisex barbershop and hair salon.

## Project status

The monorepo includes authentication, catalogue and staff management, schedules, advisory availability and transactional booking and appointment management APIs. SPEC 0006 is development complete within its approved backend scope; see the [final acceptance and SPEC 0007 handoff](docs/verification/spec-0006-final-acceptance.md). The frontend includes the accepted authentication and staff integration surfaces. SPEC 0007 Phase 1 adds payment/event persistence and internal financial counter foundations; see the [implementation report](docs/verification/spec-0007-phase-1-implementation.md). SPEC 0007 Phase 2A adds the deposit provider adapter, verified webhook receipts, authoritative payment verification and safe deposit reconciliation, verified using simulated provider responses. See the [Phase 2A report](docs/verification/spec-0007-phase-2-implementation.md) and [separate Phase 2B setup checklist](docs/verification/spec-0007-phase-2b-checklist.md). External gateway requests, refund execution, full booking frontend and customer-only account release remain separately scoped. All four authentication production release gates remain open.

Booking routes require the server signing keyring documented in `.env.example` and verify the managed index baseline and transaction support before accepting writes.

## Approved stack

- npm workspaces
- Node.js 24.x
- Next.js 16, React and TypeScript
- Tailwind CSS 4 and shadcn/ui
- NestJS 11 with Express adapter
- MongoDB and Mongoose
- Jest, Supertest and Playwright

## Product decisions

- Nigerian market; NGN; `Africa/Lagos`.
- Custom-branded deployment for an individual business.
- Guest booking plus optional customer accounts.
- Manual or automatic booking confirmation, configurable by the business.
- Optional deposits, configurable by business/service.
- Premium, masculine-led but inclusive design.
- Modular monolith with separate web and API applications.

## Documentation

Start with `AGENTS.md`, then read:
- `docs/product/product-overview.md`
- `docs/product/business-requirements.md`
- `docs/product/user-journeys.md`
- `docs/architecture/system-architecture.md`
- `docs/architecture/database-design.md`
- `docs/architecture/api-contracts.md`
- `docs/architecture/security.md`
- `docs/specs/0001-project-foundation.md`
- `docs/specs/0002-database-foundation.md`
- `docs/specs/0003-core-business-users-memberships.md`

The full dependency aligned specification index is in `docs/README.md`.

## Repository

The project uses npm workspaces:

- `frontend/`: Next.js application.
- `backend/`: NestJS API.
- `packages/shared/`: reserved for a real shared contract or utility.

## Implementation discipline

Implement one numbered specification at a time. Run its checks, update documentation and report results before proceeding to the next specification.

## Local setup

Use Node.js 24 and install dependencies from the repository root:

```bash
npm install
```

Copy `.env.example` to `.env`, then replace the MongoDB placeholders with credentials for the intended development database. Never commit `.env`.

Start each workspace from the root:

```bash
npm run dev:frontend
npm run dev:backend
```

The API exposes `/api/v1/health/live` for process health and `/api/v1/health/ready` for database readiness. The existing `/api/v1/health` path is an alias for readiness. Readiness requires a successful startup transaction probe and a current MongoDB ping.

Run backend checks with:

```bash
npm run typecheck --workspace=salon-api
npm run lint --workspace=salon-api
npm run test --workspace=salon-api -- --runInBand
npm run test:e2e --workspace=salon-api -- --runInBand
npm run build --workspace=salon-api
```

Codex runs routine tests, lint, type checks, builds, and relevant server checks. The unit and HTTP integration suites use test providers without Atlas. Live database verification requires an explicitly authorized target. The developer manages credentials, approves dependency and architecture changes, and owns commits and pushes.

The API requires the authentication HMAC keys and TOTP keyring documented in `.env.example`. Use separate, randomly generated 32 byte keys encoded as unpadded base64url. See the [Phase 2 verification report](docs/verification/spec-0004-phase-2.md) for the retaining Atlas test command.

The SPEC 0003 transaction integration suite is opt in. See the [database verification runbook](docs/database-verification.md) for the PowerShell commands, dedicated test database setup, and index deployment procedure.
