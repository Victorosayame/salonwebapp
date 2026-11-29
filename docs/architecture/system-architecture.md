# System Architecture

## Architecture style
Modular monolith with independently deployed web and API applications.

## Applications
- `apps/web`: Next.js 16 App Router, React, TypeScript, Tailwind CSS 4, shadcn/ui.
- `apps/api`: NestJS 11 using Express adapter, TypeScript, Mongoose.
- `packages/*`: reserved for genuinely shared contracts/utilities; do not create abstractions prematurely.

## Data flow
Browser → Next.js web → versioned NestJS REST API → MongoDB/Mongoose.
External integrations are accessed through backend provider/service adapters.

## Backend modules
- auth
- users
- business
- services
- staff
- customers
- bookings
- appointments
- payments
- business-hours
- gallery
- notifications
- analytics

## Layering
- Controller: HTTP boundary, guards and DTOs.
- Service: use cases and business rules.
- Repository: persistence operations where abstraction is justified.
- Schema: Mongoose persistence model.
- DTO/mapper: validate requests and shape responses.

## Frontend route direction
Public: `/`, `/services`, `/barbers`, `/gallery`, `/about`, `/contact`, `/book`.
Auth: `/login`, `/forgot-password`.
Customer: `/my-bookings`, `/account` when optional account capability is implemented.
Dashboard: `/dashboard`, `/dashboard/appointments`, `/dashboard/calendar`, `/dashboard/services`, `/dashboard/staff`, `/dashboard/customers`, `/dashboard/payments`, `/dashboard/reports`, `/dashboard/settings`.

## API conventions
- Prefix `/api/v1`.
- JSON.
- ISO 8601 timestamps.
- Explicit DTOs and pagination.
- Stable machine-readable error codes.
- No raw Mongoose document exposure.
- Business scope resolved from trusted server-side context.

## Deployment
Web and API deploy separately. Use managed MongoDB. Development, preview and production use separate credentials/databases. MongoDB environment must support transactions before the booking reservation implementation.

## Explicit non-goals
No microservices, marketplace, SaaS billing or mandatory Redis infrastructure in the MVP.
