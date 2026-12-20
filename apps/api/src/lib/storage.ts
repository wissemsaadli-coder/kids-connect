import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import { assertClean } from './antivirus.js';

/**
 * Private file storage. Keys are generated here (random UUIDs), never taken
 * from user input, so a client cannot choose or traverse a path.
 */
export interface PrivateStorage {
  put(buffer: Buffer, mimeType: string, folder: string): Promise<string>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const KEY_RE = /^[a-z-]+\/[0-9a-f-]{36}$/;

function assertKey(key: string) {
  if (!KEY_RE.test(key)) throw new Error('Invalid storage key');
}

export class LocalStorage implements PrivateStorage {
  constructor(private readonly root: string) {}

  private file(key: string) {
    assertKey(key);
    return path.join(this.root, key);
  }

  async put(buffer: Buffer, _mime: string, folder: string) {
    const key = `${folder}/${randomUUID()}`;
    assertKey(key);
    await mkdir(path.join(this.root, folder), { recursive: true, mode: 0o700 });
    await writeFile(this.file(key), buffer, { mode: 0o600, flag: 'wx' });
    return key;
  }

  async get(key: string) {
    return readFile(this.file(key));
  }

  async remove(key: string) {
    await rm(this.file(key), { force: true });
  }
}

/**
 * Cloudinary "authenticated" delivery: files have no public URL. The API
 * fetches them with a short-lived signed URL and streams them to authorised
 * users, so the signed URL never leaves the server.
 */
class CloudinaryStorage implements PrivateStorage {
  constructor() {
    // The SDK reads CLOUDINARY_URL from the environment.
    cloudinary.config({ secure: true });
  }

  put(buffer: Buffer, _mime: string, folder: string) {
    const publicId = randomUUID();
    return new Promise<string>((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            resource_type: 'raw',
            type: 'authenticated',
            folder: `kids-connect/${folder}`,
            public_id: publicId,
            overwrite: false,
          },
          (err) => (err ? reject(err) : resolve(`${folder}/${publicId}`)),
        )
        .end(buffer);
    });
  }

  async get(key: string) {
    assertKey(key);
    const url = cloudinary.utils.private_download_url(`kids-connect/${key}`, '', {
      resource_type: 'raw',
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + 60,
    });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Storage read failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  async remove(key: string) {
    assertKey(key);
    await cloudinary.uploader.destroy(`kids-connect/${key}`, {
      resource_type: 'raw',
      type: 'authenticated',
      invalidate: true,
    });
  }
}

let instance: PrivateStorage | undefined;

/** Every file is checked for viruses before it is stored, whatever the backend. */
const scanned = (inner: PrivateStorage): PrivateStorage => ({
  async put(buffer, mime, folder) {
    await assertClean(buffer, folder);
    return inner.put(buffer, mime, folder);
  },
  get: (key) => inner.get(key),
  remove: (key) => inner.remove(key),
});

export function getStorage(): PrivateStorage {
  instance ??=
    env.STORAGE_DRIVER === 'cloudinary'
      ? new CloudinaryStorage()
      : new LocalStorage(path.resolve(env.LOCAL_STORAGE_DIR));
  return scanned(instance);
}

/** Tests swap in an in-memory store. */
export function setStorage(s: PrivateStorage) {
  instance = s;
}
