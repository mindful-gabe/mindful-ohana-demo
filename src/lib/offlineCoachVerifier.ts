import type { OfflineCoachVerifier } from '../api/contract';

const rotate = (word: number, bits: number) => (word << bits) | (word >>> (32 - bits));

function quarterRound(words: Uint32Array, a: number, b: number, c: number, d: number) {
  words[b] ^= rotate(words[a] + words[d], 7);
  words[c] ^= rotate(words[b] + words[a], 9);
  words[d] ^= rotate(words[c] + words[b], 13);
  words[a] ^= rotate(words[d] + words[c], 18);
}

function salsa208(block: Uint32Array, words: Uint32Array) {
  words.set(block);
  for (let round = 0; round < 4; round++) {
    quarterRound(words, 0, 4, 8, 12);
    quarterRound(words, 5, 9, 13, 1);
    quarterRound(words, 10, 14, 2, 6);
    quarterRound(words, 15, 3, 7, 11);
    quarterRound(words, 0, 1, 2, 3);
    quarterRound(words, 5, 6, 7, 4);
    quarterRound(words, 10, 11, 8, 9);
    quarterRound(words, 15, 12, 13, 14);
  }
  for (let i = 0; i < 16; i++) block[i] += words[i];
}

function romix(input: Uint32Array<ArrayBuffer>, N: number, r: number, table: Uint32Array) {
  const width = input.length;
  const block = new Uint32Array(16);
  const words = new Uint32Array(16);
  let current = input;
  let next = new Uint32Array(width);
  for (let step = 0; step < 2 * N; step++) {
    if (step < N) {
      table.set(current, step * width);
    } else {
      const offset = (current[width - 16] & (N - 1)) * width;
      for (let i = 0; i < width; i++) current[i] ^= table[offset + i];
    }
    for (let i = 0; i < 16; i++) block[i] = current[width - 16 + i];
    for (let i = 0; i < 2 * r; i++) {
      for (let j = 0; j < 16; j++) block[j] ^= current[i * 16 + j];
      salsa208(block, words);
      const output = (i % 2 === 0 ? i / 2 : r + (i - 1) / 2) * 16;
      next.set(block, output);
    }
    const previous = current;
    current = next;
    next = previous;
  }
}

// RFC 7914. Web Crypto handles PBKDF2 and HMAC. ROMix runs in the verifier worker.
async function scrypt(pin: string, salt: Uint8Array<ArrayBuffer>, { N, r, p, length }: OfflineCoachVerifier) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const derive = (salt: BufferSource, bytes: number) =>
    crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 1, salt }, key, bytes * 8);
  // Supported browsers run on little-endian systems, as required by the scrypt block format.
  const blocks = new Uint32Array(await derive(salt, p * r * 128));
  const width = r * 32;
  const table = new Uint32Array(N * width);
  for (let i = 0; i < p; i++) romix(blocks.subarray(i * width, (i + 1) * width), N, r, table);
  return derive(blocks, length);
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
}

export async function verifyOfflineCoach(pin: string, copy: OfflineCoachVerifier): Promise<boolean> {
  if (!/^\d{4}$/.test(pin)) return false;
  const { N, r, p, length } = copy;
  if (!Number.isInteger(N) || N < 1 << 14 || N > 1 << 17 || (N & (N - 1)) !== 0 ||
      !Number.isInteger(r) || r < 1 || !Number.isInteger(p) || p < 1 || p > 4 ||
      N * r * 128 > 96 * 1024 * 1024 || !Number.isInteger(length) || length < 30 || length > 64) {
    throw new Error('Unsupported offline verifier');
  }
  const digest = await scrypt(pin, decode(copy.salt), copy);
  const key = await crypto.subtle.importKey('raw', decode(copy.deviceSalt), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, decode(copy.verifier), digest);
}
