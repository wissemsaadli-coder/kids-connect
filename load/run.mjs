#!/usr/bin/env node
/**
 * Load test for the Kids Connect API (no dependencies, Node 22+).
 *
 * 1. Morning sign-in: LOGINS pupils sign in, CONCURRENCY at a time.
 * 2. School day: USERS signed-in pupils browse for DURATION seconds, each
 *    waiting THINK_MS between requests, like children clicking through
 *    lessons, the class wall, notifications and badges.
 *
 * Every pupil sends the X-Forwarded-For address of their school, so the
 * per-IP limits are tested the way they work for real (one IP per school).
 * Start the API with TRUST_PROXY=1 for this.
 *
 * Fails (exit 1) when the error rate or the 95th percentile goes over the
 * budgets in load/README.md.
 */
const env = (k, d) => process.env[k] ?? d;
/** One address, or several separated by commas (pupils are spread over them). */
const BASES = env('API_URL', 'http://localhost:4000').split(',');
const assigned = new Map();
/** Each pupil keeps one address, handed out in turn. */
const baseOf = (n) => {
  if (!assigned.has(n)) assigned.set(n, BASES[assigned.size % BASES.length]);
  return assigned.get(n);
};
const ORIGIN = env('ORIGIN', 'http://localhost:5173');
const PASSWORD = env('LOAD_PASSWORD', 'Load-Test-Password-2026');
const STUDENTS = Number(env('STUDENTS', 2000));
const SCHOOLS = Number(env('LOAD_SCHOOLS', 10));
const LOGINS = Number(env('LOGINS', 500));
const CONCURRENCY = Number(env('CONCURRENCY', 25));
const USERS = Number(env('USERS', 500));
const DURATION = Number(env('DURATION', 60));
const THINK_MS = Number(env('THINK_MS', 1000));
const BUDGET = {
  signInP95: Number(env('BUDGET_SIGNIN_P95_MS', 1500)),
  readP95: Number(env('BUDGET_READ_P95_MS', 500)),
  errorRate: Number(env('BUDGET_ERROR_RATE', 0.01)),
};

const stats = new Map();
function record(name, ms, ok, status) {
  const s = stats.get(name) ?? { times: [], errors: 0, statuses: {} };
  s.times.push(ms);
  if (!ok) s.errors += 1;
  s.statuses[status] = (s.statuses[status] ?? 0) + 1;
  stats.set(name, s);
}
const pct = (sorted, p) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0;

async function call(name, path, { method = 'GET', token, body, school, base } = {}) {
  const started = performance.now();
  try {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-forwarded-for': `10.0.${school}.1`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const status = res.status;
    const json = res.headers.get('content-type')?.includes('json') ? await res.json() : undefined;
    record(name, performance.now() - started, res.ok, status);
    return res.ok ? json : undefined;
  } catch {
    record(name, performance.now() - started, false, 'network');
    return undefined;
  }
}

/** Pupil n goes to school ((n - 1) / pupils per school). */
const schoolOf = (n) => Math.floor((n - 1) / Math.ceil(STUDENTS / SCHOOLS));
const pupils = (count) =>
  Array.from({ length: Math.min(count, STUDENTS) }, (_, i) =>
    Math.round(1 + (i * STUDENTS) / Math.min(count, STUDENTS)),
  );

async function signIn(n) {
  const r = await call('POST /auth/login', '/api/v1/auth/login', {
    method: 'POST',
    body: { identifier: `load.s${n}`, password: PASSWORD },
    school: schoolOf(n),
    base: baseOf(n),
  });
  return r?.accessToken;
}

