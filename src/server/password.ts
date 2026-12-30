// Passwords and session tokens. Only hashes are stored: a password's is slow on purpose, a token's needn't be, as a
// token is random and can't be guessed.
const text = new TextEncoder();
/** Each stored hash says how many rounds it took, so this can be raised later without breaking the old ones. */
const ROUNDS = 100_000;

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function slowHash(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', text.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ROUNDS}$${toBase64(salt)}$${toBase64(await slowHash(password, salt, ROUNDS))}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, rounds, salt, hash] = stored.split('$');
  if (!rounds || !salt || !hash) return false;
  const want = fromBase64(hash);
  const got = await slowHash(password, fromBase64(salt), Number(rounds));
  // Every byte is compared, so the time taken says nothing about how close a guess was.
  let differs = want.length ^ got.length;
  for (let i = 0; i < got.length; i++) differs |= got[i]! ^ (want[i] ?? 0);
  return differs === 0;
}

export const newToken = (): string => toBase64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export const tokenHash = async (token: string): Promise<string> => toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(token))));
