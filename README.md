# Kids Connect

E-learning platform for Tunisian primary schools (grades 1 to 6). Teachers run classes, courses and
assignments; students learn and submit work; parents follow their children; school directors manage
their school's teachers; administrators run the platform. Arabic (right-to-left), French and English.

> Status: **Phase 1, foundation** (architecture, authentication, roles, schools, CI/CD).
> See [docs/ROADMAP.md](docs/ROADMAP.md) for what comes next.

## Repository layout

| Path              | What it is                                                                          |
| ----------------- | ----------------------------------------------------------------------------------- |
| `packages/shared` | Roles, permissions, Zod schemas, error codes and reference data shared by API & web |
| `apps/api`        | REST API: Node 22, Express 5, MongoDB (Mongoose), TypeScript                        |
| `apps/web`        | Web app: React 19, Vite, Tailwind CSS 4, TanStack Query, react-i18next              |
| `docs`            | Architecture, security model, roadmap, decision records                             |

## Quick start (development)

Requirements: Node 22+, Docker (for MongoDB and Redis).

```bash
npm ci
docker compose up -d mongo redis
cp apps/api/.env.example apps/api/.env   # then set JWT_ACCESS_SECRET and SEED_ADMIN_PASSWORD
npm run seed                             # reference data + first admin (+ demo accounts if SEED_DEMO=true)
npm run dev                              # API on :4000, web on http://localhost:5173
```

Demo accounts (only with `SEED_DEMO=true`, never in production), password `KidsConnect#2026`:
`director@demo.tn`, `teacher@demo.tn`, `pending.teacher@demo.tn`, `parent@demo.tn`, student `student.demo`.

## Full stack in containers

```bash
export JWT_ACCESS_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")
docker compose up --build
docker compose run --rm -e SEED_ADMIN_EMAIL=you@example.tn -e SEED_ADMIN_PASSWORD='a-long-passphrase' api node dist/seed.js
# open http://localhost:8080
```

## Quality gates

| Command                | What it checks                                         |
| ---------------------- | ------------------------------------------------------ |
| `npm run lint`         | ESLint (TypeScript, React hooks), zero warnings        |
| `npm run format:check` | Prettier                                               |
| `npm run typecheck`    | `tsc` strict mode in every workspace                   |
| `npm test`             | API integration tests (needs MongoDB) and web UI tests |
| `npm run build`        | Production builds                                      |

CI runs all of these on every pull request, plus dependency audit, Docker image build with Trivy
scan, CodeQL and secret scanning. See [.github/workflows](.github/workflows).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Security model](docs/SECURITY.md)
- [Roadmap and phases](docs/ROADMAP.md)
