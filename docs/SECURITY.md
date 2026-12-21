# Security model

Kids Connect stores data about children, so security and privacy are requirements, not extras.
Personal data is handled with Tunisian law in mind (Loi organique n° 2004-63 on personal data).

## Threats and controls

| Threat                                            | Control                                                                                                                                                                                                                                                                                        | Test                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Password guessing / credential stuffing           | Account lockout, per-identifier and per-IP rate limits, Argon2id                                                                                                                                                                                                                               | `auth.test.ts`                       |
| User enumeration                                  | Same error and similar timing for unknown user and wrong password; status shown only after a correct password                                                                                                                                                                                  | `auth.test.ts`                       |
| Stolen refresh token                              | Rotation with reuse detection (whole family revoked), httpOnly cookie, short-lived access token                                                                                                                                                                                                | `auth.test.ts`                       |
| XSS stealing tokens                               | Access token only in memory, strict CSP on web and API, React escaping                                                                                                                                                                                                                         | headers test                         |
| CSRF                                              | Bearer tokens for API calls; refresh cookie SameSite=Strict and path-scoped; Origin allowlist on state-changing requests                                                                                                                                                                       | `auth.test.ts`                       |
| Privilege escalation / mass assignment            | Zod schemas strip unknown fields (role, status...), server-side permission matrix                                                                                                                                                                                                              | `auth.test.ts`, `roles.test.ts`      |
| Broken object-level access (IDOR)                 | Scope taken from the signed-in account; out-of-scope ids answer 404                                                                                                                                                                                                                            | `roles.test.ts`                      |
| NoSQL injection, prototype pollution              | Zod typing, `$`/`.`/`__proto__` keys rejected, `strictQuery`, escaped regex search                                                                                                                                                                                                             | `auth.test.ts`, `roles.test.ts`      |
| Suspended or rejected users keep access           | User re-checked on every request; token version bump revokes access tokens immediately                                                                                                                                                                                                         | `roles.test.ts`                      |
| Large payload / DoS                               | 100 kB JSON limit, global rate limit, pagination caps                                                                                                                                                                                                                                          | `roles.test.ts`                      |
| Leaking secrets in logs                           | Pino redaction of auth headers, cookies and password fields                                                                                                                                                                                                                                    | code review                          |
| Vulnerable dependencies / images                  | `npm audit`, Dependabot, Trivy image scan, CodeQL, gitleaks in CI                                                                                                                                                                                                                              | CI                                   |
| Container breakout                                | Non-root images, read-only filesystem, dropped capabilities, no-new-privileges                                                                                                                                                                                                                 | `docker-compose.yml`                 |
| Account takeover by e-mail link                   | 256-bit single-use tokens, only their SHA-256 stored, 24 h (verify) / 1 h (reset) expiry, older tokens invalidated; token in the URL fragment so it never reaches server logs; reset ends every session                                                                                        | `onboarding.test.ts`                 |
| E-mail flooding / enumeration                     | 5 e-mails per hour per IP and address; sign-up, resend and forgot-password answer the same whether or not the account exists                                                                                                                                                                   | `onboarding.test.ts`, `auth.test.ts` |
| Malicious upload (disguised file, XSS)            | Type read from the file's bytes (PDF/JPEG/PNG/WebP only), 10 MB limit, random storage keys, served with `nosniff`, sandbox CSP, `no-store`                                                                                                                                                     | `onboarding.test.ts`                 |
| Reading other people's documents                  | Owner or reviewer of the same school only, other schools answer 404, files fetched with the access token (no public URL), every view audited                                                                                                                                                   | `onboarding.test.ts`                 |
| Keeping identity documents too long               | Files deleted automatically after a retention period (admin setting, default 90 days) once the application is decided                                                                                                                                                                          | `onboarding.test.ts`                 |
| Guessing a parent key or class code               | Parent keys: 8 characters from a 31-character alphabet (about 850 billion values); class codes: 6 characters; 10 wrong parent keys and 20 wrong class codes per hour per account, then 429; wrong parent keys are audited                                                                      | `classes.test.ts`                    |
| Leaked parent keys in a database dump             | Keys stored AES-256-GCM encrypted (key from `DATA_ENCRYPTION_KEY`, required in production) plus an HMAC for lookup; never logged; responses that carry keys or passwords are `no-store`                                                                                                        | `classes.test.ts`                    |
| A stranger linking to a child                     | Linking needs the key from the teacher or the other parent; at most 2 parents per child (admin setting), checked again after insert; a new key stops further links with the old one                                                                                                            | `classes.test.ts`                    |
| Teachers reading other teachers' pupils           | Class access is decided per request: owning teacher or admin, the school's director (read only), members; everything else answers 404; a student can only be moved between classes of the same teacher                                                                                         | `classes.test.ts`                    |
| Child accounts taken over                         | Student passwords are reset only by their teacher or a linked parent; a reset ends every session; child accounts have no e-mail address                                                                                                                                                        | `classes.test.ts`                    |
| Students reading drafts or other classes' courses | A course is shown only when published and its scheduled time has passed, and only to members of its classes (and their linked parents); everything else answers 404                                                                                                                            | `courses.test.ts`                    |
| XSS through lesson content                        | Lesson text is stored and shown as plain text, never as HTML; links must be `https://`; videos only as a YouTube id played from `youtube-nocookie.com` in a sandboxed frame; unknown block fields are dropped                                                                                  | `courses.test.ts`, web tests         |
| Malicious lesson files                            | Type read from the bytes (JPEG, PNG, WebP, MP4, WebM, PDF only), size limits per type, random storage keys, served with `nosniff`, a sandbox CSP and PDFs as downloads                                                                                                                         | `courses.test.ts`                    |
| Lesson files reachable by anyone                  | Files have no public address: the API gives viewers a signed link (HMAC, valid about 2 hours, one file) so pictures and videos load without putting the session token in a URL                                                                                                                 | `courses.test.ts`                    |
| Students seeing right answers early               | The student view of a question is built on the server without answers (shuffled the same way for each attempt); right answers are sent only after submit, when the teacher's setting allows                                                                                                    | `assignments.test.ts`                |
| Cheating on time limits and due dates             | Deadlines are kept on the server; late saves are refused and expired attempts are submitted with the answers already saved; one attempt at a time (unique index)                                                                                                                               | `assignments.test.ts`                |
| Tampered answers                                  | Answers are validated per question type; unknown questions, wrong types and files that are not this attempt's own uploads are dropped; operators are refused                                                                                                                                   | `assignments.test.ts`                |
| Reading other students' work                      | Attempts are reachable only by their student, linked parents (submitted only), the owning teacher and the school's director; everything else answers 404                                                                                                                                       | `assignments.test.ts`                |
| Reading other students' marks                     | The class gradebook is open only to the class's teacher, the school's director and admins; a student sees only their own marks and a parent only a linked child's; marks reach families only once results are published                                                                        | `gradebook.test.ts`                  |
| Spreadsheet formula injection                     | The Excel export writes every cell as plain text or a number and never writes formulas, so a name such as `=HYPERLINK(...)` stays text                                                                                                                                                         | `gradebook.test.tsx`                 |
| Voice comments                                    | Only the owning teacher can record or remove one, audio types only; a replaced recording is deleted and its old link stops working; families hear it only after results are published                                                                                                          | `gradebook.test.ts`                  |
| Reading other people's notifications              | Every notification query and the mark-as-read call are filtered by the signed-in user; ids of other users' notifications are ignored                                                                                                                                                           | `notifications.test.ts`              |
| Live stream abuse                                 | The stream needs the access token in a header (never in the URL), ends when the token expires, re-checks the account on connect, and allows 5 open streams per user                                                                                                                            | `notifications.test.ts`              |
| Announcements reaching the wrong families         | Only the class's teacher (or an admin) can post; recipients are computed on the server from class membership and parent links; parents see only announcements marked for parents, for their own children                                                                                       | `notifications.test.ts`              |
| E-mail header injection and spam                  | Notification subjects are built from fixed templates with line breaks removed; e-mails are off by default for frequent types and each person can turn them off                                                                                                                                 | `notifications.test.ts`              |
| Mail server settings in the app                   | Admin only and audited (without the password); the password is encrypted with AES-256-GCM and never sent back; only usual mail ports are allowed so the setting cannot probe other services; plain connections are refused in production; the test e-mail goes only to the admin's own address | `mail-settings.test.ts`              |
| Messages reaching the wrong people                | A parent can only write to a teacher who teaches their linked child in an active class, and the reverse; once the link or class ends, the conversation turns read-only; outsiders get "not found"; students cannot use messaging; an admin switch turns it off for everyone                    | `messages.test.ts`                   |
| Message content leaking                           | Message text never goes into e-mails, notifications or the audit log; only the sender's and child's names do; message pages are sent with `no-store`                                                                                                                                           | `messages.test.ts`                   |
| Message spam                                      | 20 messages a minute per person, 2,000 characters each; one notification per unread batch, not one per message                                                                                                                                                                                 | `messages.test.ts`                   |
| Strangers seeing a class wall                     | A Home is read only by its teacher, the students of its classes (not archived), their linked parents, the school's director and the admin; everyone else gets "not found"                                                                                                                      | `homes.test.ts`                      |
| Children posting unchecked content                | Students' posts are held until the teacher approves them; pending and refused posts are seen only by their author and moderators; teachers can require approval for comments, pause a student, and remove anything                                                                             | `homes.test.ts`                      |
| Classmates' names reaching other families         | Students appear to parents and classmates as first name and last initial; moderators see full names                                                                                                                                                                                            | `homes.test.ts`                      |
| Harmful uploads on the wall                       | Only JPEG, PNG, WebP, MP4 and WebM, checked from the file's bytes; 5 MB per image, 20 MB per video; files are private and served by short-lived signed links with a sandboxing policy; a post can only use its author's own unattached files                                                   | `homes.test.ts`                      |
| Abuse of posting and reporting                    | 30 posts, comments, reactions or reports a minute and 40 uploads an hour per person; reports go to the Home's teacher, the school's director and the admin, and removals are audited                                                                                                           | `homes.test.ts`                      |
| Children compared or ranked                       | Points and badges are shown only to the student, their linked parents, their teachers, the school's director and the admin; there is no leaderboard for students                                                                                                                               | `rewards.test.ts`                    |
| Farming points                                    | Points are counted from the records themselves: each lesson, assignment and approved post counts once, and the best published mark per assignment is used; badges are stored once and announced once                                                                                           | `rewards.test.ts`                    |
| Pending teachers reaching the platform            | Pending accounts can only use their application and profile routes                                                                                                                                                                                                                             | `onboarding.test.ts`, `auth.test.ts` |

