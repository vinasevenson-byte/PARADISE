import { initializeApp, getApps, deleteApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import type { FirebaseWebConfig } from '../types';

const CONFIG_STORAGE_KEY = 'paradise_firebase_config_v1';

/**
 * Configuração pública padrão do projeto Firebase compartilhado com o DevCentral (`devcentral-190fe`).
 * Chaves Web do Firebase são identificadores públicos de cliente; toda autorização real ocorre no servidor.
 */
export const DEFAULT_DEVCENTRAL_FIREBASE_CONFIG: FirebaseWebConfig = {
  apiKey:
    (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined) ||
    'AIzaSyCVhlowc7oxvS-idKS1XYzxocS1TJHvzRg',
  authDomain:
    (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) ||
    'devcentral-190fe.firebaseapp.com',
  projectId:
    (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined) || 'devcentral-190fe',
  storageBucket:
    (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined) ||
    'devcentral-190fe.firebasestorage.app',
  messagingSenderId:
    (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined) || '381168720156',
  appId:
    (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined) ||
    '1:381168720156:web:b4f919374dddc3c59642d9',
};

export function getEnvFirebaseConfig(): FirebaseWebConfig | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY as string | undefined;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID as string | undefined;

  if (!apiKey || !authDomain || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined) || undefined,
    messagingSenderId:
      (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined) || undefined,
    appId,
  };
}

export function getSavedFirebaseConfig(): FirebaseWebConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FirebaseWebConfig;
    if (parsed.apiKey && parsed.authDomain && parsed.projectId && parsed.appId) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function getActiveFirebaseConfig(): FirebaseWebConfig {
  return getSavedFirebaseConfig() || getEnvFirebaseConfig() || DEFAULT_DEVCENTRAL_FIREBASE_CONFIG;
}

export function saveFirebaseConfig(config: FirebaseWebConfig | null): void {
  if (!config) {
    localStorage.removeItem(CONFIG_STORAGE_KEY);
  } else {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  }
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

export function getFirebaseServices(): {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  googleProvider: GoogleAuthProvider;
} {
  const config = getActiveFirebaseConfig();

  if (!cachedApp) {
    const existing = getApps();
    cachedApp = existing.length > 0 ? existing[0] : initializeApp(config);
    cachedAuth = getAuth(cachedApp);
    cachedDb = getFirestore(cachedApp);
  }

  const googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  return {
    app: cachedApp,
    auth: cachedAuth!,
    db: cachedDb!,
    googleProvider,
  };
}

export async function resetFirebaseServices(): Promise<void> {
  if (cachedApp) {
    await deleteApp(cachedApp);
  }
  cachedApp = null;
  cachedAuth = null;
  cachedDb = null;
}
