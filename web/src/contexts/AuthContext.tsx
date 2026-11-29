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
import {
  createFirestoreStorage,
  createLocalStorageAdapter,
  exportLocalSnapshot,
  seedLocalDemoData,
  type StorageAdapter,
} from '../lib/storage';
import type { FirebaseWebConfig } from '../types';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  firebaseConfigured: boolean;
  isLocalMode: boolean;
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
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [configVersion, setConfigVersion] = useState(0);
  const activeConfig = useMemo(() => getActiveFirebaseConfig(), [configVersion]);
  const firebaseConfigured = Boolean(activeConfig);

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(firebaseConfigured);
  const [isLocalMode, setIsLocalMode] = useState<boolean>(() => {
    if (!getActiveFirebaseConfig()) return true;
    return localStorage.getItem('paradise_prefer_local') === '1';
  });

  useEffect(() => {
    if (!firebaseConfigured) {
      seedLocalDemoData();
      setUser(null);
      setLoading(false);
      setIsLocalMode(true);
      return;
    }

    const services = getFirebaseServices();
    if (!services) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsub = onAuthStateChanged(services.auth, (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        setIsLocalMode(false);
        localStorage.removeItem('paradise_prefer_local');
      }
      setLoading(false);
    });

    return () => unsub();
  }, [firebaseConfigured, configVersion]);

  const storage = useMemo<StorageAdapter>(() => {
    if (firebaseConfigured && user && !isLocalMode) {
      const services = getFirebaseServices();
      if (services) {
        return createFirestoreStorage(services.db, user.uid);
      }
    }
    return createLocalStorageAdapter();
  }, [firebaseConfigured, user, isLocalMode, configVersion]);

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
    if (!services) throw new Error('Firebase não está configurado.');
    await signInWithPopup(services.auth, services.googleProvider);
  };

  const signInEmail = async (email: string, password: string) => {
    const services = getFirebaseServices();
    if (!services) throw new Error('Firebase não está configurado.');
    await signInWithEmailAndPassword(services.auth, email, password);
  };

  const signUpEmail = async (email: string, password: string) => {
    const services = getFirebaseServices();
    if (!services) throw new Error('Firebase não está configurado.');
    await createUserWithEmailAndPassword(services.auth, email, password);
  };

  const logout = async () => {
    const services = getFirebaseServices();
    if (services && user) {
      await signOut(services.auth);
    }
    localStorage.removeItem('paradise_prefer_local');
    setIsLocalMode(!firebaseConfigured);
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
      throw new Error('Faça login no Firebase antes de migrar os dados locais.');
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