## OWASP ASVS 4.0 level 2 review (phase 8, December 2026)

An internal review of every ASVS chapter against the code, with hand-made attacks on a running
API. It does not replace an independent penetration test, which we recommend before a government
launch.

| Chapter                    | Result                                                                                                                                                                        |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1 Architecture            | Threats and controls above; one permission matrix in `@kc/shared` used by API and web                                                                                         |
| V2 Authentication          | Argon2id, 10+ character passwords checked against common ones, lockout, per-account and per-IP limits, two-step sign-in (authenticator app) required for admins and directors |
| V3 Sessions                | 15-minute access token in memory, rotating httpOnly refresh cookie with reuse detection, sign-out and password reset end sessions                                             |
| V4 Access control          | Checked on the server for every request; other people's ids answer 404 (tests in every module)                                                                                |
| V5 Validation and encoding | Zod on every input; tried `$ne`/`$gt` operators, `__proto__` keys and `../` in file links: all refused (400)                                                                  |
| V6 Cryptography            | AES-256-GCM for parent keys and the mail password, HMAC-signed file links, secrets only from the environment                                                                  |
| V7 Errors and logging      | One error format with no stack traces in production; audit log; logs redact tokens, cookies, passwords and now signed file links                                              |
| V8 Data protection         | API answers are now `Cache-Control: no-store` by default, so shared school computers do not keep pupils' data in the browser cache                                            |
| V9 Communications          | HTTPS with HSTS in production (nginx), plain mail connections refused in production                                                                                           |
| V10 Malicious code         | CodeQL, gitleaks, `npm audit`, Dependabot, Trivy on images                                                                                                                    |
| V11 Business logic         | Server-side deadlines, one attempt at a time, points counted from records, rate limits on posting, messaging and key guessing                                                 |
| V12 Files                  | Type from the bytes, size limits, random keys, private storage, signed links, sandbox CSP, ClamAV scan of every upload before it is stored                                    |
| V13 API                    | JSON only, 100 kB body limit (tried 200 kB: 413), foreign `Origin` refused on changes (403)                                                                                   |
| V14 Configuration          | Helmet headers (CSP `default-src 'none'` on the API, HSTS, `nosniff`); framing now denied outright (`X-Frame-Options: DENY`); no `X-Powered-By`; non-root read-only images    |

