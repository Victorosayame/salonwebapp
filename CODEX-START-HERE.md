# Codex Start Here — Specification Workflow

You are working in the established repository for the Premium Barbershop & Unisex Salon Platform.

Before changing files:
1. Read `AGENTS.md`.
2. Read `README.md`.
3. Read the product and architecture documents under `docs/`.
4. Read `docs/README.md` and the explicitly assigned numbered specification completely.
5. Inspect the current repository and report its state. Preserve any existing user work.

Implement only the specification explicitly assigned by the developer.

Use the approved stack and package manager:
- npm workspaces
- Node.js 24.x
- Next.js 16 + TypeScript
- Tailwind CSS 4
- NestJS 11 with Express adapter
- MongoDB/Mongoose are established in `backend/` by SPEC 0002

Follow the project's scope/audit/architect/develop/check/test/document/sync workflow using the installed JS Mastery skills where available. Inspect their actual instructions before invoking them; do not invent skill command syntax.

Important constraints:
- Respect the assigned specification's scope and non goals.
- Do not add microservices, Redis, a task orchestrator or unnecessary dependencies.
- Preserve the existing `frontend/` and `backend/` workspace structure.
- Use `.env.example` placeholders only; never create or commit real secrets.
- Use npm workspace scripts and keep `package-lock.json` current when approved dependencies change.
- Verify actual framework versions and package compatibility rather than silently using older versions.
- Do not proceed to a later specification without explicit instruction.

Before implementation, provide a concise scope, audit, and architecture plan and identify any conflict or missing prerequisite. Then implement only the assigned specification.

Codex runs routine tests, lint, type checks, builds and development server checks, fixes failures, and records the actual results. Use explicitly authorized disposable targets for live database verification. The developer manages credentials and approves architecture or dependency changes, commits, and pushes.

Final report must include:
- Files created, changed, renamed, or removed.
- Important implementation decisions and dependency changes.
- Commands run and actual results.
- Acceptance criteria still pending and the specific access or prerequisite needed.
- Any deviations, deferred work, or unresolved issues.
- Confirmation that later specifications were not implemented.
