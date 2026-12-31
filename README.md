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
| `e2e`             | Browser, phone-layout and accessibility tests (Playwright, axe)                     |
| `load`            | Load test script and results                                                        |
| `docs`            | Architecture, security model, roadmap, decision records                             |

## Quick start (development)

Requirements:

- **Node.js 22 LTS (22.22.2 or newer) or Node 24.15 or newer.** Older 24.x releases print
  `EBADENGINE` warnings because the test tools need newer versions. `nvm use` picks the right
  version from `.nvmrc`.
- **Docker Desktop**, only to run MongoDB and Redis.

These steps work in PowerShell, cmd, macOS and Linux:

```bash
# 1. Install dependencies
npm ci

# 2. Start the databases (only Mongo and Redis; no secret needed for this)
docker compose up -d mongo redis

# 3. Create the API settings file. The API and the seed read apps/api/.env
#    (macOS/Linux: cp, Windows cmd: copy, PowerShell: Copy-Item)
cp apps/api/.env.example apps/api/.env
```

Then edit `apps/api/.env`:

| Variable              | What to put                                                                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`   | At least 32 random characters. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`                                                                                                                |
| `DATA_ENCRYPTION_KEY` | Optional in development. Required in production: encrypts parent keys. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`                                                                           |
| `SEED_ADMIN_EMAIL`    | The first admin's e-mail                                                                                                                                                                                                                 |
| `SEED_ADMIN_PASSWORD` | At least 10 characters and not a common password, for example `Sfax-School-Admin-2026`                                                                                                                                                   |
| `SEED_DEMO`           | `true` to also create one demo account per role (refused when `NODE_ENV=production`)                                                                                                                                                     |
| `REDIS_URL`           | Keep `redis://localhost:6379`, or leave empty to keep rate limits in memory                                                                                                                                                              |
| `SMTP_URL`            | Optional. Admins can also set the mail server in the app (Settings, E-mail sending), which then takes precedence. With neither, development prints e-mails and their links in the API log; production sends nothing and never logs links |
| `CLAMAV_URL`          | Optional in development: `tcp://localhost:3310` scans uploads with ClamAV (`docker compose --profile app up clamav`). Production needs it, or `CLAMAV_DISABLED=true` to run without scanning on purpose                                  |
| `STORAGE_DRIVER`      | `local` keeps files in `LOCAL_STORAGE_DIR` (default `./storage`); `cloudinary` needs `CLOUDINARY_URL`; `s3` needs `S3_BUCKET` (see `docs/DEPLOY.md`)                                                                                     |

| `METRICS_TOKEN` | Optional. Turns on `GET /metrics` (Prometheus) for monitoring, with this bearer token |

```bash
# 4. Create reference data and the first admin (safe to run again)
npm run seed

# 5. Start the API (http://localhost:4000) and the web app (http://localhost:5173) together
npm run dev
```

Open http://localhost:5173. Demo accounts (only with `SEED_DEMO=true`), password
`KidsConnect#2026`: `director@demo.tn`, `teacher@demo.tn`, `pending.teacher@demo.tn`,
`parent@demo.tn`, and the student username `student.demo`.

## Full stack in containers

This builds the production images and serves everything on http://localhost:8080.
Docker Compose reads `JWT_ACCESS_SECRET` and `DATA_ENCRYPTION_KEY` from your shell or from a `.env` file in the repository
root (not `apps/api/.env`):

```bash
# .env in the repository root
JWT_ACCESS_SECRET=<at least 32 random characters>
DATA_ENCRYPTION_KEY=<32 random bytes, base64>
```

E-mails sent by the containers are caught by a local test mail server: open
http://localhost:8025 to read them and click the confirmation links.

```bash
docker compose --profile app up --build -d
docker compose --profile app run --rm -e SEED_ADMIN_EMAIL=you@example.tn -e SEED_ADMIN_PASSWORD=Sfax-School-Admin-2026 api node dist/seed.js
```

## Quality gates

| Command                | What it checks                                         |
| ---------------------- | ------------------------------------------------------ |
| `npm run lint`         | ESLint (TypeScript, React hooks), zero warnings        |
| `npm run format:check` | Prettier                                               |
| `npm run typecheck`    | `tsc` strict mode in every workspace                   |
| `npm test`             | API integration tests (needs MongoDB) and web UI tests |
| `npm run build`        | Production builds                                      |
| `npm run test:e2e`     | Browser tests and accessibility checks (see below)     |

CI runs all of these on every pull request, plus dependency audit, Docker image build with Trivy
scan, CodeQL and secret scanning. See [.github/workflows](.github/workflows).

`npm run test:e2e` builds nothing itself: run `npm run build` first, and have MongoDB running. It
installs a fresh database with demo accounts, starts the API and the built web app, and drives a
real Chromium through every role (teacher, pupil, parent, director, admin), on desktop and on a
phone screen, checking each page for accessibility problems with axe. Install the browser once
with `npx playwright install chromium` (inside `e2e`).

Load tests are described in [load/README.md](load/README.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Security model](docs/SECURITY.md)
- [Roadmap and phases](docs/ROADMAP.md)
- [Load tests and results](load/README.md)
- [Free online demo](docs/DEMO.md): Netlify and Render, with one-click demo accounts

## Going live

See [docs/DEPLOY.md](docs/DEPLOY.md): production compose file, AWS setup, backups and monitoring.