Fixed in this phase (tested in `hardening.test.ts`): `no-store` on every API answer, framing
denied, signed file links removed from request logs. Load tests also showed that the per-IP limits
were too low for a whole school behind one address; they are now higher and configurable (see
`load/README.md`).

Added after the review: two-step sign-in and virus scanning of uploads (both below).

Still to do before launch: an independent penetration test, and data export and deletion on
request for parents.

## Two-step sign-in

- Codes from an authenticator app (RFC 6238: 6 digits, 30 seconds, one step of clock drift). The
  secret is stored encrypted (AES-256-GCM); each code works once.
- 10 single-use recovery codes, stored as keyed hashes and shown only once.
- A correct password alone gives a 5-minute ticket, not a session. Wrong codes count towards the
  same lockout as wrong passwords, and the counter is reset only after a correct code.
- Admins and directors must turn it on before anything else works (admin setting, on by default).
  Teachers and parents may turn it on; students cannot (their accounts are run by adults).
- Turning it on ends every other session. Turning it off needs the password and a code, and is
  refused for roles that must keep it. Another admin can reset it for someone who lost their
  phone; that ends their sessions, is audited and e-mailed. Tests: `two-factor.test.ts`.

## Virus scanning of uploads

- Every file goes through ClamAV (clamd, `CLAMAV_URL`) before it is stored, for every kind of
  upload (teacher documents, lesson files, homework files, class wall photos and videos).
