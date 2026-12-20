import { z } from 'zod';

/** How the connection to the mail server is protected. */
export const MAIL_SECURITY = ['tls', 'starttls', 'none'] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number];

/** Usual mail submission ports. Other ports are refused so the setting cannot probe other services. */
export const MAIL_PORTS = [25, 465, 587, 1025, 2465, 2525, 2587] as const; // 1025: local test servers (Mailpit)

const hostSchema = z
  .string()
  .trim()
  .max(253)
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i, 'Invalid host');

/**
 * Mail server settings an admin can change in the app. The password is
 * write-only: leave it out to keep the saved one, send "" to remove it.
 */
export const mailSettingsSchema = z
  .object({
    enabled: z.boolean(),
    host: hostSchema,
    port: z
      .number()
      .int()
      .refine((p) => (MAIL_PORTS as readonly number[]).includes(p), 'Unsupported port'),
    security: z.enum(MAIL_SECURITY),
    username: z.string().trim().max(254).default(''),
    password: z.string().max(512).optional(),
    fromName: z
      .string()
      .trim()
      .max(80)
      .regex(/^[^\r\n<>"]*$/, 'Invalid name')
      .default('Kids Connect'),
    fromAddress: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  })
  .strict();
export type MailSettingsInput = z.infer<typeof mailSettingsSchema>;

/** What the API sends back: never the password itself. */
export interface MailSettingsView {
  enabled: boolean;
  host: string;
  port: number;
  security: MailSecurity;
  username: string;
  hasPassword: boolean;
  fromName: string;
  fromAddress: string;
  /** Where e-mail goes now: these settings, the server's SMTP_URL, or nowhere. */
  source: 'admin' | 'environment' | 'none';
  updatedAt?: string;
}
