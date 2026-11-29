# Codex Start Here — SPEC-0001

You are working in a new repository for the Premium Barbershop & Unisex Salon Platform.

Before changing files:
1. Read `AGENTS.md`.
2. Read `README.md`.
3. Read the product and architecture documents under `docs/`.
4. Read `docs/specs/0001-project-foundation.md` completely.
5. Inspect the current repository and report its state. Preserve any existing user work.

Your task is to implement **SPEC-0001 only**.

Use the approved stack and package manager:
- npm workspaces
- Node.js 24.x
- Next.js 16 + TypeScript
- Tailwind CSS 4
- NestJS 11 with Express adapter
- MongoDB/Mongoose are deferred to SPEC-0002

Follow the project's scope/audit/architect/develop/check/test/document/sync workflow using the installed JS Mastery skills where available. Inspect their actual instructions before invoking them; do not invent skill command syntax.

Important constraints:
- Do not implement authentication, database domain collections, business management, booking, payments or dashboard functionality.
- Do not add microservices, Redis, a task orchestrator or unnecessary dependencies.
- Add only the minimal scaffold and health endpoint described in SPEC-0001.
- Use `.env.example` placeholders only; never create or commit real secrets.
- Use npm workspace scripts and commit `package-lock.json`.
- Verify actual framework versions and package compatibility rather than silently using older versions.
- Do not proceed to SPEC-0002.

Before implementation, provide a concise scope/audit/architecture plan and identify any conflict or missing prerequisite. Then implement SPEC-0001.

Before reporting completion, run the acceptance checks in the spec: install, dev startup, lint, typecheck, tests and production build. If any check cannot run, explain exactly why and do not claim it passed.

Final report must include:
- Files and workspace structure created.
- Installed framework versions.
- Commands run and actual results.
- API health endpoint URL and sample response.
- Any deviations or unresolved issues.
- Confirmation that later product features were not implemented.
