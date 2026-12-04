import type { EncryptedPayload } from '../types';

export const CRYPTO_VERSION = 1 as const;
export const PBKDF2_ITERATIONS = 210_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;
const VERIFIER_PLAINTEXT = 'PARADISE_VAULT_VERIFIED_V1';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Criptografa uma string UTF-8 com AES-256-GCM usando chave derivada via PBKDF2-SHA256.
 * 100% compatível com o CLI em Node.js (`cli/src/crypto.ts`).
 */
export async function encryptText(plaintext: string, passphrase: string): Promise<EncryptedPayload> {
  const saltBuf = new ArrayBuffer(16);
  const salt = new Uint8Array(saltBuf);
  crypto.getRandomValues(salt);

  const ivBuf = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuf);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const encoded = new TextEncoder().encode(plaintext);

  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return {
    version: CRYPTO_VERSION,
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

/**
 * Descriptografa um EncryptedPayload. Lança erro se a senha mestra estiver incorreta ou payload adulterado.
 */
export async function decryptText(payload: EncryptedPayload, passphrase: string): Promise<string> {
  if (payload.version !== CRYPTO_VERSION) {
    throw new Error(`Versão de criptografia não suportada: ${payload.version}`);
  }
  const salt = base64ToBytes(payload.salt);
  const iv = base64ToBytes(payload.iv);
  const ciphertext = base64ToBytes(payload.ciphertext);
  const iterations = payload.iterations || PBKDF2_ITERATIONS;
  // Payload adulterado: muitas iterações travam a aba, poucas enfraquecem a chave.
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new Error('Parâmetros de criptografia inválidos (iterações).');
  }
  if (iv.length !== 12) {
    throw new Error('Parâmetros de criptografia inválidos (IV).');
  }

  const key = await deriveAesKey(passphrase, salt, iterations);
  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );

  return new TextDecoder().decode(decryptedBuffer);
}

export async function createVaultVerifier(passphrase: string): Promise<EncryptedPayload> {
  return encryptText(VERIFIER_PLAINTEXT, passphrase);
}

export async function verifyVaultPassphrase(
  verifier: EncryptedPayload,
  passphrase: string
): Promise<boolean> {
  try {
    const result = await decryptText(verifier, passphrase);
    return result === VERIFIER_PLAINTEXT;
  } catch {
    return false;
  }
}
