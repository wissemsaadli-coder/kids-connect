# Security model

Kids Connect stores data about children, so security and privacy are requirements, not extras.
Personal data is handled with Tunisian law in mind (Loi organique n° 2004-63 on personal data).

## Threats and controls (phases 1 and 2)

| Threat                                  | Control                                                                                                                                                                                                 | Test                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Password guessing / credential stuffing | Account lockout, per-identifier and per-IP rate limits, Argon2id                                                                                                                                        | `auth.test.ts`                       |
| User enumeration                        | Same error and similar timing for unknown user and wrong password; status shown only after a correct password                                                                                           | `auth.test.ts`                       |
| Stolen refresh token                    | Rotation with reuse detection (whole family revoked), httpOnly cookie, short-lived access token                                                                                                         | `auth.test.ts`                       |
| XSS stealing tokens                     | Access token only in memory, strict CSP on web and API, React escaping                                                                                                                                  | headers test                         |
| CSRF                                    | Bearer tokens for API calls; refresh cookie SameSite=Strict and path-scoped; Origin allowlist on state-changing requests                                                                                | `auth.test.ts`                       |
| Privilege escalation / mass assignment  | Zod schemas strip unknown fields (role, status...), server-side permission matrix                                                                                                                       | `auth.test.ts`, `roles.test.ts`      |
| Broken object-level access (IDOR)       | Scope taken from the signed-in account; out-of-scope ids answer 404                                                                                                                                     | `roles.test.ts`                      |
| NoSQL injection, prototype pollution    | Zod typing, `$`/`.`/`__proto__` keys rejected, `strictQuery`, escaped regex search                                                                                                                      | `auth.test.ts`, `roles.test.ts`      |
| Suspended or rejected users keep access | User re-checked on every request; token version bump revokes access tokens immediately                                                                                                                  | `roles.test.ts`                      |
| Large payload / DoS                     | 100 kB JSON limit, global rate limit, pagination caps                                                                                                                                                   | `roles.test.ts`                      |
| Leaking secrets in logs                 | Pino redaction of auth headers, cookies and password fields                                                                                                                                             | code review                          |
| Vulnerable dependencies / images        | `npm audit`, Dependabot, Trivy image scan, CodeQL, gitleaks in CI                                                                                                                                       | CI                                   |
| Container breakout                      | Non-root images, read-only filesystem, dropped capabilities, no-new-privileges                                                                                                                          | `docker-compose.yml`                 |
| Account takeover by e-mail link         | 256-bit single-use tokens, only their SHA-256 stored, 24 h (verify) / 1 h (reset) expiry, older tokens invalidated; token in the URL fragment so it never reaches server logs; reset ends every session | `onboarding.test.ts`                 |
| E-mail flooding / enumeration           | 5 e-mails per hour per IP and address; sign-up, resend and forgot-password answer the same whether or not the account exists                                                                            | `onboarding.test.ts`, `auth.test.ts` |
| Malicious upload (disguised file, XSS)  | Type read from the file's bytes (PDF/JPEG/PNG/WebP only), 10 MB limit, random storage keys, served with `nosniff`, sandbox CSP, `no-store`                                                              | `onboarding.test.ts`                 |
| Reading other people's documents        | Owner or reviewer of the same school only, other schools answer 404, files fetched with the access token (no public URL), every view audited                                                            | `onboarding.test.ts`                 |
| Keeping identity documents too long     | Files deleted automatically after a retention period (admin setting, default 90 days) once the application is decided                                                                                   | `onboarding.test.ts`                 |
| Pending teachers reaching the platform  | Pending accounts can only use their application and profile routes                                                                                                                                      | `onboarding.test.ts`, `auth.test.ts` |

## Accepted risks (to revisit)

- None open. (Phase 1's `EMAIL_TAKEN` answer on sign-up was removed in phase 2: sign-up now answers
  the same for new and existing addresses and warns the owner by e-mail.)

## Reviewed static analysis rules

CodeQL runs the `security-extended` suite on every pull request and fails on any finding. Two
rules are excluded after review, in `.github/codeql/codeql-config.yml`:

- `js/clear-text-storage-of-sensitive-data`: the refresh token must live in a cookie. It is
  httpOnly, Secure, SameSite=Strict, scoped to `/api/v1/auth`, and only its hash is stored.
- `js/missing-token-validation` (CSRF): API calls authenticate with a Bearer header, the cookie is
  SameSite=Strict, and every state-changing request with a foreign `Origin` is refused.

Single findings reviewed as safe are accepted per rule and file, never for the whole codebase, in
`.github/codeql/reviewed-findings.json`:

- `js/http-to-file-access` in `apps/api/src/lib/storage.ts`: saving uploaded teacher documents is
  that file's job. File types are checked from the bytes, storage keys are random and validated, and
  files are only served back through authorised, audited routes.

## Audit log

Sign-ins, failed sign-ins, lockouts, refresh-token reuse, registrations, e-mail verification,
password resets, document uploads, views and deletions, application submissions, teacher approvals,
rejections and change requests, document purges, school and director changes, user status changes and settings changes are written to
`auditlogs` with actor, target, IP and request id. Admins read it at `GET /api/v1/admin/audit`.

## Planned (later phases)

- Penetration test pass against OWASP ASVS level 2 before launch (dedicated phase).
- Two-factor authentication for admins and directors.
- Antivirus scanning of uploads (ClamAV) before launch.
- Data export and deletion on request for parents.

## Reporting a vulnerability

Please report security issues privately to the project owner, not in public issues.
