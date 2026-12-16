import argon2 from 'argon2';

/**
 * Argon2id with OWASP-recommended parameters (19 MiB memory, 2 iterations).
 * Rehashing on login keeps old hashes in line if parameters change.
 */
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (plain: string) => argon2.hash(plain, OPTIONS);

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export const needsRehash = (hash: string) => argon2.needsRehash(hash, OPTIONS);

/** Used when the account does not exist, so response time does not reveal it. */
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummyHash ??= hashPassword('kids-connect-timing-equaliser');
  await verifyPassword(await dummyHash, plain);
}
