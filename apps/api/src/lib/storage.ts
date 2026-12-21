import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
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

export interface S3Options {
  bucket: string;
  region: string;
  /** Prefix inside the bucket, so one bucket can hold several environments. */
  prefix?: string;
  /** For S3-compatible services other than AWS (MinIO, Scaleway, OVH, R2...). */
  endpoint?: string;
  forcePathStyle?: boolean;
  /** Without these, the AWS default chain is used (an IAM role on ECS or EC2). */
  accessKeyId?: string;
  secretAccessKey?: string;
  /** SSE-KMS key id; without it, objects are encrypted with S3-managed keys (AES-256). */
  kmsKeyId?: string;
}

/**
 * Amazon S3, or any S3-compatible service. The bucket stays private: files are
 * read by the API and streamed to authorised users, never linked directly.
 * Every object is encrypted at rest and written only if the key is new.
 */
export class S3Storage implements PrivateStorage {
  private readonly client: S3Client;

  constructor(
    private readonly opts: S3Options,
    client?: S3Client,
  ) {
    const config: S3ClientConfig = {
      region: opts.region,
      ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
      ...(opts.forcePathStyle ? { forcePathStyle: true } : {}),
      ...(opts.accessKeyId && opts.secretAccessKey
        ? {
            credentials: {
              accessKeyId: opts.accessKeyId,
              secretAccessKey: opts.secretAccessKey,
            },
          }
        : {}),
    };
    this.client = client ?? new S3Client(config);
  }

  private objectKey(key: string) {
    assertKey(key);
    return `${this.opts.prefix ? `${this.opts.prefix.replace(/\/+$/, '')}/` : ''}${key}`;
  }

  async put(buffer: Buffer, mimeType: string, folder: string) {
    const key = `${folder}/${randomUUID()}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.opts.bucket,
        Key: this.objectKey(key),
        Body: buffer,
        ContentType: mimeType,
        // Refuse to overwrite: keys are random, so an existing object means a bug.
        IfNoneMatch: '*',
        ...(this.opts.kmsKeyId
          ? { ServerSideEncryption: 'aws:kms', SSEKMSKeyId: this.opts.kmsKeyId }
          : { ServerSideEncryption: 'AES256' }),
      }),
    );
    return key;
  }

  async get(key: string) {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.opts.bucket, Key: this.objectKey(key) }),
    );
    if (!res.Body) throw new Error('Storage read failed: empty body');
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async remove(key: string) {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: this.objectKey(key) }),
    );
  }
}

function createStorage(): PrivateStorage {
  switch (env.STORAGE_DRIVER) {
    case 'cloudinary':
      return new CloudinaryStorage();
    case 's3':
      return new S3Storage({
        bucket: env.S3_BUCKET!,
        region: env.S3_REGION,
        prefix: env.S3_PREFIX,
        endpoint: env.S3_ENDPOINT,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        kmsKeyId: env.S3_KMS_KEY_ID,
      });
    default:
      return new LocalStorage(path.resolve(env.LOCAL_STORAGE_DIR));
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
  instance ??= createStorage();
  return scanned(instance);
}

/** Tests swap in an in-memory store. */
export function setStorage(s: PrivateStorage) {
  instance = s;
}