- An infected file is refused (`FILE_INFECTED`) and logged with its signature name and SHA-256.
  If the scanner cannot answer, the upload is refused too (`SCAN_UNAVAILABLE`): nothing is stored
  unchecked.
- Production refuses to start without `CLAMAV_URL`, unless `CLAMAV_DISABLED=true` says on purpose
  that uploads go unscanned. ClamAV needs about 3 GB of memory. Tests: `antivirus.test.ts`,
  including a real clamd when `CLAMAV_TEST_URL` is set.

## Pictures (profile photos and covers)

- Profile photos and class or course covers are checked from their bytes, then decoded and
  re-encoded by sharp to WebP at a fixed size (256×256 or 1200×400). Metadata (EXIF, GPS) is
  dropped, oversized images (over 40 megapixels) and broken files are refused, and only the
  re-encoded copy is stored. Pupils cannot set a photo.
- Pictures are served through short-lived signed links (2 hours), like lesson files.

## Account deletion

- Admins can delete an account. It is anonymised rather than removed, so marks, audit entries and
  messages keep their links: names become "Deleted account", e-mail, phone, two-step secrets,
  photo, teacher documents, sessions, notifications, parent links and class memberships are
  removed. A deleted account cannot sign in (it answers like a wrong password).
- An admin cannot delete themselves or the last active admin, and a teacher who still has open
  classes cannot be deleted until the classes are archived or handed over. Every deletion is
  audited.
- Parents can close their own account from their profile, after typing their password again. Their
  children's accounts stay with the school.

## Handing classes over

- A class goes to another teacher only within its school: the receiving teacher must have an
  active account at the class's school. The class's teacher, the school's director or an admin
  decides; a teacher cannot take a class from someone else. A director hands over all classes of a
  teacher of their own school only. Every hand-over is audited with what moved.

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
`auditlogs` with actor, target, IP and request id. Admins read it on the Audit log screen (`GET /api/v1/admin/audit`), filtered by action family,
person, target and dates. Account edits, deletions, password resets, teacher removals, director
applications and subject changes are audited too.

## Operations

- Files on S3 go to a private bucket, encrypted at rest (S3-managed AES-256 or a KMS key), written
  only if the key is new, and read only by the API. On AWS the server uses an IAM role limited to
  the bucket's prefix, so no long-lived keys sit on the server.
- `/metrics` exists only when `METRICS_TOKEN` is set and needs that bearer token (compared in
  constant time). Metrics carry route patterns, never ids, e-mails or tokens. `/health/*` and
  `/metrics` are not under `/api`, so the web server never exposes them.
- Database backups (`deploy/backup.sh`) are encrypted with AES-256 (PBKDF2, 600,000 rounds)
  before they leave the server; the passphrase is kept apart from the backups.
- The production compose file runs the API read-only, without Linux capabilities, with
  `no-new-privileges` and a memory limit.

## Planned (later phases)

- Independent penetration test before launch (the internal ASVS review is above).
- Data export on request for parents (deletion is done: see Account deletion).

## Reporting a vulnerability

Please report security issues privately to the project owner, not in public issues.
