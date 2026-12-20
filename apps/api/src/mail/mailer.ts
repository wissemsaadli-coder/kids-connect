import nodemailer, { type Transporter } from 'nodemailer';
import type { Language } from '@kc/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { activeMailConfig, type MailConfig } from '../services/mailSettings.service.js';
import { renderEmail, type EmailKind, type EmailVars } from './templates.js';

export interface SentEmail {
  to: string;
  kind: EmailKind;
  subject: string;
  text: string;
  html: string;
  link?: string | undefined;
}

/** In tests, e-mails are kept here instead of being sent. */
export const testOutbox: SentEmail[] = [];

type From = string | { name: string; address: string };
let current: { version: string; transporter: Transporter; from: From } | undefined;

/** Builds a transport from the admin's settings, or from SMTP_URL, or none. */
async function getTransport(): Promise<{ transporter: Transporter; from: From } | undefined> {
  const cfg = await activeMailConfig();
  const version = cfg ? `admin:${cfg.version}` : env.SMTP_URL ? 'env' : 'none';
  if (current?.version === version) return current;
  current?.transporter.close();
  current = undefined;
  if (cfg) {
    current = {
      version,
      transporter: createSmtpTransport(cfg),
      from: { name: cfg.fromName, address: cfg.fromAddress },
    };
  } else if (env.SMTP_URL) {
    current = {
      version,
      transporter: nodemailer.createTransport(env.SMTP_URL),
      from: env.MAIL_FROM,
    };
  }
  return current;
}

export function createSmtpTransport(cfg: Omit<MailConfig, 'version'>) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.security === 'tls',
    requireTLS: cfg.security === 'starttls',
    ignoreTLS: cfg.security === 'none',
    ...(cfg.username ? { auth: { user: cfg.username, pass: cfg.password ?? '' } } : {}),
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

/**
 * Sends a transactional e-mail. Failures are logged and never thrown, so a
 * mail outage cannot be used to learn whether an account exists and never
 * breaks the request that triggered it.
 */
export async function sendEmail(to: string, kind: EmailKind, lang: Language, vars: EmailVars) {
  const rendered = renderEmail(kind, lang, vars);
  const mail: SentEmail = { to, kind, ...rendered, link: vars.link };
  if (env.NODE_ENV === 'test') {
    testOutbox.push(mail);
    return;
  }
  const t = await getTransport().catch((err: unknown) => {
    logger.error({ err }, 'mail settings could not be read');
    return undefined;
  });
  if (!t) {
    if (env.NODE_ENV === 'production') {
      // Never write links (they hold tokens) to production logs.
      logger.error({ kind }, 'e-mail not sent: no mail server is configured');
    } else {
      // Development without SMTP: show the link so flows can be tested locally.
      logger.info({ to, kind, link: vars.link }, 'e-mail (not sent: no mail server configured)');
    }
    return;
  }
  try {
    await t.transporter.sendMail({
      from: t.from,
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  } catch (err) {
    logger.error({ err, kind }, 'e-mail send failed');
  }
}

export function appLink(path: string, token?: string) {
  const url = new URL(path, env.APP_URL);
  // Tokens go in the fragment so they never reach server or proxy logs.
  if (token) url.hash = `token=${token}`;
  return url.toString();
}
