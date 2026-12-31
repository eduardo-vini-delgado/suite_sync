# ADR-002: Core Libraries and Security Primitives for `iam-api`

- **Status:** Accepted
- **Date:** 2026-12-05
- **Context:** `apps/iam-api` (NestJS on Fastify, PostgreSQL, TypeScript Monorepo)

## Context

Following ADR-001, `apps/iam-api` is the first domain-isolated service in the monorepo, starting with the `Login` process. Because `iam-api` is the security boundary for a single-tenant hotel network with multiple branches (scoped by `branch_id`) and must scale cleanly as downstream services (`booking-api`, `sales-api`, `people-api`) are introduced, its foundational libraries must prioritize:

- Low runtime overhead and high concurrency compatibility with Fastify.
- Strong end-to-end TypeScript type safety across monorepo boundaries.
- Modern, OWASP-aligned cryptographic primitives suitable for distributed verification.
- Structured, production-ready observability from commit one.

## Decisions

### 1. ORM / Query Builder: **Drizzle ORM**
- **Decision:** Use Drizzle ORM with `pg` for PostgreSQL persistence.
- **Alternatives Considered:** TypeORM, Prisma.
- **Rationale:** TypeORM relies on heavy runtime decorators and obscures generated SQL; Prisma introduces a separate Rust query engine binary and adds friction when writing PostgreSQL-specific constructs. Drizzle is lightweight, SQL-first, has zero external engine overhead, provides strong static type inference, and allows seamless use of advanced PostgreSQL features (e.g., schemas per bounded context, `SELECT ... FOR UPDATE`, and `Exclusion Constraints` in future services).
- **Trade-off:** Requires writing explicit queries/joins rather than relying on Active Record magic, and its ecosystem is younger than TypeORM/Prisma, though far more predictable at scale.

### 2. Password Hashing: **Argon2id (`argon2`)**
- **Decision:** Hash and verify user passwords exclusively with Argon2id (64 MiB default memory cost).
- **Alternatives Considered:** `bcrypt`, `scrypt`.
- **Rationale:** Argon2id is the Password Hashing Competition winner and OWASP's top recommendation. Unlike `bcrypt` (which truncates passwords at 72 bytes and is CPU-bound), Argon2id is *memory-hard*—requiring configurable RAM in addition to CPU—making parallel brute-force attacks on GPUs/ASICs prohibitively expensive while resisting side-channel attacks.
- **Trade-off:** Higher per-verification RAM and latency cost (~50–150ms tuned), which must be bounded via rate limiting and concurrency sizing on `iam-api` (justified in ADR-001's asymmetric scaling).

### 3. JWT & Key Management: **`jose`**
- **Decision:** Use `jose` for signing, verifying, and managing asymmetric tokens (`EdDSA`/`RS256`) and JWKS endpoints.
- **Alternatives Considered:** `jsonwebtoken`, `@nestjs/jwt` (wrapping `jsonwebtoken`).
- **Rationale:** `jose` is built on standard Web Crypto APIs with zero legacy dependencies, runs consistently across modern runtimes, and provides first-class support for modern asymmetric algorithms (`Ed25519` / `EdDSA`) and `JWKS` key rotation (`kid`). This enables downstream services to verify access tokens locally without synchronous calls to `iam-api`.
- **Trade-off:** Slightly lower-level API than `@nestjs/jwt`, requiring a thin `TokenProvider` adapter in the infrastructure layer.

### 4. Schema Validation & Contracts: **Zod**
- **Decision:** Use Zod as the single source of truth for runtime validation and static TypeScript types.
- **Alternatives Considered:** `class-validator` + `class-transformer` (NestJS default), TypeBox.
- **Rationale:** `class-validator` couples DTOs to NestJS/class decorators and `reflect-metadata`, making contract sharing across services and front-ends cumbersome. Zod schemas generate both runtime validation and static types (`z.infer`) from one definition, allowing `packages/contracts` to be shared cleanly across APIs, workers, and front-ends.
- **Trade-off:** Requires a lightweight NestJS validation pipe/adapter for Fastify routes instead of the out-of-the-box `ValidationPipe`.

### 5. Logging: **`nestjs-pino`**
- **Decision:** Replace NestJS's default text logger with `nestjs-pino` (`pino` + `pino-http`).
- **Alternatives Considered:** Default NestJS `Logger`, `winston`.
- **Rationale:** Under high request volume on Fastify, synchronous/text-based logging degrades event-loop throughput. Pino performs fast, low-overhead JSON serialization and `nestjs-pino` automatically binds HTTP request context (`requestId`, method, status, latency) to every log entry without manual boilerplate, making logs immediately ingestible by OpenTelemetry/Loki/ELK stacks.
- **Trade-off:** Local development requires `pino-pretty` transport to keep terminal output human-readable.

## Consequences

- `apps/iam-api` maintains a minimal, zero-bloat dependency footprint aligned with high-throughput Node.js best practices.
- All five choices establish reusable patterns for upcoming services (`booking-api`, `sales-api`, `people-api`) while keeping domain boundaries clean.