# Security model

Kids Connect stores data about children, so security and privacy are requirements, not extras.
Personal data is handled with Tunisian law in mind (Loi organique n° 2004-63 on personal data).

## Threats and controls (phase 1)

| Threat                                  | Control                                                                                                                  | Test                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| Password guessing / credential stuffing | Account lockout, per-identifier and per-IP rate limits, Argon2id                                                         | `auth.test.ts`                  |
| User enumeration                        | Same error and similar timing for unknown user and wrong password; status shown only after a correct password            | `auth.test.ts`                  |
| Stolen refresh token                    | Rotation with reuse detection (whole family revoked), httpOnly cookie, short-lived access token                          | `auth.test.ts`                  |
| XSS stealing tokens                     | Access token only in memory, strict CSP on web and API, React escaping                                                   | headers test                    |
| CSRF                                    | Bearer tokens for API calls; refresh cookie SameSite=Strict and path-scoped; Origin allowlist on state-changing requests | `auth.test.ts`                  |
| Privilege escalation / mass assignment  | Zod schemas strip unknown fields (role, status...), server-side permission matrix                                        | `auth.test.ts`, `roles.test.ts` |
| Broken object-level access (IDOR)       | Scope taken from the signed-in account; out-of-scope ids answer 404                                                      | `roles.test.ts`                 |
| NoSQL injection, prototype pollution    | Zod typing, `$`/`.`/`__proto__` keys rejected, `strictQuery`, escaped regex search                                       | `auth.test.ts`, `roles.test.ts` |
| Suspended or rejected users keep access | User re-checked on every request; token version bump revokes access tokens immediately                                   | `roles.test.ts`                 |
| Large payload / DoS                     | 100 kB JSON limit, global rate limit, pagination caps                                                                    | `roles.test.ts`                 |
| Leaking secrets in logs                 | Pino redaction of auth headers, cookies and password fields                                                              | code review                     |
| Vulnerable dependencies / images        | `npm audit`, Dependabot, Trivy image scan, CodeQL, gitleaks in CI                                                        | CI                              |
| Container breakout                      | Non-root images, read-only filesystem, dropped capabilities, no-new-privileges                                           | `docker-compose.yml`            |

## Accepted risks (to revisit)

- Sign-up answers `EMAIL_TAKEN` for an existing e-mail, which reveals that the address has an
  account. Sign-up is rate limited; phase 2 e-mail verification will let sign-up answer the same
  way in both cases.

## Reviewed static analysis rules

CodeQL runs the `security-extended` suite on every pull request and fails on any finding. Two
rules are excluded after review, in `.github/codeql/codeql-config.yml`:

- `js/clear-text-storage-of-sensitive-data`: the refresh token must live in a cookie. It is
  httpOnly, Secure, SameSite=Strict, scoped to `/api/v1/auth`, and only its hash is stored.
- `js/missing-token-validation` (CSRF): API calls authenticate with a Bearer header, the cookie is
  SameSite=Strict, and every state-changing request with a foreign `Origin` is refused.

## Audit log

Sign-ins, failed sign-ins, lockouts, refresh-token reuse, registrations, teacher approvals and
rejections, school and director changes, user status changes and settings changes are written to
`auditlogs` with actor, target, IP and request id. Admins read it at `GET /api/v1/admin/audit`.

## Planned (later phases)

- Penetration test pass against OWASP ASVS level 2 before launch (dedicated phase).
- E-mail verification and password reset with single-use, short-lived tokens.
- Two-factor authentication for admins and directors.
- Private Cloudinary storage for teacher documents, with deletion after the retention period.
- Data export and deletion on request for parents.

## Reporting a vulnerability

Please report security issues privately to the project owner, not in public issues.
