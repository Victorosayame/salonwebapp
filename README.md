# Premium Barbershop & Unisex Salon Platform

A premium, custom-branded booking and business management platform for a Nigerian unisex barbershop and hair salon.

## Project status

**Preparation complete.** Implementation has not started. The first implementation milestone is `docs/specs/0001-project-foundation.md`.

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

The project uses npm workspaces. Expected workspaces:
- `apps/web`
- `apps/api`
- `packages/*`

## Implementation discipline

Implement one numbered specification at a time. Run its checks, update documentation and report results before proceeding to the next specification.

## Local setup

Setup commands will be finalised during SPEC-0001 after the workspace manifests and application scaffolds have been created. Do not invent environment values; copy `.env.example` and fill in local values as documented.
