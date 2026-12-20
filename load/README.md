# Load tests

`run.mjs` checks that the API copes with a year-one platform: 10 schools, 80 classes and 2,000
pupils. It has no dependencies (Node 22 or later).

It runs two scenes:

1. **Morning sign-in.** 500 pupils sign in, 25 at a time. Sign-in is slow on purpose (Argon2id),
   so this measures how fast a class can get in.
2. **School day.** 500 signed-in pupils click through their courses, a lesson, homework, the
   class wall, notifications and badges, waiting about one second between clicks. This is much
   busier than a real school day, where children read and answer between clicks.

Each pupil sends the address of their school in `X-Forwarded-For`, so the per-IP limits work as
they do in production (a school usually shares one public IP).

The run fails when more than 1% of requests fail, when sign-in takes more than 1.5 s for the
slowest 5%, or when any page takes more than 500 ms for the slowest 5%.

## Running it

Use an empty database: the seed refuses to run on a database with real or demo users, and in
production.

```bash
# 1. Build the API and create the test data in a new database
npm run build --workspace @kc/api
MONGODB_URI=mongodb://localhost:27017/kc_load JWT_ACCESS_SECRET=<32+ characters> \
  npm run seed:load --workspace @kc/api

# 2. Start the API as in production (TRUST_PROXY=1 so school addresses count)
cd apps/api
NODE_ENV=production PORT=4200 TRUST_PROXY=1 LOG_LEVEL=warn CLAMAV_DISABLED=true \
  MONGODB_URI=mongodb://localhost:27017/kc_load REDIS_URL=redis://localhost:6379 \
  JWT_ACCESS_SECRET=<same> DATA_ENCRYPTION_KEY=<32 bytes base64> \
  APP_URL=https://kids-connect.example node dist/server.js

# 3. Run the test (several addresses, comma-separated, spread pupils over instances)
API_URL=http://localhost:4200 node load/run.mjs
```

Settings (environment variables): `USERS`, `LOGINS`, `DURATION` (seconds), `THINK_MS`,
`CONCURRENCY`, `BUDGET_READ_P95_MS`, `BUDGET_SIGNIN_P95_MS`, `BUDGET_ERROR_RATE`.

An account may sign in 10 times in 15 minutes from one address, so wait 15 minutes (or empty
Redis) before running again with the same pupils.

The **Load test** workflow in GitHub Actions runs the same thing by hand (Actions, Load test,
Run workflow).

## Results (December 2026)

Measured on one 4-core machine that also ran MongoDB, Redis and the load generator, so production
on separate machines will do better. Times are in milliseconds; p95 means 95% of requests were
faster.

| Scene                                | Requests per second | Errors | Slowest page, p50 | Slowest page, p95 |
| ------------------------------------ | ------------------- | ------ | ----------------- | ----------------- |
| Sign-in, 500 pupils                  | 100 sign-ins        | 0      | 249               | 293               |
| 300 pupils browsing, 1 API instance  | 239                 | 0      | 52                | 492               |
| 500 pupils browsing, 1 API instance  | 301 (saturated)     | 0      | 769               | 1,623             |
| 500 pupils browsing, 2 API instances | 432                 | 0      | 57                | 581               |

What this means for year one: 2,000 to 3,000 pupils, with a quarter online at the same time and
a click every 5 to 10 seconds, is about 50 to 150 requests per second. One API instance handles
about 240 within budget, so there is room to spare. Production should still run **two API
instances** so that one can restart or fail without the site going down; Redis already shares
rate limits and live notifications between them.

Changes made after the first runs:

- The course page, the course list and the badges page now run their database reads in parallel:
  the course page went from 453 ms to 52 ms (p50) under the same load.
- The per-IP limits were too low for a school sharing one address: the whole API now allows 3,000
  requests a minute per IP (was 1,000) and sign-in 600 per 15 minutes (was 300). Both can be
  changed with `RATE_LIMIT_API_PER_MINUTE` and `RATE_LIMIT_SIGNIN_PER_15_MIN`.
- Every query used by these pages uses an index (checked with the MongoDB profiler: no collection
  scans).
