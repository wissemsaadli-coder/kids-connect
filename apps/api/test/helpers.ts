import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Role } from '@kc/shared';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/lib/password.js';
import { SchoolModel } from '../src/models/school.model.js';
import { UserModel } from '../src/models/user.model.js';
import { ensureReferenceData } from '../src/services/reference.service.js';
import { clearSettingsCache } from '../src/services/settings.service.js';
import { SettingModel } from '../src/models/setting.model.js';
import { setStorage, type PrivateStorage } from '../src/lib/storage.js';
import { testOutbox } from '../src/mail/mailer.js';

/** In-memory private storage for tests. */
export const memoryFiles = new Map<string, Buffer>();
const memoryStorage: PrivateStorage = {
  async put(buffer, _mime, folder) {
    const key = `${folder}/${randomUUID()}`;
    memoryFiles.set(key, buffer);
    return key;
  },
  async get(key) {
    const b = memoryFiles.get(key);
    if (!b) throw new Error('missing');
    return b;
  },
  async remove(key) {
    memoryFiles.delete(key);
  },
};
setStorage(memoryStorage);

/** Last e-mail sent to an address, and the token in its link. */
export function lastEmail(to: string, kind?: string) {
  const mail = [...testOutbox].reverse().find((m) => m.to === to && (!kind || m.kind === kind));
  if (!mail) throw new Error(`no e-mail to ${to}`);
  const token = mail.link?.split('#token=')[1];
  return { ...mail, token };
}

export const PASSWORD = 'Correct-Horse-42';

/** Each test file gets its own database so files can run in parallel. */
export async function setupDb() {
  const base = process.env.MONGODB_URI!;
  const url = new URL(base);
  url.pathname = `/kc_test_${randomUUID().slice(0, 8)}`;
  await mongoose.connect(url.toString());
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  await ensureReferenceData();
  // Most tests sign in as admins and directors directly; two-factor.test.ts turns this back on.
  await SettingModel.create({ key: 'twoFactorRequired', value: false });
  clearSettingsCache();
}

export async function teardownDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

export const app = createApp();
export const api = () => request(app);

let counter = 0;
export async function createSchool(overrides: Record<string, unknown> = {}) {
  counter += 1;
  return SchoolModel.create({
    name: `School ${counter}`,
    type: 'public',
    governorate: 'TUN',
    delegation: 'Bab Bhar',
    ...overrides,
  });
}

export async function createUser(role: Role, overrides: Record<string, unknown> = {}) {
  counter += 1;
  const isStudent = role === 'student';
  return UserModel.create({
    role,
    status: 'active',
    firstName: 'Test',
    lastName: role,
    ...(isStudent ? { username: `student${counter}` } : { email: `${role}${counter}@example.tn` }),
    passwordHash: await hashPassword(PASSWORD),
    ...(isStudent ? {} : { emailVerifiedAt: new Date() }),
    ...overrides,
  });
}

export async function loginAs(identifier: string, password = PASSWORD) {
  const res = await api().post('/api/v1/auth/login').send({ identifier, password });
  if (res.status !== 200)
    throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookie = res.headers['set-cookie'] as unknown as string[];
  return { token: res.body.accessToken as string, cookie, user: res.body.user };
}

export function refreshCookieValue(cookies: string[]): string {
  const c = cookies.find((x) => x.startsWith('kc_rt='));
  return c!.split(';')[0]!;
}
