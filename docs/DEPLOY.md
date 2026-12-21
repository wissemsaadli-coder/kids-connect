# Deploying Kids Connect

This guide covers going live. Year one is about 10 schools, and one server holds
that comfortably (see `load/README.md`). The data stays in managed services, so
that server can be rebuilt at any time:

- **MongoDB Atlas** holds the database.
- **Amazon S3** holds the files.

## What runs where

| Part               | Recommended (AWS, Paris region `eu-west-3`)      | Elsewhere                         |
| ------------------ | ------------------------------------------------ | --------------------------------- |
| App server         | 1 EC2 `t3.large` (2 vCPU, 8 GB) with Docker      | Any Linux VM with 8 GB and Docker |
| Database           | MongoDB Atlas M10 on AWS `eu-west-3`, backups on | Atlas on any cloud                |
| Files              | S3 bucket, private, versioning on                | Any S3-compatible storage         |
| E-mail             | Amazon SES (SMTP)                                | Any SMTP provider                 |
| HTTPS              | Caddy on the server (automatic certificates)     | Same                              |
| Live notifications | Redis container on the server                    | Same                              |
| Virus scanning     | ClamAV container on the server (about 3 GB RAM)  | Same                              |

`deploy/docker-compose.prod.yml` runs these containers on the server:

- Caddy, for HTTPS.
- The web server.
- Two API instances, so one can restart while the other serves.
- Redis.
- ClamAV.

Later you can grow without changing code. Move the API to ECS Fargate behind an
Application Load Balancer, and Redis to ElastiCache. Every instance shares state
through Redis and MongoDB.

## One-time setup

1. **Domain.** Point an `A` record for the domain (and `www`) at the server's public IP. On
   AWS, give the server an Elastic IP first.
2. **Server.** Ubuntu 24.04. Install Docker. Open only these ports:
   - 22 (SSH), restricted to your IP;
   - 80 and 443 (TCP);
   - 443 (UDP).
3. **Atlas.** Set up the database:
   - Create a cluster in the same region as the server.
   - Create a database user with `readWrite` on `kids_connect`.
   - Allow only the server's IP.
   - Turn on continuous cloud backup.
4. **S3.** Set up file storage:
   - Create a bucket, keeping _Block all public access_ on.
   - Turn on versioning.
   - Add a lifecycle rule that deletes non-current versions after 30 days.
   - On AWS, give the server an IAM role allowing `s3:PutObject`, `s3:GetObject` and
     `s3:DeleteObject` on `arn:aws:s3:::<bucket>/prod/*`, and leave the S3 keys empty in
     `.env`.
5. **E-mail.** Verify the domain in SES (DKIM), ask AWS to leave the SES sandbox, and create SMTP
   credentials. The admin can also enter the mail server in the app (Settings → E-mail sending).
6. **Settings.** Create the settings file:
   - Run `cp deploy/.env.example deploy/.env` and fill in every value. Generate the secrets with
     the commands in the file.
   - Store `DATA_ENCRYPTION_KEY`, `JWT_ACCESS_SECRET` and the backup passphrase in a password
     manager. Without `DATA_ENCRYPTION_KEY`, parent keys cannot be read.
7. **Start.** Run:

   ```sh
   git clone https://github.com/wissemsaadli-coder/kids-connect.git && cd kids-connect
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build
   ```

   The first start takes a few minutes while ClamAV downloads its signatures.

8. **First admin.** Run this once, then sign in and set up two-step sign-in:

   ```sh
   docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env exec \
     -e SEED_ADMIN_EMAIL=you@example.tn -e SEED_ADMIN_PASSWORD='a long passphrase' api node dist/seed.js
   ```

   In production the seed creates only the admin and reference data, never demo accounts.

## Updating

```sh
git pull
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env up -d --build
```

Database migrations run when the API starts. To roll back, check out the previous
commit and run the same command.

## Backups

- **Database:**
  - Atlas continuous backup, with point-in-time restore.
  - An independent, encrypted daily copy made by `deploy/backup.sh`, which writes to S3:

    ```sh
    # crontab -e
    15 2 * * * cd /opt/kids-connect && MONGODB_URI=... BACKUP_PASSPHRASE=... BACKUP_S3_URI=s3://kc-backups/prod/ ./deploy/backup.sh >> /var/log/kc-backup.log 2>&1
    ```

    Put the backups in a different bucket from the files, ideally in another AWS account or
    region, with Object Lock if you can.
- **Files:** S3 versioning keeps deleted or overwritten files for 30 days.
- **Restore:** use `./deploy/restore.sh <file>` (see the comments in the script). CI tests a full
  round trip on every change. Practise a restore on a spare database every term.

## Monitoring

- **Liveness:** `GET /health/live` answers when the process is up.
- **Readiness:** `GET /health/ready` checks MongoDB and Redis and answers 503 if either is down.
  Both endpoints stay inside the server: the web server does not expose them.
- **Uptime check:** point an external monitor at `https://<domain>/` and at a sign-in page.
  On AWS, use CloudWatch Synthetics or Route 53 health checks.
- **Metrics:** `GET /metrics` serves Prometheus format when `METRICS_TOKEN` is set, with
  `Authorization: Bearer <token>`. It includes:
  - request durations by route, with ids removed;
  - background job runs and the time of their last success (`kc_job_last_success_timestamp_seconds`);
  - open live-notification connections;
  - process memory and CPU.

  Scrape it with Grafana Agent, the CloudWatch agent (Prometheus mode) or Datadog.

- **Logs:** JSON lines on standard output, with a request id and no personal data. To send them
  to CloudWatch Logs, set Docker's `awslogs` log driver.
- **Alerts:**
  - API readiness failing for 2 minutes;
  - 5xx answers above 1 % for 5 minutes;
  - p95 latency above 1 s;
  - `deadline_reminders` with no success for 10 minutes;
  - the backup log missing a day;
  - disk above 80 %.

## Before opening to schools

- [ ] Two-step sign-in set up for every admin and director (on by default).
- [ ] ClamAV running (`CLAMAV_URL` set, health green).
- [ ] Backups running, and one restore practised.
- [ ] Alerts above set up and tested.
- [ ] Independent penetration test done and findings fixed (see `docs/SECURITY.md`).
- [ ] Privacy notice and terms reviewed for the client.
- [ ] Arabic school terms checked by a Tunisian teacher.