async function pool(items, size, fn) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function browse(n, token, until) {
  const school = schoolOf(n);
  const o = { token, school, base: baseOf(n) };
  // Spread the first requests over one think time.
  await sleep(Math.random() * THINK_MS);
  while (Date.now() < until) {
    const step = async (name, path) => {
      const r = await call(name, path, o);
      await sleep(THINK_MS * (0.5 + Math.random()));
      return r;
    };
    await step('GET /auth/me', '/api/v1/auth/me');
    const courses = await step('GET /courses', '/api/v1/courses');
    const course = courses?.items?.[0];
    if (course) await step('GET /courses/:id', `/api/v1/courses/${course.id}`);
    await step('GET /assignments', '/api/v1/assignments');
    const homes = await step('GET /homes', '/api/v1/homes');
    const home = homes?.items?.[0];
    if (home) await step('GET /homes/:id/posts', `/api/v1/homes/${home.id}/posts`);
    await step('GET /notifications', '/api/v1/notifications');
    await step('GET /rewards/me', '/api/v1/rewards/me');
  }
}

function report(label, names) {
  const rows = [];
  let total = 0;
  let errors = 0;
  for (const name of names) {
    const s = stats.get(name);
    if (!s) continue;
    const t = [...s.times].sort((a, b) => a - b);
    total += t.length;
    errors += s.errors;
    rows.push({
      request: name,
      count: t.length,
      errors: s.errors,
      'p50 ms': Math.round(pct(t, 50)),
      'p95 ms': Math.round(pct(t, 95)),
      'p99 ms': Math.round(pct(t, 99)),
      statuses: JSON.stringify(s.statuses),
    });
  }
  console.log(`\n${label}`);
  console.table(rows);
  return { rows, total, errors };
}

const failures = [];
for (const base of BASES) {
  const health = await fetch(`${base}/health/live`).catch(() => undefined);
  if (!health?.ok) {
    console.error(`The API does not answer at ${base}`);
    process.exit(1);
  }
}

console.log(`Signing in ${LOGINS} pupils, ${CONCURRENCY} at a time...`);
let started = Date.now();
const signedIn = pupils(LOGINS);
const loginTokens = await pool(signedIn, CONCURRENCY, signIn);
const loginSeconds = (Date.now() - started) / 1000;
const login = report(
  `Morning sign-in: ${LOGINS} pupils in ${loginSeconds.toFixed(1)} s (${(LOGINS / loginSeconds).toFixed(1)} per second)`,
  ['POST /auth/login'],
);
const loginP95 = login.rows[0]?.['p95 ms'] ?? 0;
if (loginP95 > BUDGET.signInP95) failures.push(`sign-in p95 ${loginP95} ms > ${BUDGET.signInP95}`);
if (login.errors / Math.max(1, login.total) > BUDGET.errorRate)
  failures.push(`sign-in errors ${login.errors}/${login.total}`);
if (stats.get('POST /auth/login')?.statuses[429])
  console.log(
    'Some sign-ins were limited (429): wait 15 minutes or empty Redis before running again.',
  );

console.log(`\n${USERS} pupils browsing for ${DURATION} s (think time ${THINK_MS} ms)...`);
// Browsing pupils reuse the morning's sessions; only extra pupils sign in now
// (each account may sign in 10 times in 15 minutes from one IP).
const users = USERS <= LOGINS ? signedIn.slice(0, USERS) : pupils(USERS);
const tokens =
  USERS <= LOGINS ? loginTokens.slice(0, USERS) : await pool(users, CONCURRENCY, signIn);
const browsing = tokens.filter(Boolean).length;
if (browsing < users.length) console.log(`${users.length - browsing} pupils could not sign in`);
started = Date.now();
const until = started + DURATION * 1000;
await Promise.all(users.map((n, i) => (tokens[i] ? browse(n, tokens[i], until) : undefined)));
const browseSeconds = (Date.now() - started) / 1000;
const reads = [...stats.keys()].filter((k) => k.startsWith('GET '));
const day = report('School day', reads);
console.log(
  `${day.total} requests in ${browseSeconds.toFixed(0)} s: ${(day.total / browseSeconds).toFixed(0)} per second, ${day.errors} errors`,
);
for (const r of day.rows) {
  if (r['p95 ms'] > BUDGET.readP95)
    failures.push(`${r.request} p95 ${r['p95 ms']} ms > ${BUDGET.readP95}`);
}
if (day.errors / Math.max(1, day.total) > BUDGET.errorRate)
  failures.push(`errors ${day.errors}/${day.total}`);

if (failures.length) {
  console.error(`\nOver budget:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('\nAll within budget.');
