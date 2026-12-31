# Free online demo

A public demo to present Kids Connect, with fictional data and shared accounts. It costs nothing:

| Part     | Where                      | Free plan limits that matter                                               |
| -------- | -------------------------- | -------------------------------------------------------------------------- |
| Web app  | Netlify (`netlify.toml`)   | 300 credits a month: 15 per deploy, 20 per GB sent                         |
| API      | Render (`render.yaml`)     | Sleeps after 15 quiet minutes, then needs about a minute to wake; no SMTP  |
| Database | MongoDB Atlas free cluster | 0.5 GB, 100 operations a second, paused after 30 days without a connection |

This is **not** the production setup. For real schools, follow [DEPLOY.md](DEPLOY.md).

## Set it up

Do the steps in this order. Sign in to each service with GitHub or an e-mail address.

### 1. Database (MongoDB Atlas)

1. On <https://cloud.mongodb.com>, create a **Free** cluster, in Frankfurt if it is offered.
2. **Database Access**: add a user with a generated password made of letters and digits.
3. **Network Access**: add `0.0.0.0/0`, because Render's free servers have no fixed address. The
   password is what protects the database, and it holds fictional data only.
4. **Connect > Drivers**: copy the connection string. Put your password in it, and the database name
   `kids_connect_demo` before the `?`:

   `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/kids_connect_demo?retryWrites=true&w=majority`

Use a database made for the demo only. The API empties it at every start, and refuses to start on a
database that already had accounts.

### 2. API (Render)

1. Pick the name of your Netlify site now, for example `kids-connect-demo`. Its address will be
   `https://kids-connect-demo.netlify.app`.
2. On <https://dashboard.render.com>: **New > Blueprint**, then choose this repository.
3. Fill in the two values it asks for:
   - `MONGODB_URI`: the connection string from step 1.
   - `CORS_ORIGINS`: the Netlify address, with `https://` and no `/` at the end.
4. Wait for the service to be **Live**, then copy its address, for example
   `https://kids-connect-api.onrender.com`. Opening `/health/ready` on it must show `"ready"`.

### 3. Web app (Netlify)

1. On <https://app.netlify.com>: **Add new project > Import an existing project**, then choose this
   repository. The build settings are read from `netlify.toml`: leave them as they are.
2. Set the site name you picked in step 2.
3. Add the environment variable `VITE_API_ORIGIN` with the Render address, then deploy.

Open the Netlify address and press **Try the demo**.

If the name was taken and you chose another one, change `CORS_ORIGINS` on Render
(**Environment**) to the real address. Until then the sign-in page keeps saying that the server is
waking up.

If Netlify blocks the build with "unrecognized Git contributor" (its free plan builds private
repositories only for their owner), deploy from your own computer instead:

```bash
npm ci
npx netlify-cli login
npx netlify-cli link
npx netlify-cli deploy --build --prod
```

## Before a presentation

- Open the site two minutes early, so the server is awake. It stays awake while the page is in view.
- Do not merge a pull request during the presentation: a new deploy starts the demo again.
- To put everything back as new: **Manual Deploy > Restart service** on Render.

## How the demo differs

`DEMO_MODE=true` on the API and `VITE_DEMO_MODE=true` in the web build turn it on. Both are off
everywhere else. The accounts are in `packages/shared/src/demo.ts`, and the data is in
`apps/api/src/services/demo.service.ts` and `demo.content.ts`.

- **Fresh data at every start.** Everything visitors change or upload is deleted when the server
  starts again, which also happens after it slept. Visitors stay signed in.
- **Shared accounts cannot be broken.** These are switched off: sign-up, password and two-step
  changes, "log out everywhere", platform and mail settings, and any change to a sign-in account
  itself (suspend, delete, reset, remove from a class).
- **No forced two-step sign-in, no lockout, no e-mail, no virus scan.** Directors and admins sign in
  with the password alone. Until the next start, visitors see what other visitors post or upload, so
  share the link with people you trust.
- **Two sites, one session.** Browsers drop cookies from another site, so `/api/v1/auth` goes through
  Netlify, which forwards it to Render. Every other request goes straight to Render with the
  short-lived access token, because Netlify stops forwarded requests after 26 seconds.

To try it on your computer, use an empty database: set `DEMO_MODE=true` and a new database name in
`apps/api/.env`, then run `npm run dev` with `VITE_DEMO_MODE=true` in `apps/web/.env.local`.
