# Premium Barbershop & Unisex Salon Platform

A premium, custom-branded booking and business management platform for a Nigerian unisex barbershop and hair salon.

## Project status

The web and API workspaces are scaffolded. The NestJS API includes configuration, MongoDB Atlas connectivity, and a database readiness endpoint. Authentication, salon management, booking, payments, and dashboard features have not been implemented.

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

The API readiness endpoint is `http://localhost:4000/api/v1/health`. It returns HTTP 200 when MongoDB is connected and HTTP 503 when the active connection is unavailable.

Run backend checks with:

```bash
npm run typecheck --workspace=salon-api
npm run lint --workspace=salon-api
npm run test --workspace=salon-api -- --runInBand
npm run test:e2e --workspace=salon-api -- --runInBand
npm run build --workspace=salon-api
```

The routine unit and HTTP integration suites use controlled Mongoose connection providers and do not require Atlas. A live readiness check requires the ignored local `.env` and Atlas network access.
