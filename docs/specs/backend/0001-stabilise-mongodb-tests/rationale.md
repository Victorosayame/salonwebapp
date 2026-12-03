# Rationale for MongoDB test stabilization

## Context

The backend uses Node.js 24, NestJS 11, Mongoose 9, and `@nestjs/mongoose` 12. The installed NestJS Mongoose package publishes ESM JavaScript. Production startup can load it, but the previous Jest transform executed TypeScript tests as CommonJS and rejected the package entry point.

The temporary package mock removed the real injection decorator. Nest then used reflected constructor metadata and requested the Mongoose `NativeConnection` class. The test instead provided a string with the same name, so dependency injection failed.

The correction must preserve Atlas connectivity, avoid credentials in source or test output, and prove both HTTP 200 and HTTP 503 readiness behavior without requiring a live database for ordinary test runs.

## Options considered

### Option 1: Configure Jest for ESM and use the real token helper

Run Jest with its ESM runtime and configure `ts-jest` to emit ESM for test files. Import `getConnectionToken()` from the installed package and provide controlled connection doubles.

**Pros**:

1. Tests exercise the same package exports and decorator token as production code.
2. No guessed provider names or broad package mocks.
3. No new dependency.

**Cons**:

1. Jest must run through Node with VM module support.
2. ESM test configuration is more explicit than the generated Nest starter configuration.

### Option 2: Keep CommonJS tests and maintain a manual package mock

Recreate the decorator and token behavior inside a Jest mock.

**Pros**:

1. The existing CommonJS Jest runtime remains unchanged.

**Cons**:

1. The mock duplicates package internals and can drift after upgrades.
2. A faulty decorator mock hides the actual injection contract.

### Option 3: Change the whole backend package to ESM

Mark the backend package as ESM and update application imports and output conventions.

**Pros**:

1. Production and tests would share one module format.

**Cons**:

1. This changes the whole application for a test runner problem.
2. It increases migration risk without improving MongoDB behavior.

## Rationale

The installed package defines the default token as `DatabaseConnection`, but the public helper is the stable contract. Using that helper prevents a test from silently diverging from the installed integration. ESM aware Jest execution fixes the module boundary itself, while a package mock only hides it.

Changing the entire backend package format would touch more production code than this correction requires. The focused Jest change has a small rollback surface and adds no dependency.
