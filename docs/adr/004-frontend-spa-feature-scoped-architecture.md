# ADR-004: Single SPA with Feature-Scoped Frontend Architecture

- **Status:** Accepted
- **Date:** 2027-01-01
- **Context:** `apps/web` (Vite + React + TypeScript, TypeScript Monorepo)

## Context

The system is an internal Hotel ERP: every screen sits behind authentication, is used by hotel staff, and does not need to be indexed by search engines. It is developed by a single engineer over a multi-year horizon (per ADR-001), so the frontend must be cheap to build, host and reason about, while still keeping domain ownership clear as new areas (`guests`, `booking`, `billing`) are added.

It must also respect the session model already implemented by `iam-api`: a short-lived access token returned in the response body, and a rotating refresh token delivered only in an `HttpOnly; SameSite=Strict; Path=/auth` cookie.

## Decision

1. **Single Single-Page Application (`apps/web`) with Vite + React + TypeScript:**
   One frontend application for all domains, rendered on the client and built into static assets. Vite provides fast development feedback, and each route is loaded on demand (`React.lazy` or React Router's `lazy`) so that a user only downloads the code of the areas they open.

2. **Feature-Scoped Folder Structure (`src/features/<domain>/`), mirroring ADR-003:**
   Each domain (`auth`, `dashboard`, and later `guests`, `booking`, `billing`) owns its `api/`, `components/`, `pages/` and local state/store. Outside the features:

   | Directory | Responsibility |
   | --- | --- |
   | `src/app/` | Composition root: application component, router and global providers |
   | `src/lib/` | Cross-cutting plumbing (environment, HTTP client), free of business logic |
   | `src/components/ui/` | Domain-agnostic base UI components |

   A feature must not import another feature's internals. What is shared moves to `lib/` or `components/ui/`, and features are composed in `app/`.

3. **Core Stack:**

   | Concern | Choice |
   | --- | --- |
   | UI and build | React 19, Vite, TypeScript (`strict`) |
   | Styling | Tailwind CSS v4 |
   | Routing | React Router v7 |
   | Server state | TanStack Query |
   | Client state (authentication) | Zustand, in memory only |
   | Forms and validation | React Hook Form + Zod |
   | Testing | Vitest + React Testing Library |

   Zod is already the validation library of the back-end (ADR-002), so schemas published in `packages/contracts` can be reused by the frontend.

4. **Tokens Are Never Persisted in Web Storage:**
   The access token (and the pre-auth token used between login and branch selection) lives only in memory, in a Zustand store. It is **never** written to `localStorage` or `sessionStorage`, including through persistence middleware. After a page reload, the SPA restores the session with `POST /auth/refresh`, using the cookie that JavaScript cannot read.

5. **Same-Origin Development Proxy:**
   `vite.config.ts` forwards `/auth/*` to `iam-api` (`http://localhost:3001`) **without rewriting the path**. The browser only talks to the Vite origin, so the refresh cookie works in development with its `HttpOnly`, `SameSite=Strict` and `Path=/auth` attributes unchanged, and no CORS has to be enabled in the API. The `Secure` attribute keeps following the API's `COOKIE_SECURE` setting for local HTTP.

   Two rules follow from this:
   - An `/api/auth` prefix with rewrite is not used: the browser would see a path that does not match `Path=/auth` and would not send the cookie.
   - SPA routes must not live under `/auth` (the login page is `/login`, not `/auth/login`), because that prefix belongs to the API.

## Alternatives Considered

- **Microfrontends:** Allow independent deployments per domain, but add build, routing, shared-dependency and authentication overhead that only pays off with several teams releasing independently. There is one engineer.
- **SSR framework (Next.js):** Its main benefits (SEO and faster first paint for anonymous visitors) do not apply to an authenticated internal system, while it adds a Node.js server to operate and a second place where session cookies must be handled.
- **Layer-Based Global Folders (`src/pages/`, `src/components/`, `src/hooks/`):** Rejected for the same reason as horizontal layering in ADR-003: domain logic scatters across top-level folders and coupling between domains goes unnoticed.
- **Cross-Origin API with CORS:** Requires an origin allow-list and credentialed requests in `iam-api`, and makes development behave differently from a same-origin deployment.
- **Tokens in `localStorage` / `sessionStorage`:** Survives reloads without a refresh call, but lets any injected script read and exfiltrate the token.

## Consequences

### Positive
- **Low Operational Cost:** The build output is static files, which are cheap to host and need no frontend runtime.
- **High Developer Velocity:** One build, one router and one authentication flow, with fast feedback from Vite.
- **Consistent Mental Model:** Front-end and back-end are both organized by domain, which also keeps a future extraction of one area feasible.
- **Smaller Token Exposure:** No token can be read from web storage or, in the case of the refresh token, from JavaScript at all.

### Negative & Mitigations
- **Same-Origin Requirement in Production:** Static hosting alone is not enough: the SPA and `iam-api` must be published under one origin. *Mitigation:* Route `/auth/*` to `iam-api` in the reverse proxy, CDN or API Gateway, and every other path to the SPA's `index.html`.
- **One Deployable for All Domains:** A broken release or a runtime error can affect every area, unlike the isolated back-end APIs of ADR-001. *Mitigation:* Add per-route error boundaries, and keep previous static builds available for fast rollback.
- **Bundle Growth:** *Mitigation:* Load every page lazily, per route.
- **XSS Can Still Act on the User's Behalf:** An in-memory token reduces theft, but does not make injected code harmless. *Mitigation:* Rely on React's output escaping, avoid `dangerouslySetInnerHTML`, serve a Content Security Policy in production and keep the access token short-lived.
- **Session Must Be Restored on Reload:** Every reload costs a refresh call, and parallel calls rotate the same token. *Mitigation:* Keep a single in-flight refresh request in the HTTP client; `iam-api` also tolerates parallel requests within `REFRESH_REUSE_GRACE_SEC`.
- **Accidental Cross-Feature Imports:** *Mitigation:* Enforce import boundary rules via linter as the codebase grows.
