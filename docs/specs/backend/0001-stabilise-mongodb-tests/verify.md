# Verify: MongoDB tests and readiness checks · spec 0001 · updated 2026-11-30

_Steps derived from spec 0001 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## Commands

- [x] `npm run test --workspace=salon-api -- --runInBand` returns three passing unit tests and does not connect to Atlas. → **AC-1**, **AC-2**, **AC-3**
- [x] `npm run test:e2e --workspace=salon-api -- --runInBand` returns two passing HTTP tests for status 200 and 503. → **AC-4**
- [x] `npm run typecheck --workspace=salon-api` exits successfully. → **AC-5**
- [x] `npm run lint --workspace=salon-api` exits successfully. → **AC-5**
- [x] `npm run build --workspace=salon-api` exits successfully. → **AC-5**
- [ ] `npm run start:dev --workspace=salon-api`, followed by `GET http://localhost:4000/api/v1/health`, returns HTTP 200 with `status: ok`, `service: salon-api`, `database: connected`, and an ISO timestamp. → **AC-6**

## Contract checks

- [x] The connected HTTP case derives `status: ok` from a connected state and successful ping. → **AC-4**
- [x] The unavailable HTTP case derives `status: error` from a disconnected state. → **AC-4**
- [x] Both health responses use the stable service value `salon-api`. → **AC-4**
- [x] The database value changes from `connected` to `disconnected` when the controlled connection state changes. → **AC-4**
- [x] Each response timestamp is a server generated ISO string created during the request. → **AC-4**
- [ ] The live response and test output contain no MongoDB URI, database host, username, or password. → **AC-6**
- [x] `git diff -- frontend` shows no task related frontend changes. → **AC-7**

## Acceptance criteria coverage

`AC-1` through `AC-3` are covered by the unit command. `AC-4` is covered by the HTTP integration command and contract checks. `AC-5` is covered by type checking, linting, building, and both test commands. `AC-6` is covered by the live startup and secret safety checks. `AC-7` is covered by the frontend diff check.
