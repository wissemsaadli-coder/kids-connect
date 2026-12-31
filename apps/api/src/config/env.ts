import { z } from 'zod';

const durationRegex = /^\d+(s|m|h|d)$/;

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z.string().min(1),
    REDIS_URL: z.string().optional(),
    /** Bearer token for GET /metrics (Prometheus). Without it, /metrics is off. */
    METRICS_TOKEN: z.string().min(32, 'METRICS_TOKEN must be at least 32 characters').optional(),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:5173')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    ACCESS_TOKEN_TTL: z.string().regex(durationRegex).default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    /**
     * Per-IP limits. A whole school usually shares one public IP, so these
     * must cover every pupil of the biggest school at once (see load/README.md).
     */
    RATE_LIMIT_API_PER_MINUTE: z.coerce.number().int().min(100).max(100_000).default(3000),
    RATE_LIMIT_SIGNIN_PER_15_MIN: z.coerce.number().int().min(50).max(10_000).default(600),
    /**
     * 32 random bytes, base64. Encrypts data that must be shown again, such
     * as parent linking keys. Required in production; derived from
     * JWT_ACCESS_SECRET in development and tests.
     */
    DATA_ENCRYPTION_KEY: z
      .string()
      .optional()
      .refine((v) => !v || Buffer.from(v, 'base64').length === 32, {
        message: 'DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded',
      }),
    /** Public URL of the web app, used in links sent by e-mail. */
    APP_URL: z.url().default('http://localhost:5173'),
    /** smtp(s)://user:pass@host:port. Without it, e-mails are written to the log (dev only). */
    SMTP_URL: z.string().optional(),
    MAIL_FROM: z.string().default('Kids Connect <no-reply@kids-connect.tn>'),
    /** Where private files (teacher documents) are kept. */
    STORAGE_DRIVER: z.enum(['local', 'cloudinary', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().default('./storage'),
    /** cloudinary://api_key:api_secret@cloud_name */
    CLOUDINARY_URL: z.string().optional(),
    /** Amazon S3 or an S3-compatible service (STORAGE_DRIVER=s3). The bucket must be private. */
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default('eu-west-3'),
    S3_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]+(\/[a-z0-9-]+)*\/?$/, 'S3_PREFIX: lowercase letters, digits, - and /')
      .optional(),
    /** Only for S3-compatible services that are not AWS, e.g. https://s3.fr-par.scw.cloud */
    S3_ENDPOINT: z.url().optional(),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Leave empty on AWS to use the server's IAM role. */
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_KMS_KEY_ID: z.string().optional(),
    /** clamd address for virus scanning of uploads, e.g. tcp://clamav:3310. */
    CLAMAV_URL: z
      .string()
      .regex(/^tcp:\/\/[\w.-]+(:\d{1,5})?$/, 'CLAMAV_URL must look like tcp://host:3310')
      .optional(),
    /** Production needs CLAMAV_URL unless this says, on purpose, that uploads go unscanned. */
    CLAMAV_DISABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /**
     * Public demo (see docs/DEMO.md): fictional data and shared accounts, wiped and
     * filled again at every start. Never turn it on for a real platform.
     */
    DEMO_MODE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Lets a web app on another site (Netlify + Render) show signed pictures and videos. */
    CROSS_SITE_MEDIA: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE_DRIVER === 'cloudinary' && !env.CLOUDINARY_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['CLOUDINARY_URL'],
        message: 'Required when STORAGE_DRIVER=cloudinary',
      });
    }
    if (env.STORAGE_DRIVER === 's3' && !env.S3_BUCKET) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_BUCKET'],
        message: 'Required when STORAGE_DRIVER=s3',
      });
    }
    if (!env.S3_ACCESS_KEY_ID !== !env.S3_SECRET_ACCESS_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_SECRET_ACCESS_KEY'],
        message: 'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY go together',
      });
    }
    if (env.NODE_ENV === 'production') {
      // Parent keys must not be protected by a key derived from the JWT secret in production.
      if (!env.DATA_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['DATA_ENCRYPTION_KEY'],
          message: 'Required in production',
        });
      }
      if (!env.CLAMAV_URL && !env.CLAMAV_DISABLED) {
        ctx.addIssue({
          code: 'custom',
          path: ['CLAMAV_URL'],
          message: 'Required in production to scan uploads (or set CLAMAV_DISABLED=true)',
        });
      }
      // SMTP_URL is optional: the mail server can also be set by an admin in the app.
      // Without either, e-mails are not sent and links are never logged in production.
      if (/change-me/i.test(env.JWT_ACCESS_SECRET)) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_ACCESS_SECRET'],
          message: 'Set a real secret in production',
        });
      }
      if (
        env.CORS_ORIGINS.some(
          (o) => o === '*' || (o.startsWith('http://') && !/^http:\/\/localhost(:\d+)?$/.test(o)),
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'Production origins must be explicit and https (http only for localhost)',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // Fail fast: a misconfigured server must never start.
    console.error('Invalid environment configuration:', z.prettifyError(parsed.error));
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
