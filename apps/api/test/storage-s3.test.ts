import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { S3Storage } from '../src/lib/storage.js';

describe('S3 storage', () => {
  const s3 = mockClient(S3Client);
  afterEach(() => s3.reset());
  // The mock patches every S3Client; take it off for the real-server test below.
  afterAll(() => s3.restore());

  const storage = (extra: Partial<ConstructorParameters<typeof S3Storage>[0]> = {}) =>
    new S3Storage(
      { bucket: 'kc-files', region: 'eu-west-3', prefix: 'prod', ...extra },
      new S3Client({ region: 'eu-west-3' }),
    );

  it('writes encrypted, never overwrites, and returns a random key', async () => {
    s3.on(PutObjectCommand).resolves({});
    const key = await storage().put(Buffer.from('hello'), 'application/pdf', 'teacher-docs');
    expect(key).toMatch(/^teacher-docs\/[0-9a-f-]{36}$/);
    const input = s3.commandCalls(PutObjectCommand)[0]!.args[0].input;
    expect(input).toMatchObject({
      Bucket: 'kc-files',
      Key: `prod/${key}`,
      ContentType: 'application/pdf',
      IfNoneMatch: '*',
      ServerSideEncryption: 'AES256',
    });
  });

  it('uses the KMS key when one is set', async () => {
    s3.on(PutObjectCommand).resolves({});
    await storage({ kmsKeyId: 'alias/kc' }).put(Buffer.from('x'), 'image/webp', 'images');
    expect(s3.commandCalls(PutObjectCommand)[0]!.args[0].input).toMatchObject({
      ServerSideEncryption: 'aws:kms',
      SSEKMSKeyId: 'alias/kc',
    });
  });

  it('reads and deletes by key, under the prefix', async () => {
    const key = 'images/0b5b6f3e-6a0c-4d0e-9a59-5f0c2a9f4e11';
    const body = { transformToByteArray: async () => new Uint8Array(Buffer.from('data')) };
    s3.on(GetObjectCommand).resolves({ Body: body as never });
    s3.on(DeleteObjectCommand).resolves({});
    expect((await storage().get(key)).toString()).toBe('data');
    await storage().remove(key);
    expect(s3.commandCalls(GetObjectCommand)[0]!.args[0].input.Key).toBe(`prod/${key}`);
    expect(s3.commandCalls(DeleteObjectCommand)[0]!.args[0].input.Key).toBe(`prod/${key}`);
  });

  it('refuses keys it did not make', async () => {
    await expect(storage().get('../../etc/passwd')).rejects.toThrow('Invalid storage key');
    await expect(storage().remove('images/../x')).rejects.toThrow('Invalid storage key');
    expect(s3.calls()).toHaveLength(0);
  });
});

// Runs against a real S3-compatible server when one is available, e.g.
// S3_TEST_URL=http://127.0.0.1:9090 with the adobe/s3mock image.
describe.runIf(process.env.S3_TEST_URL)('S3 storage against a real server', () => {
  it('stores, reads back and deletes a file', async () => {
    const opts = {
      bucket: `kc-test-${Date.now()}`,
      region: 'us-east-1',
      endpoint: process.env.S3_TEST_URL!,
      forcePathStyle: true,
      accessKeyId: 'test',
      secretAccessKey: 'test',
    };
    const client = new S3Client({
      region: opts.region,
      endpoint: opts.endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    await client.send(new CreateBucketCommand({ Bucket: opts.bucket }));
    const store = new S3Storage(opts);
    const key = await store.put(Buffer.from('bonjour'), 'text/plain', 'lessons');
    expect((await store.get(key)).toString()).toBe('bonjour');
    await store.remove(key);
    await expect(store.get(key)).rejects.toThrow();
  });
});
