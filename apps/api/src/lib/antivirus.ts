import { createHash } from 'node:crypto';
import net from 'node:net';
import { env } from '../config/env.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';

/**
 * Virus scanning of uploads with ClamAV (clamd), over its INSTREAM command:
 * the file is sent in chunks over TCP and never written to disk first.
 * Without CLAMAV_URL (development and tests) files are not scanned.
 */
export type ScanResult = { clean: true } | { clean: false; signature: string };
export interface Scanner {
  scan(buffer: Buffer): Promise<ScanResult>;
}

const CHUNK = 64 * 1024;
const TIMEOUT_MS = 60_000;

export class ClamdScanner implements Scanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {}

  scan(buffer: Buffer): Promise<ScanResult> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: this.host, port: this.port });
      const replies: Buffer[] = [];
      let settled = false;
      const done = (err?: Error, result?: ScanResult) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (err) reject(err);
        else resolve(result!);
      };
      socket.setTimeout(this.timeoutMs, () => done(new Error('clamd timed out')));
      socket.on('error', (err) => done(err));
      socket.on('data', (d) => replies.push(d));
      socket.on('end', () => {
        // Replies look like "stream: OK" or "stream: Eicar-Signature FOUND" (NUL-terminated).
        const reply = Buffer.concat(replies).toString('utf8').replace(/\0/g, '').trim();
        if (/^stream: OK$/.test(reply)) return done(undefined, { clean: true });
        const found = /^stream: (.+) FOUND$/.exec(reply);
        if (found) return done(undefined, { clean: false, signature: found[1]! });
        done(new Error(`clamd: ${reply.slice(0, 200) || 'no reply'}`));
      });
      socket.on('connect', () => {
        socket.write('zINSTREAM\0');
        for (let i = 0; i < buffer.length; i += CHUNK) {
          const part = buffer.subarray(i, i + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          socket.write(size);
          socket.write(part);
        }
        socket.end(Buffer.alloc(4)); // zero length: end of stream
      });
    });
  }
}

let scanner: Scanner | undefined | null = null;

function fromEnv(): Scanner | undefined {
  if (!env.CLAMAV_URL) return undefined;
  const url = new URL(env.CLAMAV_URL);
  return new ClamdScanner(url.hostname, Number(url.port || 3310));
}

/** Tests swap in a fake scanner (or undefined for none). */
export function setScanner(s: Scanner | undefined) {
  scanner = s;
}

function getScanner() {
  if (scanner === null) scanner = fromEnv();
  return scanner;
}

/**
 * Refuses an infected file (FILE_INFECTED). If the scanner is configured but
 * cannot answer, the upload is refused too (SCAN_UNAVAILABLE): an unchecked
 * file is never stored.
 */
export async function assertClean(buffer: Buffer, folder: string) {
  const s = getScanner();
  if (!s) return;
  let result: ScanResult;
  try {
    result = await s.scan(buffer);
  } catch (err) {
    logger.error({ err, folder }, 'virus scan failed: upload refused');
    throw new AppError('SCAN_UNAVAILABLE', 'Files cannot be checked right now, try again later');
  }
  if (!result.clean) {
    logger.warn(
      {
        folder,
        signature: result.signature,
        sha256: createHash('sha256').update(buffer).digest('hex'),
      },
      'infected upload refused',
    );
    throw new AppError('FILE_INFECTED', 'This file contains a virus and was refused');
  }
}
