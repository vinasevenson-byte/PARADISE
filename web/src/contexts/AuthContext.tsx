import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  getActiveFirebaseConfig,
  getFirebaseServices,
  resetFirebaseServices,
  saveFirebaseConfig,
} from '../lib/firebase';
import { createNeonApiStorage } from '../lib/neonStorage';
import {
  createFirestoreStorage,
  createLocalStorageAdapter,
  exportLocalSnapshot,
  seedLocalDemoData,
  type StorageAdapter,
} from '../lib/storage';
import type { FirebaseWebConfig } from '../types';

export type BackendKind = 'neon' | 'firestore' | 'local';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  firebaseConfigured: boolean;
  isLocalMode: boolean;
  backendKind: BackendKind;
  backendError: string | null;
  storage: StorageAdapter;
  enterLocalMode: () => void;
  exitLocalMode: () => void;
  signInGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  configureFirebase: (config: FirebaseWebConfig) => Promise<void>;
  disconnectFirebaseConfig: () => Promise<void>;
  migrateLocalDataToCloud: () => Promise<{ projects: number; accounts: number; vaults: number }>;
  activeConfig: FirebaseWebConfig | null;
  setBackendKindPreference: (kind: 'neon' | 'firestore') => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const BACKEND_PREF_KEY = 'paradise_backend_pref_v1';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [configVersion, setConfigVersion] = useState(0);
  const activeConfig = useMemo(() => getActiveFirebaseConfig(), [configVersion]);
  const firebaseConfigured = Boolean(activeConfig);

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(firebaseConfigured);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [backendPref, setBackendPref] = useState<'neon' | 'firestore'>(() => {
    const saved = localStorage.getItem(BACKEND_PREF_KEY);
    return saved === 'firestore' ? 'firestore' : 'neon';
  });

  const [isLocalMode, setIsLocalMode] = useState<boolean>(() => {
    return localStorage.getItem('paradise_prefer_local') === '1';
  });

  useEffect(() => {
    const services = getFirebaseServices();
    setLoading(true);
    const unsub = onAuthStateChanged(services.auth, (firebaseUser) => {
      setUser(firebaseUser);
      setBackendError(null);
      if (firebaseUser) {
        setIsLocalMode(false);
        localStorage.removeItem('paradise_prefer_local');
      }
      setLoading(false);
    });

    return () => unsub();
  }, [configVersion]);

  const backendKind: BackendKind = useMemo(() => {
    if (!user || isLocalMode) return 'local';
    return backendPref;
  }, [user, isLocalMode, backendPref]);

  const storage = useMemo<StorageAdapter>(() => {
    if (user && !isLocalMode) {
      if (backendPref === 'neon') {
        return createNeonApiStorage(user, (msg) => setBackendError(msg));
      }
      const services = getFirebaseServices();
      return createFirestoreStorage(services.db, user.uid);
    }
    seedLocalDemoData();
    return createLocalStorageAdapter();
  }, [user, isLocalMode, backendPref, configVersion]);

  const setBackendKindPreference = (kind: 'neon' | 'firestore') => {
    localStorage.setItem(BACKEND_PREF_KEY, kind);
    setBackendError(null);
    setBackendPref(kind);
  };

  const enterLocalMode = () => {
    seedLocalDemoData();
    localStorage.setItem('paradise_prefer_local', '1');
    setIsLocalMode(true);
  };

  const exitLocalMode = () => {
    localStorage.removeItem('paradise_prefer_local');
    setIsLocalMode(false);
  };

  const signInGoogle = async () => {
    const services = getFirebaseServices();
    await signInWithPopup(services.auth, services.googleProvider);
  };

  const signInEmail = async (email: string, password: string) => {
    const services = getFirebaseServices();
    await signInWithEmailAndPassword(services.auth, email, password);
  };

  const signUpEmail = async (email: string, password: string) => {
    const services = getFirebaseServices();
    await createUserWithEmailAndPassword(services.auth, email, password);
  };

  const logout = async () => {
    const services = getFirebaseServices();
    if (user) {
      await signOut(services.auth);
    }
    localStorage.removeItem('paradise_prefer_local');
    setIsLocalMode(false);
  };

  const configureFirebase = async (config: FirebaseWebConfig) => {
    await resetFirebaseServices();
    saveFirebaseConfig(config);
    localStorage.removeItem('paradise_prefer_local');
    setIsLocalMode(false);
    setConfigVersion((v) => v + 1);
  };

  const disconnectFirebaseConfig = async () => {
    await resetFirebaseServices();
    saveFirebaseConfig(null);
    setUser(null);
    setIsLocalMode(true);
    setConfigVersion((v) => v + 1);
  };

  const migrateLocalDataToCloud = async () => {
    if (storage.mode !== 'cloud') {
      throw new Error('Faça login antes de migrar os dados locais.');
    }
    const snap = exportLocalSnapshot();
    for (const acc of snap.accounts) {
      await storage.saveAccount(acc);
    }
    for (const dbConn of snap.databases || []) {
      await storage.saveDatabase(dbConn);
    }
    for (const proj of snap.projects) {
      await storage.saveProject(proj);
    }
    const vaultValues = Object.values(snap.vaults);
    for (const vault of vaultValues) {
      await storage.saveProjectVault(vault);
    }
    if (snap.profile) {
      await storage.saveUserProfile(snap.profile);
    }
    for (const integration of Object.values(snap.integrations)) {
      await storage.saveIntegration(integration);
    }
    return {
      projects: snap.projects.length,
      accounts: snap.accounts.length,
      vaults: vaultValues.length,
    };
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        firebaseConfigured,
        isLocalMode,
        backendKind,
        backendError,
        storage,
        enterLocalMode,
        exitLocalMode,
        signInGoogle,
        signInEmail,
        signUpEmail,
        logout,
        configureFirebase,
        disconnectFirebaseConfig,
        migrateLocalDataToCloud,
        activeConfig,
        setBackendKindPreference,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
