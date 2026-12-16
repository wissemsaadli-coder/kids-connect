import nodemailer, { type Transporter } from 'nodemailer';
import type { Language } from '@kc/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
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

let transporter: Transporter | undefined;
function getTransporter(): Transporter | undefined {
  if (!env.SMTP_URL) return undefined;
  transporter ??= nodemailer.createTransport(env.SMTP_URL);
  return transporter;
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
  const t = getTransporter();
  if (!t) {
    // Development without SMTP: show the link so flows can be tested locally.
    logger.info({ to, kind, link: vars.link }, 'e-mail (not sent: SMTP_URL not set)');
    return;
  }
  try {
    await t.sendMail({
      from: env.MAIL_FROM,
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
