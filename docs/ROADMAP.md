# Roadmap

Each phase is a separate pull request that ends with something you can click through, with tests,
CI, and a security review of its own changes.

| #   | Phase                      | Contents                                                                                                                                                                                                                                                                            |
| --- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Foundation (done)          | Monorepo, API and web architecture, auth for 5 roles, schools and directors, teacher approval, settings, audit log, i18n + RTL, responsive shell, Docker, CI/CD, security scans                                                                                                     |
| 2   | Teacher onboarding (done)  | E-mail verification, password reset, private document upload (local disk or Cloudinary), application submit, director review with change requests, e-mail notifications, document retention                                                                                         |
| 3   | Classes & students (done)  | Classes (public/private), student accounts by teachers and parents, bulk import, parent keys, welcome cards, join requests, attendance                                                                                                                                              |
| 4   | Courses (done)             | Course builder (chapters, lessons, media), scheduled publishing, lesson progress                                                                                                                                                                                                    |
| 5a  | Assignments ✅             | 17 question types, targeting classes or students, student player with autosave and timer, auto and manual grading, results                                                                                                                                                          |
| 5b  | Gradebook ✅               | Gradebook with averages, Excel/PDF export, voice feedback, assignments in course progress                                                                                                                                                                                           |
| 6a  | Notifications ✅           | Live in-app notifications (Server-Sent Events, Redis fan-out), e-mail notifications with per-person switches, class announcements to students and parents                                                                                                                           |
| 6b  | Messaging ✅               | Parent–teacher messaging                                                                                                                                                                                                                                                            |
| 7a  | Homes ✅                   | Class walls: posts with teacher approval, photos and videos, reactions, comments, pinning, muting, reports                                                                                                                                                                          |
| 7b  | Badges and points ✅       | Badges and points for finished lessons and good grades                                                                                                                                                                                                                              |
| 8a  | Hardening ✅               | End-to-end tests (Playwright), accessibility audit (axe), OWASP ASVS review and fixes, load tests                                                                                                                                                                                   |
| 8b  | Before launch ✅           | Two-step sign-in for admins and directors, virus scanning of uploads (ClamAV), admin People page                                                                                                                                                                                    |
| 8c  | Panels ✅                  | Director dashboard and school announcements, director sign-up, audit-log screen, subjects, content removal, account editing and deletion, deadline reminders, pupil progress, teacher profiles, pictures                                                                            |
| 8d  | Launch preparation ✅      | S3 file storage, encrypted backups with restore test, metrics and readiness checks, production compose file with HTTPS, deploy guide                                                                                                                                                |
| 9   | **Completeness** (this PR) | Hand classes over when a teacher leaves, admins add subjects, school profile and logo, teacher profile (subjects, grades, years, verified), admin settings that now apply (default scale, upload limit, Home approval), classes in content removal, parents close their own account |
| 8e  | Launch                     | Hosting chosen and set up, first deploy, alerts, independent penetration test                                                                                                                                                                                                       |

## Decisions recorded (December 2026)

- Parents and teachers can both create child accounts. Students can belong to several teachers.
- Languages: Arabic (default, RTL), French, English. Web only, mobile-friendly (no native app).
- Parents can read Homes but not post, react or comment.
- At most 2 parents per child (admin setting). Student comments go live; teachers can require approval.
- Schools are real entities with a director who manages that school's teachers.
- A teacher can teach several subjects and grades.
- Free at launch; a paid plan may come later (the design leaves room for per-school plans).
- Data does not need to be hosted in Tunisia. Expected year-one scale: about 10 schools.
