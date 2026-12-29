// Browser cryptography built only on the Web Crypto API. Nothing here touches the network.

export const PBKDF2_ITERATIONS = 600_000
const MAGIC = new TextEncoder().encode('OMNI1')
const encoder = new TextEncoder()
const decoder = new TextDecoder()

type Bytes = Uint8Array<ArrayBuffer>
export const utf8 = (text: string) => encoder.encode(text) as Bytes
export const random = (length: number) => crypto.getRandomValues(new Uint8Array(length))
export const toHex = (data: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(data), (byte) => byte.toString(16).padStart(2, '0')).join('')

export function toBase64(data: ArrayBuffer | Uint8Array) {
  const bytes = new Uint8Array(data)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
export function fromBase64(text: string): Bytes {
  const binary = atob(text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.length }
  return out
}

async function passwordKey(passphrase: string, salt: Bytes) {
  const material = await crypto.subtle.importKey('raw', utf8(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

// Envelope: "OMNI1" | 16-byte salt | 12-byte IV | AES-256-GCM ciphertext and tag.
export async function encryptBytes(data: Bytes, passphrase: string): Promise<Bytes> {
  const salt = random(16), iv = random(12)
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: MAGIC }, await passwordKey(passphrase, salt), data)
  return concat(MAGIC, salt, iv, new Uint8Array(sealed))
}

export async function decryptBytes(envelope: Bytes, passphrase: string): Promise<Bytes> {
  if (envelope.length < 49 || decoder.decode(envelope.subarray(0, 5)) !== 'OMNI1') throw new Error('This is not an OmniForge encrypted envelope.')
  const salt = envelope.slice(5, 21), iv = envelope.slice(21, 33)
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: MAGIC }, await passwordKey(passphrase, salt), envelope.slice(33)))
  } catch {
    throw new Error('Wrong passphrase, or the data was changed after it was encrypted.')
  }
}

export const encryptText = async (text: string, passphrase: string) => toBase64(await encryptBytes(utf8(text), passphrase))
export const decryptText = async (envelope: string, passphrase: string) => decoder.decode(await decryptBytes(fromBase64(envelope), passphrase))

export async function digest(algorithm: 'SHA-256' | 'SHA-384' | 'SHA-512', data: BufferSource) {
  return toHex(await crypto.subtle.digest(algorithm, data))
}
export async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, utf8(message)))
}

// ---------- Public keys (PEM) ----------
const pem = (label: string, data: ArrayBuffer) => `-----BEGIN ${label}-----\n${toBase64(data).match(/.{1,64}/g)!.join('\n')}\n-----END ${label}-----`
const unpem = (text: string) => fromBase64(text.replace(/-----[^-]+-----/g, ''))
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' }
const RSA = { name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }

export async function generatePair(kind: 'sign' | 'encrypt') {
  const pair = await crypto.subtle.generateKey(kind === 'sign' ? ECDSA : RSA, true, kind === 'sign' ? ['sign', 'verify'] : ['encrypt', 'decrypt']) as CryptoKeyPair
  return { publicKey: pem('PUBLIC KEY', await crypto.subtle.exportKey('spki', pair.publicKey)), privateKey: pem('PRIVATE KEY', await crypto.subtle.exportKey('pkcs8', pair.privateKey)) }
}
export async function sign(privatePem: string, message: string) {
  const key = await crypto.subtle.importKey('pkcs8', unpem(privatePem), ECDSA, false, ['sign'])
  return toBase64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(message)))
}
export async function verify(publicPem: string, message: string, signature: string) {
  const key = await crypto.subtle.importKey('spki', unpem(publicPem), ECDSA, false, ['verify'])
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64(signature), utf8(message))
}

// Hybrid public-key encryption: a fresh AES-256-GCM key per message, wrapped with RSA-OAEP.
export async function encryptFor(publicPem: string, message: string) {
  const recipient = await crypto.subtle.importKey('spki', unpem(publicPem), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const raw = random(32), iv = random(12)
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt'])
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, utf8(message)))
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, recipient, raw))
  return `${toBase64(wrapped)}.${toBase64(iv)}.${toBase64(body)}`
}
export async function decryptWith(privatePem: string, envelope: string) {
  const [wrapped, iv, body] = envelope.trim().split('.')
  if (!body) throw new Error('Expected a three-part recipient envelope.')
  const key = await crypto.subtle.importKey('pkcs8', unpem(privatePem), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt'])
  const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, fromBase64(wrapped))
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
  return decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, aes, fromBase64(body)))
}

