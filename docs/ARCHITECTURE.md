# Architecture

## Overview

```
Browser (React SPA)  ──HTTPS──▶  nginx (static files, /api proxy)  ──▶  API (Express, N stateless instances)
                                                                         │          │
                                                                         ▼          ▼
                                                                    MongoDB     Redis (rate limits,
                                                                  (replica set)  later: cache, sockets)
Media (phase 2+): browser ──signed upload──▶ Cloudinary (the API only signs; files never pass through it)
```

- **Monorepo with npm workspaces.** `@kc/shared` holds every contract both sides must agree on:
  roles, the permission matrix, Zod input schemas, error codes and reference data. The web app
  validates forms with the same schemas the API uses, so rules cannot drift apart.
- **API**: modular by feature (`src/modules/<feature>`), each with routes and, when logic grows, a
  service. Cross-cutting concerns live in `src/middleware` (auth, validation, rate limits, errors)
  and `src/services` (settings, audit).
- **Web**: route-level code splitting, TanStack Query for server state, an in-memory access token,
  and translations for Arabic (RTL), French and English.

## Roles and access control

| Role     | Scope                                                                            |
| -------- | -------------------------------------------------------------------------------- |
| admin    | Whole platform: schools, directors, users, settings, audit log                   |
| director | One school: reviews and lists that school's teachers                             |
| teacher  | Own classes, courses, assignments and Homes (signs up, then waits for approval)  |
| parent   | Linked children (read only); can create child accounts; can read Homes, not post |
| student  | Own work; signs in with a username created by a teacher or parent                |

Every request is checked on the server in three layers:

1. **Authentication** (`authenticate`): valid access token, user still exists, still active, and
   token version unchanged (so suspensions and "sign out everywhere" apply at once).
2. **Permission** (`requirePermission`): the role has the permission in `ROLE_PERMISSIONS`.
3. **Ownership / scope**: enforced in the handler. Example: a director's school id is taken from
   their account, never from the request, and other schools' records answer 404.

## Authentication

- Passwords: Argon2id (19 MiB, t=2), rehashed on login if parameters change.
- Access token: HS256 JWT, 15 minutes, issuer and audience checked, kept in memory by the web app.
- Refresh token: 256-bit random, stored as SHA-256, httpOnly + SameSite=Strict + Secure cookie
  scoped to `/api/v1/auth`. Rotated on every use; reusing an old token revokes its whole family.
- Brute force: per-account lockout (settings-driven), per-identifier and per-IP rate limits sized
  so a whole school behind one IP can still sign in.

## Data

MongoDB collections in phase 1: `users`, `schools`, `refreshtokens` (TTL index), `settings`,
`auditlogs`, `subjects`. The full model for later phases is in the platform plan.
Indexes are declared on the schemas; e-mail and username are unique only when present.

## Settings and reference data

Admin-editable settings (sign-up switches, lockout policy, max parents per child, upload limits,
maintenance mode...) are stored in MongoDB, validated by a Zod schema, and cached for 15 seconds.
Secrets are only ever environment variables.

The subject list is seeded from `@kc/shared` (Tunisian primary programme: Arabic, maths,
scientific awakening, technology, Islamic education, French from grade 2, English from grade 4,
history, geography and civic education in grades 5-6, art, music, physical education, computing)
and is editable in the database without a deploy.

## Scalability

Target for year one is about 10 schools (a few thousand users); the design scales well past that:

- The API is **stateless**: no in-process sessions; any instance can serve any request.
- Rate-limit counters move to **Redis** when `REDIS_URL` is set, so limits hold across instances.
- MongoDB connection pool per instance (50), indexes on every filter used by list endpoints,
  paginated lists everywhere (max 100 per page).
- Media goes browser → Cloudinary directly (phase 2), keeping large uploads off the API.
- Graceful shutdown, liveness `/health/live` and readiness `/health/ready` probes for
  zero-downtime rolling deploys behind a load balancer.
- Next steps when traffic needs it: cache `authenticate` user lookups in Redis, MongoDB Atlas
  autoscaling, Socket.io with the Redis adapter for real-time notifications.
