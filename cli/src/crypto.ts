import crypto from 'node:crypto';
import type { EncryptedPayload } from './types.js';

export const CRYPTO_VERSION = 1 as const;
export const PBKDF2_ITERATIONS = 210_000;
/** Limites aceitos na descriptografia (evita DoS por iterações absurdas vindas de dados remotos). */
export const PBKDF2_MIN_ITERATIONS = 100_000;
export const PBKDF2_MAX_ITERATIONS = 2_000_000;
const VERIFIER_PLAINTEXT = 'PARADISE_VAULT_VERIFIED_V1';

function deriveKey(passphrase: string, salt: Buffer, iterations: number): Buffer {
  return crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');
}

/**
 * Criptografa uma string UTF-8 com AES-256-GCM + PBKDF2-SHA256.
 * Formato 100% compatível com a Web Crypto API do Dashboard Web (`web/src/lib/crypto.ts`).
 */
export function encryptText(plaintext: string, passphrase: string): EncryptedPayload {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(passphrase, salt, PBKDF2_ITERATIONS);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // WebCrypto AES-GCM concatena ciphertext + authTag (16 bytes finais)
  const combined = Buffer.concat([encrypted, authTag]);

  return {
    version: CRYPTO_VERSION,
    iterations: PBKDF2_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ciphertext: combined.toString('base64'),
  };
}

/**
 * Descriptografa um EncryptedPayload produzido pelo Dashboard Web ou pelo CLI.
 */
export function decryptText(payload: EncryptedPayload, passphrase: string): string {
  if (payload.version !== CRYPTO_VERSION) {
    throw new Error(`Versão de criptografia não suportada: ${payload.version}`);
  }
  const salt = Buffer.from(payload.salt, 'base64');
  const iv = Buffer.from(payload.iv, 'base64');
  const combined = Buffer.from(payload.ciphertext, 'base64');
  const iterations = payload.iterations || PBKDF2_ITERATIONS;

  if (
    !Number.isInteger(iterations) ||
    iterations < PBKDF2_MIN_ITERATIONS ||
    iterations > PBKDF2_MAX_ITERATIONS
  ) {
    throw new Error(`Número de iterações PBKDF2 inválido: ${iterations}`);
  }
  if (iv.length !== 12) {
    throw new Error('IV inválido (esperado 12 bytes).');
  }

  if (combined.length < 16) {
    throw new Error('Payload criptografado inválido.');
  }

  const data = combined.subarray(0, combined.length - 16);
  const authTag = combined.subarray(combined.length - 16);
  const key = deriveKey(passphrase, salt, iterations);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

export function createVaultVerifier(passphrase: string): EncryptedPayload {
  return encryptText(VERIFIER_PLAINTEXT, passphrase);
}

export function verifyVaultPassphrase(verifier: EncryptedPayload, passphrase: string): boolean {
  try {
    return decryptText(verifier, passphrase) === VERIFIER_PLAINTEXT;
  } catch {
    return false;
  }
}