// ---------- Passwords ----------
const sets = { lower: 'abcdefghijkmnopqrstuvwxyz', upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ', digits: '23456789', symbols: '!@#$%^&*()-_=+[]{};:,.?' }
export function generatePassword(length: number, symbols: boolean) {
  const alphabet = sets.lower + sets.upper + sets.digits + (symbols ? sets.symbols : '')
  const limit = 256 - (256 % alphabet.length) // rejection sampling avoids modulo bias
  let out = ''
  while (out.length < length) for (const byte of random(length * 2)) if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length]
  return { value: out, bits: Math.floor(length * Math.log2(alphabet.length)) }
}
export function estimateBits(password: string) {
  if (!password) return 0
  const pool = (/[a-z]/.test(password) ? 26 : 0) + (/[A-Z]/.test(password) ? 26 : 0) + (/\d/.test(password) ? 10 : 0) + (/[^A-Za-z0-9]/.test(password) ? 33 : 0)
  const unique = new Set(password).size
  return Math.floor(Math.min(password.length, unique * 2) * Math.log2(pool || 1))
}

// ---------- Weak-cryptography detectors ----------
export type CryptoRule = { id: string; label: string; severity: 'High' | 'Medium' | 'Low'; regex: RegExp; fix: string }
export const cryptoRules: CryptoRule[] = [
  { id: 'md5', label: 'MD5 hashing', severity: 'High', regex: /\bmd5\b|createHash\(\s*['"]md5/i, fix: 'Use SHA-256 for integrity; use Argon2id, scrypt, or bcrypt for passwords.' },
  { id: 'sha1', label: 'SHA-1 hashing', severity: 'Medium', regex: /createHash\(\s*['"]sha1|hashlib\.sha1|\bSHA1withRSA\b/i, fix: 'Move to SHA-256 or stronger.' },
  { id: 'des', label: 'DES / 3DES / RC4 cipher', severity: 'High', regex: /\b(?:des-ede3|3des|tripledes|rc4|des-cbc)\b|DES\.new\(/i, fix: 'Replace with AES-256-GCM or ChaCha20-Poly1305.' },
  { id: 'ecb', label: 'ECB block mode', severity: 'High', regex: /aes-\d+-ecb|MODE_ECB|AES\/ECB/i, fix: 'Use an authenticated mode such as AES-GCM.' },
  { id: 'tls-off', label: 'TLS verification disabled', severity: 'High', regex: /rejectUnauthorized\s*:\s*false|verify\s*=\s*False|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, fix: 'Keep certificate verification on and trust a private CA explicitly if needed.' },
  { id: 'old-tls', label: 'Obsolete TLS version', severity: 'Medium', regex: /TLSv1(?:\.[01])?(?![.\d])|SSLv[23]/, fix: 'Require TLS 1.2 or newer, preferably TLS 1.3.' },
  { id: 'math-random', label: 'Non-cryptographic randomness for secrets', severity: 'High', regex: /(?:token|secret|key|password|nonce|salt|session)\w*\s*[:=][^\n]*Math\.random\(/i, fix: 'Use crypto.getRandomValues or crypto.randomBytes.' },
  { id: 'static-iv', label: 'Hard-coded IV, nonce, or salt', severity: 'High', regex: /\b(?:iv|nonce|salt)\s*[:=]\s*(?:b?['"][^'"]{8,}['"]|Buffer\.from\(['"]|new Uint8Array\(\[\s*\d)/i, fix: 'Generate a fresh random value for every encryption and store it with the ciphertext.' },
  { id: 'create-cipher', label: 'Deprecated password-derived cipher', severity: 'High', regex: /\bcreate(?:Dec|C)ipher\(/, fix: 'Use createCipheriv with a key from scrypt and a random IV.' },
  { id: 'alg-none', label: 'JWT "none" algorithm', severity: 'High', regex: /alg(?:orithm)?s?\s*[:=]\s*\[?\s*['"]none['"]/i, fix: 'Allow only the exact signing algorithms you expect.' },
  { id: 'weak-kdf', label: 'Low PBKDF2 iteration count', severity: 'Medium', regex: /pbkdf2\w*\([^)\n]*,\s*\d{1,4}\s*,/i, fix: 'Use at least 600,000 iterations for PBKDF2-SHA256, or Argon2id.' },
]
export type CryptoHit = { rule: CryptoRule; file: string; line: number; snippet: string }
export function auditCrypto(text: string, file = 'pasted input'): CryptoHit[] {
  return text.split('\n').flatMap((line, index) => cryptoRules.filter((rule) => rule.regex.test(line)).map((rule) => ({ rule, file, line: index + 1, snippet: line.trim().slice(0, 120) })))
}
