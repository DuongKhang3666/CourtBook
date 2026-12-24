import { hash, verify } from '@node-rs/argon2';

/**
 * One of the settings OWASP recommends for Argon2id (the library's default algorithm).
 *
 * Why this one on a server with 512 MB: a hash holds 19 MiB while it runs, and Node runs at most
 * 4 at once (its thread pool), so logins use about 76 MiB at worst and further ones wait. The
 * 46 MiB setting would need 184 MiB.
 */
const ARGON2_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

// "ệ" can be typed as one character or as "e" plus two marks. Both must be the same password.
const normalize = (password: string) => password.normalize('NFKC');

export const hashPassword = (password: string) => hash(normalize(password), ARGON2_OPTIONS);

export const verifyPassword = (passwordHash: string, password: string) =>
  verify(passwordHash, normalize(password));
