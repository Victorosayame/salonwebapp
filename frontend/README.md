# Salon web application

The Next.js staff sign-in experience uses the NestJS API for session, business and role authority. The staff routes cover email verification and invitation acceptance, TOTP enrolment and sign-in, password and authenticator recovery, and account security. Customer-only sign-in follows the existing API denial. Authoritative staff-profile linkage belongs to SPEC 0005.

For local work, run the API and start the web workspace from the repository root with `npm.cmd run dev:frontend`. Set `NEXT_PUBLIC_AUTH_API_ORIGIN` to the API origin with no path or trailing slash. The development default is `http://localhost:4000`. Set the API's `FRONTEND_ORIGIN` to the exact web origin. Production builds require the configured same-site HTTPS API origin. This public variable is inlined at build time and contains no secret.

Protected pages resolve the account from `/auth/me` before rendering account information. The browser uses credentialed requests and keeps CSRF and one-time proofs in memory. The shell does not poll the API for session activity. Mail links are handled on their canonical frontend paths and submit proofs only after user interaction.

Phase 6 uses the approved, test-only `@playwright/test` package and the installed Microsoft Edge channel. The suite disables traces, video and screenshots for auth flows. Build against the loopback fixture origin before running the default suite. The retaining browser tests also require the exact authorized Atlas database and the explicit `P6_REAL_BROWSER=1` opt-in. The checklist records the commands and the separate trusted HTTPS and release requirements. [Phase 6 verification](../docs/verification/spec-0004-phase-6-readiness.md) · [Implementation report](../docs/verification/spec-0004-phase-6-implementation.md)
