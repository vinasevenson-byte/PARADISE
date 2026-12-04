import { createVerify } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID ||
  process.env.VITE_FIREBASE_PROJECT_ID ||
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
  'devcentral-190fe';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const DEFAULT_ADMIN_EMAILS = [
  'develop.diskingressos@gmail.com',
  'vinicius.casagrande@diskingressos.com.br',
  'vinasevenson@gmail.com',
];

export interface VerifiedUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let lastForcedRefreshAt = 0;

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  if (forceRefresh && now - lastForcedRefreshAt < 60_000 && cachedCerts) {
    return cachedCerts.certs;
  }
  if (forceRefresh) lastForcedRefreshAt = now;

  const res = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error('Falha ao buscar certificados públicos do Firebase Auth.');
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const m = cc.match(/max-age=(\d+)/i);
  const ttlSec = m ? Math.min(Math.max(Number(m[1]), 300), 21600) : 3000;
  cachedCerts = { certs, expiresAt: Date.now() + ttlSec * 1000 };
  return certs;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Token JWT inválido.');

  const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
    exp?: number;
    iat?: number;
    aud?: string;
    iss?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) throw new Error('Cabeçalho JWT inválido.');

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < nowSec) throw new Error('Sessão expirada.');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Timestamp iat inválido.');
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('Audience inválida.');
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Issuer inválido.');
  }
  if (!payload.sub || payload.sub.length > 128) throw new Error('UID ausente.');

  let certs = await getGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) throw new Error('Certificado público não encontrado.');

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  if (!verifier.verify(cert, base64UrlDecode(parts[2]))) {
    throw new Error('Assinatura JWT inválida.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
  };
}

export function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(body);
}

/** Limite de corpo das requisições JSON (o maior payload legítimo é um cofre E2EE ~200 KB). */
const MAX_BODY_BYTES = 512 * 1024;

export class BodyTooLargeError extends Error {
  constructor() {
    super('Corpo da requisição muito grande.');
    this.name = 'BodyTooLargeError';
  }
}

/** Erro inesperado: registra o detalhe no log do servidor e devolve só uma mensagem genérica. */
export function sendServerError(res: ServerResponse, err: unknown, publicMessage: string): void {
  if (err instanceof BodyTooLargeError) {
    sendJson(res, 413, { error: err.message });
    return;
  }
  if (err instanceof SyntaxError) {
    sendJson(res, 400, { error: 'JSON inválido no corpo da requisição.' });
    return;
  }
  console.error(`[PARADISE API] ${publicMessage}`, err);
  sendJson(res, 500, { error: publicMessage });
}

export async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  // Vercel pode pré-parsear req.body em alguns runtimes
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object') {
    return preParsed as T;
  }
  if (typeof preParsed === 'string' && preParsed.trim()) {
    return JSON.parse(preParsed) as T;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw.length > MAX_BODY_BYTES) throw new BodyTooLargeError();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export async function requireAuthenticatedAdmin(
  req: IncomingMessage,
  res: ServerResponse
): Promise<VerifiedUser | null> {
  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) {
    sendJson(res, 401, { error: 'Autenticação obrigatória.' });
    return null;
  }

  let user: VerifiedUser;
  try {
    user = await verifyFirebaseIdToken(bearer);
  } catch (err) {
    sendJson(res, 401, {
      error: err instanceof Error ? err.message : 'Sessão inválida ou expirada.',
    });
    return null;
  }

  // Sem e-mail verificado, qualquer um poderia criar conta (e-mail/senha) com um e-mail da allowlist.
  if (!user.emailVerified) {
    sendJson(res, 403, { error: 'Verifique seu e-mail antes de acessar o PARADISE.' });
    return null;
  }

  const allowedUidEnv = (process.env.PARADISE_ADMIN_UID || process.env.DEVCENTRAL_ADMIN_UID || '').trim();
  if (allowedUidEnv) {
    const allowedUids = allowedUidEnv.split(',').map((u) => u.trim()).filter(Boolean);
    if (!allowedUids.includes(user.uid)) {
      sendJson(res, 403, { error: 'Usuário não autorizado para acessar o PARADISE.' });
      return null;
    }
    return user;
  }

  const customEmails = (
    process.env.PARADISE_ADMIN_EMAIL ||
    process.env.DEVCENTRAL_ADMIN_EMAIL ||
    ''
  )
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const allowedEmails = new Set([...DEFAULT_ADMIN_EMAILS, ...customEmails]);
  if (user.email && allowedEmails.has(user.email.toLowerCase())) {
    return user;
  }

  sendJson(res, 403, { error: 'Acesso restrito: este usuário não está autorizado.' });
  return null;
}
