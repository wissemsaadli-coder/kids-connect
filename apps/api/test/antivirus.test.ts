import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ClamdScanner, setScanner, type Scanner } from '../src/lib/antivirus.js';
import { envSchema } from '../src/config/env.js';
import { TeacherDocumentModel } from '../src/models/teacherDocument.model.js';
import {
  api,
  createSchool,
  createUser,
  loginAs,
  memoryFiles,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);
afterEach(() => setScanner(undefined));

/** The standard harmless test file that every antivirus reports. */
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');

/** A tiny clamd stand-in: reads one INSTREAM upload and answers like clamd. */
function fakeClamd(answer: (data: Buffer) => string | undefined) {
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      expect(buf.subarray(0, cmd.length).toString()).toBe(cmd);
      // Walk the length-prefixed chunks until the zero-length end marker.
      const chunks: Buffer[] = [];
      let at = cmd.length;
      while (at + 4 <= buf.length) {
        const n = buf.readUInt32BE(at);
        if (n === 0) {
          const reply = answer(Buffer.concat(chunks));
          if (reply === undefined) return; // never answer: timeout test
          socket.end(`${reply}\0`);
          return;
        }
        if (at + 4 + n > buf.length) return;
        chunks.push(buf.subarray(at + 4, at + 4 + n));
        at += 4 + n;
      }
    });
  });
  return new Promise<{ port: number; close: () => void }>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: (server.address() as net.AddressInfo).port,
        close: () => server.close(),
      }),
    ),
  );
}

describe('clamd client', () => {
  it('streams the file in chunks and reads clean and infected answers', async () => {
    const seen: number[] = [];
    const clamd = await fakeClamd((data) => {
      seen.push(data.length);
      return data.includes(Buffer.from('EICAR')) ? 'stream: Eicar-Signature FOUND' : 'stream: OK';
    });
    const scanner = new ClamdScanner('127.0.0.1', clamd.port);
    const big = Buffer.alloc(200 * 1024, 7); // several 64 KB chunks
    expect(await scanner.scan(big)).toEqual({ clean: true });
    expect(await scanner.scan(Buffer.from(EICAR))).toEqual({
      clean: false,
      signature: 'Eicar-Signature',
    });
    expect(seen).toEqual([big.length, EICAR.length]);
    clamd.close();
  });

  it('fails when clamd errors, times out or is not there', async () => {
    const clamd = await fakeClamd((data) =>
      data.length > 10 ? 'INSTREAM size limit exceeded. ERROR' : undefined,
    );
    await expect(new ClamdScanner('127.0.0.1', clamd.port).scan(Buffer.alloc(20))).rejects.toThrow(
      /size limit/,
    );
    await expect(
      new ClamdScanner('127.0.0.1', clamd.port, 300).scan(Buffer.alloc(5)),
    ).rejects.toThrow(/timed out/);
    clamd.close();
    await expect(new ClamdScanner('127.0.0.1', 1).scan(Buffer.alloc(5))).rejects.toThrow();
  });

  // Runs against a real ClamAV when one is available (CLAMAV_TEST_URL=tcp://127.0.0.1:3310).
  it.runIf(process.env.CLAMAV_TEST_URL)('is understood by a real clamd', async () => {
    const url = new URL(process.env.CLAMAV_TEST_URL!);
    const scanner = new ClamdScanner(url.hostname, Number(url.port));
    expect(await scanner.scan(PDF)).toEqual({ clean: true });
    const found = await scanner.scan(Buffer.from(EICAR));
    expect(found.clean).toBe(false);
  });
});

describe('uploads', () => {
  async function teacherAuth() {
    const school = await createSchool();
    const teacher = await createUser('teacher', {
      status: 'pending',
      teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'draft' },
    });
    const { token } = await loginAs(teacher.email!);
    return { Authorization: `Bearer ${token}` };
  }
  const upload = (auth: Record<string, string>, file: Buffer) =>
    api()
      .post('/api/v1/teacher-application/documents')
      .set(auth)
      .field('type', 'diploma')
      .attach('file', file, 'diploma.pdf');

  it('refuses infected files and stores nothing', async () => {
    const auth = await teacherAuth();
    const scanned: number[] = [];
    const fake: Scanner = {
      async scan(b) {
        scanned.push(b.length);
        return b.includes(Buffer.from('EICAR'))
          ? { clean: false, signature: 'Eicar-Signature' }
          : { clean: true };
      },
    };
    setScanner(fake);
    const before = memoryFiles.size;
    const bad = await upload(auth, Buffer.concat([PDF, Buffer.from(EICAR)]));
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('FILE_INFECTED');
    expect(memoryFiles.size).toBe(before);
    expect(await TeacherDocumentModel.countDocuments()).toBe(0);

    const ok = await upload(auth, PDF);
    expect(ok.status).toBe(201);
    expect(scanned).toHaveLength(2);
  });

  it('refuses uploads while the scanner is down', async () => {
    const auth = await teacherAuth();
    setScanner({
      scan: () => Promise.reject(new Error('connection refused')),
    });
    const res = await upload(auth, PDF);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SCAN_UNAVAILABLE');
  });
});

describe('configuration', () => {
  const prod = {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb://db/kc',
    JWT_ACCESS_SECRET: 'a-real-production-secret-of-enough-length-1234',
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    CORS_ORIGINS: 'https://kids-connect.tn',
  };
  it('needs a virus scanner in production unless turned off on purpose', () => {
    expect(envSchema.safeParse(prod).success).toBe(false);
    expect(envSchema.safeParse({ ...prod, CLAMAV_URL: 'tcp://clamav:3310' }).success).toBe(true);
    expect(envSchema.safeParse({ ...prod, CLAMAV_DISABLED: 'true' }).success).toBe(true);
    expect(envSchema.safeParse({ ...prod, CLAMAV_URL: 'http://evil/x' }).success).toBe(false);
  });
});
