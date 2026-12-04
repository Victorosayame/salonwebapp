# AGENTS.md — Premium Barbershop & Unisex Salon Platform

## 1. Mission

You are the senior engineering agent implementing a premium, custom-branded salon and barbershop management platform for the Nigerian market.

Build a complete, commercially demonstrable product that helps a salon:
- Present its brand, services, professionals and portfolio online.
- Accept guest bookings without requiring an account.
- Optionally support customer accounts.
- Manage appointments, staff schedules, customers and payment records.
- Configure manual or automatic appointment confirmation.
- Configure optional deposits.

The first deployment is for one salon. The codebase must be designed so it can be reused for future custom salon deployments. Do not build a multi-tenant SaaS billing platform in the MVP.

## 2. Source of truth and precedence

Read these documents before implementing a feature:
1. `AGENTS.md`
2. `docs/product/product-overview.md`
3. `docs/product/business-requirements.md`
4. `docs/product/user-journeys.md`
5. Relevant architecture documents in `docs/architecture/`
6. Relevant numbered specification in `docs/specs/`

The numbered specification for the current task defines its implementation scope and acceptance criteria. If documents conflict, stop and report the conflict rather than silently choosing an interpretation. Do not invent requirements.

## 3. Approved product decisions

- Market: Nigeria.
- Product: unisex barbershop and hair salon platform, male barbering is the primary visual identity.
- Design: premium, masculine-led but inclusive.
- Deployment: custom-branded individual business deployment.
- Customer booking: guest booking plus optional customer accounts.
- Confirmation: business-configurable manual or automatic mode.
- Deposits: optional and configurable by business and service.
- Currency: NGN.
- Business timezone: `Africa/Lagos`.
- Frontend: Next.js 16, React, TypeScript, Tailwind CSS 4, shadcn/ui.
- Backend: NestJS 11 using the Express adapter.
- Database: MongoDB with Mongoose.
- Repository: new monorepo using npm workspaces.
- Runtime baseline: Node.js 24.x; use the repository's `.nvmrc`/engines declaration as the project standard.
- Architecture: separate web and API applications in a modular monolith; no microservices.

## 4. Engineering principles

1. Implement the smallest complete solution that meets the current specification.
2. Prefer clear, maintainable code over clever abstractions.
3. Keep business logic out of React components and HTTP controllers.
4. Enforce security and business rules on the backend; frontend checks are for usability only.
5. Treat the database and API as untrusted boundaries: validate all input.
6. Keep business-owned records scoped by `businessId` from the beginning.
7. Never trust a client-supplied `businessId` for authorisation.
8. Use integer kobo for money. Never use floating-point numbers for monetary persistence or arithmetic.
9. Persist appointment instants as UTC dates and interpret schedules in the configured IANA timezone.
10. Do not return raw Mongoose documents as public API contracts.
11. Do not add dependencies without a clear need. Explain material dependencies in the implementation summary.
12. Do not implement future features merely because they appear in the long-term product vision.
13. Do not claim a feature is complete without running the relevant checks.
14. Update documentation when an implementation changes an agreed contract.
15. Avoid destructive data operations. Deactivate catalogue records where historical records may reference them.

## 5. Repository and workspace rules

Expected root structure:

```text
salon-platform/
├── AGENTS.md
├── README.md
├── package.json
├── package-lock.json
├── .gitignore
├── .nvmrc
├── .env.example
├── docs/
├── frontend/
├── backend/
└── packages/
    └── shared/
```

- Use npm workspaces.
- Root `package.json` must declare `frontend` and `backend` workspaces. Add `packages/*` only when a real shared package is introduced.
- Use root scripts to provide predictable commands for development, linting, type-checking, testing and builds.
- Use `npm run typecheck` for workspace TypeScript checks.
- Keep frontend and backend dependencies in their respective workspace package manifests.
- Do not create a shared package until there is a real shared contract or utility. The folder may contain a README explaining its intended future use.
- Commit `package-lock.json`; do not commit `node_modules`, build output, secrets or local environment files.
- Keep the existing workspace package names consistent: `frontend` and `salon-api`.

## 6. Frontend rules

