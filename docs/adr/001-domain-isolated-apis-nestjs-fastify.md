# ADR-001: Domain-Isolated APIs in a Monorepo with NestJS on Fastify

- **Status:** Accepted
- **Date:** 2026-12-05
- **Context:** Distributed Hotel ERP Ecosystem (Single-tenant with multiple branches, High Availability)

## Context

The system must support a single-tenant hotel network with multiple branches (scoped by `branch_id`), with strict fault isolation, high availability, and asymmetric traffic patterns. Critical operational flows (authentication, room availability, reservations, and check-in/check-out) cannot be degraded or taken down by failures or traffic spikes in secondary or public-facing domains (such as public sales portals, HR/workforce management, or BI).

At the same time, the ecosystem is developed incrementally by a single engineer over a multi-year horizon, requiring strong TypeScript contract safety, atomic changes across shared schemas, and high HTTP throughput under concurrent load.

## Decision

1. **Monorepo Architecture (`pnpm` workspaces + `Turborepo`):**
   Keep all independent services and shared public contracts (`packages/contracts`) in a single repository with strict boundary rules, avoiding cross-repository dependency versioning overhead while enabling atomic commits.

2. **Scope-Isolated Back-end APIs (`apps/*`):**
   Split the back-end into independent, separately deployable APIs aligned with bounded contexts (e.g., `iam-api`, `booking-api`, `sales-api`, `people-api`, `bi-api`). Services are created incrementally as their processes are implemented, starting with `iam-api`.

3. **NestJS with Fastify Adapter (`@nestjs/platform-fastify`):**
   Adopt NestJS as the application framework for its explicit module system, native Dependency Injection (enabling Hexagonal/Clean Architecture), and standardized Guards/Interceptors, running over Fastify instead of Express to achieve lower overhead and higher request throughput under high concurrency.

## Alternatives Considered

- **Single Monolithic API (`core-api`) with Express:** Simpler initial deployment, but shares a single Node.js event loop and process boundary across unrelated domains, increasing blast radius and forcing vertical/horizontal scaling of low-traffic modules during booking peaks.
- **Multi-Repo Microservices with Raw Fastify:** Provides physical isolation, but introduces heavy cross-repo contract synchronization overhead for a solo engineer and lacks NestJS's standardized DI and modular structure.

## Consequences

### Positive
- **Asymmetric Scaling & FinOps:** High-traffic services (`booking-api`, `sales-api`) can scale horizontally without provisioning extra compute/memory for low-traffic services (`iam-api`, `people-api`).
- **Blast Radius Isolation:** Unhandled exceptions, memory leaks, or CPU spikes in one domain do not crash other APIs.
- **Independent Deployments:** Security or access-control updates in `iam-api` can be deployed without interrupting active reservation flows.
- **High Throughput:** Fastify provides significantly better request-per-second performance and lower memory footprint than Express while preserving NestJS developer ergonomics.

### Negative & Mitigations
- **Distributed Auth Verification:** Separating `iam-api` from business APIs requires stateless token validation. *Mitigation:* Issue asymmetric JWTs (`EdDSA`/`RS256`) and expose a `/.well-known/jwks.json` endpoint so downstream APIs verify tokens locally from cache without synchronous calls to `iam-api` on every request.
- **Operational & Routing Overhead:** Multiple APIs require unified routing and local orchestration. *Mitigation:* Introduce services incrementally (one bounded context at a time) and front them with an API Gateway in later cycles.
- **Monorepo Coupling Risk:** Shared repositories can tempt developers into cross-importing internal code. *Mitigation:* Enforce lint/boundary rules so apps only share explicit public DTOs and event schemas via `packages/contracts`.