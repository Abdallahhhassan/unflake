/**
 * SHA-256 (FIPS 180-4) over the UTF-8 bytes of a string.
 *
 * Core may not use `node:crypto` or Web Crypto (no I/O or platform APIs, see AGENTS.md), and
 * Web Crypto's digest is async anyway. Identity hashing needs a synchronous, deterministic hash
 * that gives the same answer in Node, Workers and browsers, so it lives here. The tests check
 * it against the FIPS example vectors and, property by property, against `node:crypto`.
 *
 * Used for test identity, not for security.
 */

// First 32 bits of the fractional parts of the cube roots of the first 64 primes.
const K: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

type State = [number, number, number, number, number, number, number, number];

// First 32 bits of the fractional parts of the square roots of the first 8 primes.
const INITIAL_STATE: Readonly<State> = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const REPLACEMENT_CHARACTER = 0xfffd;

/**
 * Encodes a string as UTF-8, replacing unpaired surrogates with U+FFFD exactly as
 * `TextEncoder` and Node's `Buffer` do. (Both are platform APIs core may not use.)
 */
function utf8Encode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      // A high surrogate. `charCodeAt` past the end is NaN, which fails both comparisons.
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        code = REPLACEMENT_CHARACTER;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = REPLACEMENT_CHARACTER;
    }

    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/** Returns the SHA-256 digest of `text`'s UTF-8 bytes as 64 lowercase hex characters. */
export function sha256Hex(text: string): string {
  const message = utf8Encode(text);

  // Padding: a 1 bit, zeros, then the message length in bits as a 64-bit big-endian integer,
  // filling the input out to a multiple of 64 bytes.
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(message);
  padded[message.length] = 0x80;
  const input = new DataView(padded.buffer);
  const bitLength = message.length * 8;
  input.setUint32(paddedLength - 8, Math.floor(bitLength / 2 ** 32));
  input.setUint32(paddedLength - 4, bitLength >>> 0);

  // The message schedule lives in a DataView so every read is a plain `number`.
  const schedule = new DataView(new ArrayBuffer(64 * 4));
  const w = (t: number): number => schedule.getUint32(t * 4);

  let state: State = [...INITIAL_STATE];
  for (let block = 0; block < paddedLength; block += 64) {
    let [a, b, c, d, e, f, g, h] = state;

    for (const [t, k] of K.entries()) {
      if (t < 16) {
        schedule.setUint32(t * 4, input.getUint32(block + t * 4));
      } else {
        const s0 = rotr(w(t - 15), 7) ^ rotr(w(t - 15), 18) ^ (w(t - 15) >>> 3);
        const s1 = rotr(w(t - 2), 17) ^ rotr(w(t - 2), 19) ^ (w(t - 2) >>> 10);
        schedule.setUint32(t * 4, (w(t - 16) + s0 + w(t - 7) + s1) >>> 0);
      }

      const sigma1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temp1 = (h + sigma1 + choice + k + w(t)) >>> 0;
      const sigma0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sigma0 + majority) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    state = [
      (state[0] + a) >>> 0,
      (state[1] + b) >>> 0,
      (state[2] + c) >>> 0,
      (state[3] + d) >>> 0,
      (state[4] + e) >>> 0,
      (state[5] + f) >>> 0,
      (state[6] + g) >>> 0,
      (state[7] + h) >>> 0,
    ];
  }

  return state.map((word) => word.toString(16).padStart(8, "0")).join("");
}
