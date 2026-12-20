import type { MailSecurity, MailSettingsInput, MailSettingsView } from '@kc/shared';
import { env } from '../config/env.js';
import { decrypt, encrypt } from '../lib/crypto.js';
import { SettingModel } from '../models/setting.model.js';

/**
 * Mail server settings kept in the settings collection under one key. The
 * password is stored encrypted (AES-256-GCM with DATA_ENCRYPTION_KEY) and is
 * never sent back to the browser.
 */
const KEY = 'mail';

interface Stored {
  enabled: boolean;
  host: string;
  port: number;
  security: MailSecurity;
  username: string;
  passwordEnc?: string;
  fromName: string;
  fromAddress: string;
}

export interface MailConfig extends Omit<Stored, 'passwordEnc'> {
  password?: string;
  version: string;
}

const CACHE_MS = 15_000;
let cache: { value: { stored?: Stored; updatedAt?: Date }; at: number } | undefined;

async function load() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const row = await SettingModel.findOne({ key: KEY }).lean<{
    value: Stored;
    updatedAt?: Date;
  }>();
  const value = row ? { stored: row.value, updatedAt: row.updatedAt } : {};
  cache = { value, at: Date.now() };
  return value;
}

export function clearMailSettingsCache() {
  cache = undefined;
}

/**
 * The admin's settings when they are turned on, else undefined (use SMTP_URL).
 * With savedOnly, returns them even when turned off (for a test e-mail).
 */
export async function activeMailConfig(savedOnly = false): Promise<MailConfig | undefined> {
  const { stored, updatedAt } = await load();
  if (!stored || (!stored.enabled && !savedOnly)) return undefined;
  let password: string | undefined;
  if (stored.passwordEnc) {
    try {
      password = decrypt(stored.passwordEnc);
    } catch {
      password = undefined; // Encryption key changed: the admin must enter it again.
    }
  }
  return {
    enabled: stored.enabled,
    host: stored.host,
    port: stored.port,
    security: stored.security,
    username: stored.username,
    fromName: stored.fromName,
    fromAddress: stored.fromAddress,
    password,
    version: String(updatedAt?.getTime() ?? 0),
  };
}

export async function mailSettingsView(): Promise<MailSettingsView> {
  const { stored, updatedAt } = await load();
  const source = stored?.enabled ? 'admin' : env.SMTP_URL ? 'environment' : 'none';
  return {
    enabled: !!stored?.enabled,
    host: stored?.host ?? '',
    port: stored?.port ?? 587,
    security: stored?.security ?? 'starttls',
    username: stored?.username ?? '',
    hasPassword: !!stored?.passwordEnc,
    fromName: stored?.fromName ?? 'Kids Connect',
    fromAddress: stored?.fromAddress ?? '',
    source,
    ...(updatedAt ? { updatedAt: updatedAt.toISOString() } : {}),
  };
}

export async function saveMailSettings(input: MailSettingsInput, actorId: string) {
  const { stored } = await load();
  let passwordEnc = stored?.passwordEnc;
  if (input.password === '') passwordEnc = undefined;
  else if (input.password !== undefined) passwordEnc = encrypt(input.password);
  const value: Stored = {
    enabled: input.enabled,
    host: input.host,
    port: input.port,
    security: input.security,
    username: input.username,
    fromName: input.fromName,
    fromAddress: input.fromAddress,
    ...(passwordEnc ? { passwordEnc } : {}),
  };
  await SettingModel.updateOne(
    { key: KEY },
    { $set: { key: KEY, value, updatedBy: actorId } },
    { upsert: true },
  );
  clearMailSettingsCache();
  return mailSettingsView();
}
