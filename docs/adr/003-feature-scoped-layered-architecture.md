# ADR-003: Pragmatic Feature-Scoped Layered Architecture within Services

- **Status:** Accepted
- **Date:** 2026-12-07
- **Context:** Internal structure of NestJS services (`apps/iam-api` and future bounded-context APIs)

## Context

Each domain-isolated service in the monorepo (per ADR-001) needs a consistent internal folder and code structure that preserves strict module boundaries, enables unit and integration testing, and remains fast to navigate and maintain by a single engineer over a 4-year horizon.

Applying heavy ceremonial patterns uniformly across every module introduces excessive boilerplate on straightforward boundaries, while organizing files purely by technical role (`controllers/`, `services/`, `repositories/`) blurs domain ownership and complicates future extraction.

## Decision

Adopt a **Feature-Scoped Layered Architecture** inside each NestJS service:

1. **Module-Scoped Directories (`src/modules/<scope>/`):**
   Every business scope owns its own NestJS module, controllers, services, repositories, Zod DTOs, and Drizzle persistence schema (`<scope>.schema.ts`).
2. **Explicit Module Boundaries:**
   Cross-module communication must go exclusively through NestJS `@Module({ exports: [...] })` public providers or domain events—never by importing another module's internal repositories or database tables directly.
3. **Selective Pure Domain Isolation:**
   Standard scopes use pragmatic `Controller -> Service -> Repository` layers leveraging NestJS Dependency Injection for testability. Pure, framework-agnostic domain models/engines are introduced selectively only where business complexity demands it (e.g., concurrent reservation state machines, pricing, and resource forecasting).
4. **Shared Infrastructure (`src/shared/`):**
   Keep cross-cutting technical plumbing (database pool, Drizzle client, global Zod validation pipes, auth guards) in `src/shared/`, free of business logic.

## Alternatives Considered

- **Uniform Strict Hexagonal / Clean Architecture:** Separating `domain/`, `application/use-cases/`, `ports/`, `adapters/`, `mappers/`, and `presenters/` for every module. Rejected as the universal default because it creates significant boilerplate for standard CRUD/access boundaries while NestJS DI already provides constructor-level decoupling for testing.
- **Horizontal Technical Layering (`src/controllers/`, `src/services/`, `src/repositories/`):** Rejected because related domain logic scatters across top-level folders, encouraging cross-domain coupling and direct table joins across scopes.

## Consequences

### Positive
- **High Developer Velocity:** Low ceremony for standard flows while keeping files cohesive by feature/scope.
- **Clear Schema Ownership:** Each module owns its Drizzle schema and migrations, supporting strict PostgreSQL schema separation (`iam.*`, `booking.*`).
- **Testable by Design:** NestJS DI allows swapping repositories or cryptographic providers in Vitest without artificial port/mapper boilerplate.

### Negative & Mitigations
- **Risk of Business Logic Leaking into Controllers or Repositories:** *Mitigation:* Enforce thin controllers (HTTP parsing/status codes only) and thin repositories (SQL/Drizzle queries only), keeping orchestration and business rules in services or dedicated domain classes where needed.
- **Accidental Cross-Module Internal Imports:** *Mitigation:* Rely on NestJS module encapsulation (`exports`) and enforce import boundary rules via linter as the codebase grows.