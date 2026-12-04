import assert from 'node:assert/strict';
import test from 'node:test';
import { createVaultVerifier, decryptText, encryptText, verifyVaultPassphrase } from './crypto.js';

test('CLI encryptText / decryptText roundtrip', () => {
  const secret = 'FIREBASE_API_KEY=abc123\nDATABASE_URL=postgres://user:pass@host/db\n# acento: çãé';
  const pass = 'minha-senha-mestra-super-segura';
  const payload = encryptText(secret, pass);

  assert.equal(payload.version, 1);
  assert.notEqual(payload.ciphertext, secret);
  assert.equal(decryptText(payload, pass), secret);
  assert.throws(() => decryptText(payload, 'senha-errada'));
});

test('Vault verifier checks passphrase accurately', () => {
  const verifier = createVaultVerifier('segredo-forte-123');
  assert.equal(verifyVaultPassphrase(verifier, 'segredo-forte-123'), true);
  assert.equal(verifyVaultPassphrase(verifier, 'errada'), false);
});

test('100% interoperability between Web Crypto API (Dashboard) and Node Crypto (CLI)', async () => {
  const passphrase = 'paradise-interoperability-key';
  const plaintext = 'NEXT_PUBLIC_APP=paradise\nSECRET_TOKEN=xyz_987654\n';

  // 1) Criptografa via Web Crypto API (exatamente como o navegador faz) e descriptografa no CLI
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);

  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const webKey = await globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  const webCipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    webKey,
    new TextEncoder().encode(plaintext)
  );

  const webPayload = {
    version: 1 as const,
    iterations: 210_000,
    salt: Buffer.from(salt).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(webCipherBuf).toString('base64'),
  };

  assert.equal(decryptText(webPayload, passphrase), plaintext);

  // 2) Criptografa no CLI e descriptografa via Web Crypto API (exatamente como o navegador faz)
  const cliPayload = encryptText(plaintext, passphrase);
  const cliSalt = Buffer.from(cliPayload.salt, 'base64');
  const cliIv = Buffer.from(cliPayload.iv, 'base64');
  const cliCipher = Buffer.from(cliPayload.ciphertext, 'base64');

  const webKey2 = await globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: cliSalt, iterations: cliPayload.iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const webDecryptedBuf = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: cliIv },
    webKey2,
    cliCipher
  );
  assert.equal(new TextDecoder().decode(webDecryptedBuf), plaintext);
});

test('decryptText rejects out-of-range iterations and invalid IV length', () => {
  const payload = encryptText('segredo', 'senha-forte-123');
  assert.throws(() => decryptText({ ...payload, iterations: 1 }, 'senha-forte-123'), /iterações/);
  assert.throws(() => decryptText({ ...payload, iterations: 5_000_000 }, 'senha-forte-123'), /iterações/);
  const badIv = Buffer.alloc(16).toString('base64');
  assert.throws(() => decryptText({ ...payload, iv: badIv }, 'senha-forte-123'), /IV/);
});
