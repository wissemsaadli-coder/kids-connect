# Security model

Kids Connect stores data about children, so security and privacy are requirements, not extras.
Personal data is handled with Tunisian law in mind (Loi organique n° 2004-63 on personal data).

## Threats and controls (phases 1 to 4)

| Threat                                            | Control                                                                                                                                                                                                                   | Test                                 |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Password guessing / credential stuffing           | Account lockout, per-identifier and per-IP rate limits, Argon2id                                                                                                                                                          | `auth.test.ts`                       |
| User enumeration                                  | Same error and similar timing for unknown user and wrong password; status shown only after a correct password                                                                                                             | `auth.test.ts`                       |
| Stolen refresh token                              | Rotation with reuse detection (whole family revoked), httpOnly cookie, short-lived access token                                                                                                                           | `auth.test.ts`                       |
| XSS stealing tokens                               | Access token only in memory, strict CSP on web and API, React escaping                                                                                                                                                    | headers test                         |
| CSRF                                              | Bearer tokens for API calls; refresh cookie SameSite=Strict and path-scoped; Origin allowlist on state-changing requests                                                                                                  | `auth.test.ts`                       |
| Privilege escalation / mass assignment            | Zod schemas strip unknown fields (role, status...), server-side permission matrix                                                                                                                                         | `auth.test.ts`, `roles.test.ts`      |
| Broken object-level access (IDOR)                 | Scope taken from the signed-in account; out-of-scope ids answer 404                                                                                                                                                       | `roles.test.ts`                      |
| NoSQL injection, prototype pollution              | Zod typing, `$`/`.`/`__proto__` keys rejected, `strictQuery`, escaped regex search                                                                                                                                        | `auth.test.ts`, `roles.test.ts`      |
| Suspended or rejected users keep access           | User re-checked on every request; token version bump revokes access tokens immediately                                                                                                                                    | `roles.test.ts`                      |
| Large payload / DoS                               | 100 kB JSON limit, global rate limit, pagination caps                                                                                                                                                                     | `roles.test.ts`                      |
| Leaking secrets in logs                           | Pino redaction of auth headers, cookies and password fields                                                                                                                                                               | code review                          |
| Vulnerable dependencies / images                  | `npm audit`, Dependabot, Trivy image scan, CodeQL, gitleaks in CI                                                                                                                                                         | CI                                   |
| Container breakout                                | Non-root images, read-only filesystem, dropped capabilities, no-new-privileges                                                                                                                                            | `docker-compose.yml`                 |
| Account takeover by e-mail link                   | 256-bit single-use tokens, only their SHA-256 stored, 24 h (verify) / 1 h (reset) expiry, older tokens invalidated; token in the URL fragment so it never reaches server logs; reset ends every session                   | `onboarding.test.ts`                 |
| E-mail flooding / enumeration                     | 5 e-mails per hour per IP and address; sign-up, resend and forgot-password answer the same whether or not the account exists                                                                                              | `onboarding.test.ts`, `auth.test.ts` |
| Malicious upload (disguised file, XSS)            | Type read from the file's bytes (PDF/JPEG/PNG/WebP only), 10 MB limit, random storage keys, served with `nosniff`, sandbox CSP, `no-store`                                                                                | `onboarding.test.ts`                 |
| Reading other people's documents                  | Owner or reviewer of the same school only, other schools answer 404, files fetched with the access token (no public URL), every view audited                                                                              | `onboarding.test.ts`                 |
| Keeping identity documents too long               | Files deleted automatically after a retention period (admin setting, default 90 days) once the application is decided                                                                                                     | `onboarding.test.ts`                 |
| Guessing a parent key or class code               | Parent keys: 8 characters from a 31-character alphabet (about 850 billion values); class codes: 6 characters; 10 wrong parent keys and 20 wrong class codes per hour per account, then 429; wrong parent keys are audited | `classes.test.ts`                    |
| Leaked parent keys in a database dump             | Keys stored AES-256-GCM encrypted (key from `DATA_ENCRYPTION_KEY`, required in production) plus an HMAC for lookup; never logged; responses that carry keys or passwords are `no-store`                                   | `classes.test.ts`                    |
| A stranger linking to a child                     | Linking needs the key from the teacher or the other parent; at most 2 parents per child (admin setting), checked again after insert; a new key stops further links with the old one                                       | `classes.test.ts`                    |
| Teachers reading other teachers' pupils           | Class access is decided per request: owning teacher or admin, the school's director (read only), members; everything else answers 404; a student can only be moved between classes of the same teacher                    | `classes.test.ts`                    |
| Child accounts taken over                         | Student passwords are reset only by their teacher or a linked parent; a reset ends every session; child accounts have no e-mail address                                                                                   | `classes.test.ts`                    |
| Students reading drafts or other classes' courses | A course is shown only when published and its scheduled time has passed, and only to members of its classes (and their linked parents); everything else answers 404                                                       | `courses.test.ts`                    |
| XSS through lesson content                        | Lesson text is stored and shown as plain text, never as HTML; links must be `https://`; videos only as a YouTube id played from `youtube-nocookie.com` in a sandboxed frame; unknown block fields are dropped             | `courses.test.ts`, web tests         |
| Malicious lesson files                            | Type read from the bytes (JPEG, PNG, WebP, MP4, WebM, PDF only), size limits per type, random storage keys, served with `nosniff`, a sandbox CSP and PDFs as downloads                                                    | `courses.test.ts`                    |
| Lesson files reachable by anyone                  | Files have no public address: the API gives viewers a signed link (HMAC, valid about 2 hours, one file) so pictures and videos load without putting the session token in a URL                                            | `courses.test.ts`                    |
| Students seeing right answers early               | The student view of a question is built on the server without answers (shuffled the same way for each attempt); right answers are sent only after submit, when the teacher's setting allows                               | `assignments.test.ts`                |
| Cheating on time limits and due dates             | Deadlines are kept on the server; late saves are refused and expired attempts are submitted with the answers already saved; one attempt at a time (unique index)                                                          | `assignments.test.ts`                |
| Tampered answers                                  | Answers are validated per question type; unknown questions, wrong types and files that are not this attempt's own uploads are dropped; operators are refused                                                              | `assignments.test.ts`                |
| Reading other students' work                      | Attempts are reachable only by their student, linked parents (submitted only), the owning teacher and the school's director; everything else answers 404                                                                  | `assignments.test.ts`                |
| Reading other students' marks                     | The class gradebook is open only to the class's teacher, the school's director and admins; a student sees only their own marks and a parent only a linked child's; marks reach families only once results are published   | `gradebook.test.ts`                  |
| Spreadsheet formula injection                     | The Excel export writes every cell as plain text or a number and never writes formulas, so a name such as `=HYPERLINK(...)` stays text                                                                                    | `gradebook.test.tsx`                 |
| Voice comments                                    | Only the owning teacher can record or remove one, audio types only; a replaced recording is deleted and its old link stops working; families hear it only after results are published                                     | `gradebook.test.ts`                  |
| Reading other people's notifications              | Every notification query and the mark-as-read call are filtered by the signed-in user; ids of other users' notifications are ignored                                                                                      | `notifications.test.ts`              |
| Live stream abuse                                 | The stream needs the access token in a header (never in the URL), ends when the token expires, re-checks the account on connect, and allows 5 open streams per user                                                       | `notifications.test.ts`              |
| Announcements reaching the wrong families         | Only the class's teacher (or an admin) can post; recipients are computed on the server from class membership and parent links; parents see only announcements marked for parents, for their own children                  | `notifications.test.ts`              |
| E-mail header injection and spam                  | Notification subjects are built from fixed templates with line breaks removed; e-mails are off by default for frequent types and each person can turn them off                                                            | `notifications.test.ts`              |
| Pending teachers reaching the platform            | Pending accounts can only use their application and profile routes                                                                                                                                                        | `onboarding.test.ts`, `auth.test.ts` |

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
rejections and change requests, document purges, class changes, student account creation, student password and parent-key resets, parent linking (including wrong keys), attendance, course creation, publishing, deletion and file uploads, assignment creation, publishing, submissions, grading, voice comments and result publishing, announcements, school and director changes, user status changes and settings changes are written to
`auditlogs` with actor, target, IP and request id. Admins read it at `GET /api/v1/admin/audit`.

## Planned (later phases)

- Penetration test pass against OWASP ASVS level 2 before launch (dedicated phase).
- Two-factor authentication for admins and directors.
- Antivirus scanning of uploads (ClamAV) before launch.
- Data export and deletion on request for parents.

## Reporting a vulnerability

Please report security issues privately to the project owner, not in public issues.
