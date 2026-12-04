# SPEC-0001 — Project Foundation

**Status:** Implemented and manually verified
**Priority:** P0
**Depends on:** Project preparation documents
**Next spec:** SPEC-0002 — Configuration and Database Foundation

## 1. Objective

Create a clean npm-workspaces monorepo containing a Next.js 16 web application and a NestJS 11 API application. Establish baseline TypeScript, linting, formatting, environment examples, root scripts, local developer documentation and a working API health endpoint.

This spec establishes the development foundation only. It does not implement salon business features.

## 2. Scope

### In scope
- Initialise Git repository if not already initialised.
- Create root npm workspace.
- Create `frontend/` using Next.js 16 and TypeScript.
- Create `backend/` using NestJS 11 with Express adapter.
- Add Node.js 24.x version guidance and engines.
- Configure consistent lint/format/type-check scripts.
- Add `.gitignore`.
- Add `.env.example` with placeholders only.
- Add API health endpoint.
- Configure CORS for local frontend origin through environment configuration.
- Add root README setup instructions.
- Verify both apps can run independently and through root scripts.

### Out of scope
- MongoDB/Mongoose connection and domain schemas.
- Authentication and sessions.
- Business, staff, service or customer modules.
- Booking engine.
- Payment integration.
- Dashboard and public salon UI beyond the default scaffold.
- Production deployment.
- Redis, queues, microservices or multi-tenant billing.

## 3. Workspace requirements

Use npm workspaces.

Expected root `package.json`:
- `private: true`
- workspaces include `frontend` and `backend`; `packages/*` may be included when a real shared package is introduced.
- predictable scripts for `dev`, `build`, `lint`, `typecheck` and `test`.
- package manager is npm; commit `package-lock.json`.

Use package names:
- `frontend`
- `salon-api`

Do not add a shared package dependency until there is a concrete shared contract. A placeholder `packages/shared/README.md` is acceptable.

## 4. Web application requirements

- Next.js 16 App Router.
- TypeScript strict mode.
- Tailwind CSS 4 compatible setup.
- Minimal initial page identifying the application as the salon platform development scaffold.
- No fabricated salon brand or production content.
- Provide a simple API connectivity approach or documented health-check URL; do not expose server secrets to the browser.
- Build and lint scripts must work.

## 5. API application requirements

- NestJS 11 using Express adapter.
- TypeScript strict mode.
- Environment-based `PORT`, defaulting to `4000`.
- Environment-based `FRONTEND_ORIGIN`, defaulting to `http://localhost:3000` for local development.
- CORS configured for the configured frontend origin.
- Global API prefix `/api/v1` for versioned routes; health endpoint may be `/api/v1/health`.
- Health response should identify process status and basic service metadata.
- Do not report database as healthy until database connectivity is implemented in SPEC-0002.
- Add a basic unit test for health controller/service where appropriate.

Suggested health response:
```json
{
  "status": "ok",
  "service": "salon-api",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```
Timestamp is generated at request time; the sample is illustrative.

## 6. Configuration

Create `.env.example` with placeholders only. At minimum:
```dotenv
NODE_ENV=development
API_PORT=4000
FRONTEND_ORIGIN=http://localhost:3000
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
```

- Do not commit `.env`.
- Do not add fake database or payment secrets.
- Validate required variables when they become required in later specs.
- Keep server-only secrets out of `NEXT_PUBLIC_*`.

## 7. Developer experience

Root commands should support:
- Start web and API in development.
- Build both workspaces.
- Lint both workspaces.
- Type-check both workspaces.
- Run tests in both workspaces.

Use npm workspace commands. Avoid introducing a task orchestrator unless npm scripts prove insufficient.

Document:
- Prerequisites.
- Install command.
- Environment setup.
- How to start web and API.
- How to run lint, typecheck, tests and build.
- Workspace structure.

## 8. Acceptance criteria

1. `npm install` succeeds from repository root.
2. `npm run dev` starts both applications or a documented equivalent root command starts them concurrently.
3. Web app is reachable locally.
4. API health endpoint returns HTTP 200 and expected service metadata.
5. CORS permits the configured local frontend origin and does not use wildcard credentials.
6. `npm run lint` succeeds.
7. `npm run typecheck` succeeds.
8. `npm run test` succeeds, even if initial test suite is small.
9. `npm run build` succeeds.
10. `package-lock.json` is committed.
11. `.env` and secrets are ignored.
12. README contains accurate setup instructions.
13. No booking, authentication or salon domain feature has been implemented.

## 9. Implementation plan

1. Inspect current directory and confirm it is an empty/new repository or preserve any existing user files.
2. Initialise Git if required.
3. Create root npm workspace manifest and scripts.
4. Scaffold Next.js app in `frontend/`.
5. Scaffold NestJS app in `backend/`.
6. Align TypeScript, lint and formatting conventions without fighting framework defaults unnecessarily.
7. Add environment example and ignore rules.
8. Add API prefix, CORS and health endpoint.
9. Add root development/build/check scripts.
10. Update README.
11. Install dependencies and run all acceptance checks.
12. Review changed files and report any deviations.

## 10. Implementation notes

- Verify the installed framework versions are actually Next.js 16 and NestJS 11; do not silently scaffold older versions.
- Check compatibility of Tailwind CSS 4 with the generated Next.js setup.
- Keep framework-generated files unless there is a clear reason to change them.
- Prefer stable, compatible package versions rather than blindly installing `latest`.
- Do not create placeholder business modules merely to make the folder tree look complete.
- If npm workspace script execution needs a helper package, explain why before adding it. A small `concurrently` dependency is acceptable if required for the root `dev` command.
- Do not add MongoDB configuration in this spec; that belongs to SPEC-0002.

## 11. Required completion report

At completion, report:
- Workspace and application structure created.
- Key package versions.
- Commands run and actual outcomes.
- Health endpoint URL and sample response.
- Any deviations from this spec.
- Known limitations.
- Confirmation that later product modules were not implemented.
