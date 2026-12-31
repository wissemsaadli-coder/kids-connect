/**
 * Netlify build (see netlify.toml and docs/DEMO.md): builds the web app, then
 * writes the routing and security headers, which need the API's address.
 */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let origin;
try {
  const url = new URL(process.env.VITE_API_ORIGIN?.trim() ?? '');
  if (url.protocol !== 'https:') throw new Error('not https');
  origin = url.origin;
} catch {
  throw new Error(
    'Set VITE_API_ORIGIN in Netlify (Project configuration > Environment variables) to the ' +
      'address of the API on Render, for example https://kids-connect-api.onrender.com',
  );
}

const web = fileURLToPath(new URL('..', import.meta.url));
execSync('npm run build', {
  cwd: web,
  stdio: 'inherit',
  env: { ...process.env, VITE_API_ORIGIN: origin },
});

// Sign-in goes through this site so its cookie is first-party; pages are drawn by the app.
writeFileSync(
  `${web}/dist/_redirects`,
  `/api/v1/auth/*  ${origin}/api/v1/auth/:splat  200!\n/*  /index.html  200\n`,
);

// Same policy as nginx.conf, plus the API's address.
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${origin}`,
  `media-src 'self' blob: ${origin}`,
  "font-src 'self'",
  `connect-src 'self' ${origin}`,
  'frame-src https://www.youtube-nocookie.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
writeFileSync(
  `${web}/dist/_headers`,
  `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(self), geolocation=()
  X-Robots-Tag: noindex
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`,
);
