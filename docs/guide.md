# Application Guide

Purpose: A personal reference for navigating this project — translating
unfamiliar TypeScript/Fastify/Node concepts into terms from the .NET/C#
world, plus practical "where do I find/what did I do" notes (Azure hosting
details, deployment locations, gotchas). This is not a design-rationale doc
(see architecture.md) — it's the thing to open when you're lost in the
folder structure or forget where something is deployed.

Format: short sections per concept or component, written as "in C# lingo,
this is X" comparisons where helpful, plus a running notes section for
practical details (Azure resource names, publish profiles, known issues to
watch for).



# Repo layout — backend at the root, frontend in `front-end/`
One repo, two apps, like a .sln with two projects: the Fastify API at the root
(`src/`, `drizzle/`, `docs/`, npm scripts in the root `package.json`) and the
SvelteKit console in `front-end/` (own `package.json`, pnpm, `node_modules`,
`.gitignore`, `CLAUDE.md`). Run each from its own folder: `pnpm dev` at the
root, `pnpm dev` in `front-end/` (its `/api` proxy targets localhost:3000).
`docs/` covers both; frontend-only notes stay in `front-end/CLAUDE.md` and
`front-end/Docs/`.

# One server, two halves: `/api` and the static frontend (`app.ts`)
Deployed, one Fastify process serves both. `app.register(api, { prefix: "/api" })`
is ASP.NET Core's `MapGroup("/api")`: every API route sits in that encapsulated
scope, and the auth hook registered inside it gates only those routes — not the
frontend's files and not Swagger (`/api/docs`, registered outside the scope).
`plugins/frontend.ts` is `UseStaticFiles` + `MapFallbackToFile("index.html")`:
`@fastify/static` serves `front-end/build` (`FRONTEND_DIR`), hashed
`_app/immutable/*` files cached for a year, everything else `no-cache`; any
unknown GET without a file extension gets `index.html` so client-side routes
like `/courses/25Sim` work on reload; unknown `/api/*` paths get a JSON 404.
No build folder (local dev) → API only, and Vite serves the frontend.

# Plugins
In C# Lingo, Plusins is a combination of Program.cs service registration plus Middleware for auth services. 

plugins/ is a Fastify-specific concept, and it's doing two distinct jobs in this structure:

1. plugins/container.ts — the composition root
This is where concrete classes get instantiated and wired together, then attached to the Fastify instance so routes can reach them through the interface only.

2. plugins/auth.ts — cross-cutting middleware
Fastify's plugin system is also how you register hooks that run on every (or every matching) request — auth, request logging, CORS, rate limiting. auth.ts registers an onRequest hook that runs each `IRequestAuthenticator` in `app.authenticators` (API key header; the local-auth module's session cookie) before any route handler and sets `request.user` — ASP.NET Core authentication middleware with several schemes. `config: { public: true }` on a route is `[AllowAnonymous]` (read in the hook via `request.routeOptions.config`); `preHandler: requireAdmin` is `[Authorize(Roles = "admin")]`. `decorateRequest("user", null)` + the `declare module "fastify"` block is how a per-request property (like `HttpContext.User`) gets added and typed.

# Route hooks (`preValidation`) and optional bodies
In C# lingo, a per-route hook like `preValidation` is an action filter's `OnActionExecuting` that runs *before* model binding/validation. Fastify validates `request.body` against the route's JSON schema before the handler runs — and a POST with no body at all fails `type: "object"` with 400 "body must be object", even when every property is optional. `src/routes/default-empty-body.ts` exports `defaultEmptyBody` (sets `request.body ??= {}`), used as `preValidation` on POSTs whose body is optional (lesson translations, generate, course title translations). Reuse it for any new POST whose body may be omitted entirely.

Related gotcha: Fastify's default Ajv strips unknown properties instead of rejecting them, even with `additionalProperties: false` — a misspelled field is silently dropped, not a 400.

# Startup work after all plugins load (`onReady`) — job resume
`app.addHook("onReady", …)` runs once every plugin/module is registered and before `listen` accepts requests — like an `IHostedService.StartAsync` in ASP.NET Core. `src/plugins/job-resume.ts` uses it to resume processing jobs a restart interrupted. It can't live in `container.ts`'s body: modules register their `IJobResumer` (in `app.jobResumers`, a shared list like `courseAuditChecks`) only after the container has run.

## `src/scripts/` — one-off commands (`npm run glossaries:sync`)
Plain TS files run with `tsx`, like a .NET console app next to the web
project: each is its own small composition root (builds the secrets
provider and db client itself, reusing `buildSecretsProvider` from
`container.ts` and the same service functions the routes use), does its
job, and exits with 0/1. Registered as npm scripts in `package.json`.

## Backend tests — `pnpm test` (node:test + PGlite)
Like an xUnit project with an in-memory database, but the database is real
Postgres: `tests/helpers/test-db.ts` starts PGlite (Postgres compiled to
WebAssembly, in-process — no server, no Docker) and applies every drizzle
migration, so tests hit the real schema. Runner: Node's built-in `node:test`
via `tsx` (no Jest/Vitest). External services (spaCy, Claude, DeepL) are
plain fake objects implementing the interfaces (`tests/helpers/fixtures.ts`)
— the payoff of interface-first deps. One fresh database per test file or
`beforeEach`; each takes ~1 s to migrate.

## Lesson readiness — `ILessonReadinessService`
One question, asked everywhere: is this lesson split from its current script?
`no-script` | `not-split` | `split` | `stale`. Like a domain service in C#
injected wherever the rule applies (split job, translation gates, read
endpoints) instead of each place re-deriving it from `parsed_at` /
`script_updated_at`. Wired in `container.ts` as `app.lessonReadiness`.