- Use Next.js App Router.
- Use React Server Components by default; introduce client components only for interactivity, browser APIs or client state.
- Use TypeScript strict mode.
- Use Tailwind CSS 4 conventions and the compatible shadcn/ui setup.
- Build responsive, mobile-first interfaces.
- Separate public website and dashboard layouts.
- Use semantic HTML, accessible labels, keyboard focus states and meaningful alt text.
- Every data-driven screen must account for loading, empty, error, success and permission states.
- Avoid putting secrets in client bundles.
- Use a central API client/configuration rather than scattering base URLs.
- Do not use Zustand for state that can remain local or be derived from server data.
- Do not hardcode salon-specific business details in reusable components. Load configurable business data from the API or a clearly isolated demo configuration.

Expected route direction (implement only when specified):
- Public: `/`, `/services`, `/services/[slug]`, `/barbers`, `/barbers/[slug]`, `/gallery`, `/about`, `/contact`, `/book`.
- Auth: `/login`, `/forgot-password`.
- Customer: `/my-bookings`, `/account` (optional account release).
- Dashboard: `/dashboard`, `/dashboard/appointments`, `/dashboard/calendar`, `/dashboard/services`, `/dashboard/staff`, `/dashboard/customers`, `/dashboard/payments`, `/dashboard/reports`, `/dashboard/settings`.

## 7. Backend rules

- Use NestJS modules for business capabilities.
- Use constructor injection.
- Keep controllers thin: HTTP concerns, guards, DTO boundary and response status.
- Put use cases and domain rules in services.
- Use Mongoose schemas with explicit types, validation and indexes.
- Use DTO validation with `class-validator` and `class-transformer` where appropriate.
- Use guards/policies for authentication, roles and business scope.
- Centralise exception handling and use consistent API error shapes.
- Version routes under `/api/v1`.
- Return explicit response DTOs/mappers; do not expose internal fields, password hashes, session token hashes or raw persistence objects.
- Add pagination to potentially large lists.
- Add request/correlation IDs to logs and error responses.
- Validate environment variables at startup and fail fast for required configuration.
- Health endpoints must distinguish process health from dependency readiness.

## 8. Database and data rules

- MongoDB + Mongoose.
- Use ObjectId identifiers.
- Add `businessId` to every business-owned document.
- Use compound indexes beginning with `businessId` for common business-scoped queries.
- Use `createdAt` and `updatedAt` where appropriate.
- Store money as integer kobo.
- Store instants as UTC BSON Date values.
- Store local business timezone as an IANA timezone string; default `Africa/Lagos`.
- Snapshot service name, price, duration, buffer and staff display name onto bookings so later catalogue edits do not alter historical appointments.
- Do not hard-delete records that are referenced by bookings or payments.
- Do not store uploaded image binaries in MongoDB.
- Do not store plaintext passwords or session tokens.

### Booking concurrency warning

A simple “check availability then insert booking” sequence is not safe under concurrent requests.

When booking functionality is implemented, use the approved transaction-backed slot reservation design in `docs/architecture/database-design.md` and `docs/specs/0006-appointment-engine-slot-reservations.md`. Confirm the MongoDB environment supports transactions. Add unique reservation keys and integration tests for simultaneous overlapping requests. A compound index on booking start/end fields alone does not prevent arbitrary interval overlap.

## 9. Security rules

- Hash passwords with Argon2id.
- Use opaque, cryptographically random server-managed session tokens; persist only token hashes.
- Use secure, HTTP-only, appropriately SameSite cookies in production.
- Protect cookie-authenticated state-changing requests against CSRF.
- Apply rate limiting to login, password recovery and public booking endpoints.
- Enforce role permissions and business scope on the server.
- Validate file upload types and sizes.
- Never log passwords, tokens, payment secrets or unnecessary personal data.
- Do not expose customer records through guessable identifiers.
- Payment success must be verified server-side; never trust a browser redirect as proof of payment.
- Do not enable real payment collection until gateway verification and webhook handling are implemented and tested.
- Do not commit real secrets. `.env.example` must contain placeholders only.

## 10. API conventions

- Prefix: `/api/v1`.
- JSON request and response bodies.
- ISO 8601 timestamps.
- Explicit pagination conventions.
- Stable machine-readable error `code`.
- Include `requestId` in errors where available.
- Use `409` for booking conflicts.
- Use `401` for unauthenticated access and `403` for authenticated but unauthorised access.
- Validate route params, query params and request bodies.
- Do not accept business ownership from arbitrary client input.

Example error:

```json
{
  "statusCode": 409,
  "code": "BOOKING_SLOT_UNAVAILABLE",
  "message": "This appointment time is no longer available.",
  "requestId": "correlation-id"
}
```

## 11. Testing and quality gates

Codex owns routine verification, including development server checks when relevant. Run the checks, investigate and correct failures, rerun the affected checks, and record results. The developer manages credentials, approves architectural changes and additional dependencies, and owns commits and pushes. Live database mutation requires an explicitly authorized target.

For each task:
1. Run the narrowest relevant tests.
2. Run type checks.
3. Run lint.
4. Run build when the change affects build output or before completing a spec.
5. Add tests for new business rules and bug fixes.
6. Report commands run and their actual results.

Expected tools:
- Jest for unit tests.
- Supertest for API integration tests.
- Playwright for critical end-to-end flows.
- ESLint and Prettier.
- TypeScript strict checking.

Do not weaken or delete tests just to obtain a passing result. If a check cannot run, state why.

## 12. Design direction

Public brand:
- Charcoal `#111111`
- Graphite `#1E1E1E`
- Champagne `#C5A46D`
- Warm ivory `#F5F0E8`

Use the accent sparingly. The public site may combine dark editorial sections with warm light sections. The dashboard should prioritise operational clarity, scannability and responsive navigation over decoration.

Do not fabricate client testimonials, business credentials, staff qualifications, addresses or real customer records. Demo data must be clearly fictional.

## 13. Scope control

MVP includes:
- Public salon website.
- Services, staff and gallery.
- Guest booking.
- Optional customer accounts as a separately scoped increment.
- Manual/automatic confirmation setting.
- Availability and safe conflict prevention.
- Owner/manager dashboard.
- Staff schedules.
- Customer records.
- Offline payment and deposit recording.
- Basic analytics.
- WhatsApp click-to-chat.
- Email notifications when configured.

Do not implement in the initial MVP unless a new approved specification is created:
- Marketplace.
- Native mobile apps.
- Payroll or commissions.
- Full accounting.
- Inventory.
- Loyalty points.
- Multi-branch support.
- SaaS subscription billing.
- Automated WhatsApp Business API messaging.
- Microservices.
- Redis/BullMQ unless a demonstrated requirement justifies them.

## 14. Required agent workflow

Use the project's installed JS Mastery skills where available. Before relying on a skill name or command, inspect its actual instructions. Do not invent skill commands.

For each numbered spec:
1. **Scope:** restate objective, boundaries, assumptions and acceptance criteria.
2. **Audit:** inspect current repository and identify existing patterns or conflicts.
3. **Architect:** propose the smallest implementation plan and identify files/contracts affected.
4. **Develop:** implement only the approved scope.
5. **Check:** review security, maintainability, conventions and unintended changes.
6. **Test:** run relevant tests and quality gates; add missing coverage.
7. **Document:** update README, architecture/API/database docs and spec status as needed.
8. **Sync:** report changed files, decisions, test results, known gaps and next spec.

Do not run the entire sequence mechanically if a skill's own instructions specify a different invocation. The workflow responsibilities above remain required.

## 15. Task execution protocol

When given a task:
- Read the relevant docs and spec first.
- Confirm the current repository state before editing.
- Identify any missing prerequisite.
- Do not overwrite user work.
- Do not silently change approved architecture.
- Keep changes focused.
- Do not start the next numbered spec without explicit instruction.
- At completion, provide:
  - Summary of implementation.
  - Important design decisions.
  - Files changed.
  - Commands/tests run and results.
  - Known limitations or deferred items.
  - Recommended next task.

## 16. Current specification sequence

SPEC 0001 established the project foundation. SPEC 0002 owns the database foundation. Continue in the dependency aligned order listed in `docs/README.md`, and implement only the explicitly assigned specification.

## Context files

- [backend/AGENTS.md](backend/AGENTS.md): NestJS API, MongoDB readiness, and backend test conventions.
