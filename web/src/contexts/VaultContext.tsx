import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createVaultVerifier,
  decryptText,
  encryptText,
  verifyVaultPassphrase,
} from '../lib/crypto';
import type { EncryptedPayload, UserProfile } from '../types';
import { useAuth } from './AuthContext';

interface VaultContextValue {
  isInitialized: boolean;
  isUnlocked: boolean;
  loadingProfile: boolean;
  profile: UserProfile | null;
  setupVault: (passphrase: string) => Promise<void>;
  unlockVault: (passphrase: string) => Promise<boolean>;
  lockVault: () => void;
  encrypt: (plaintext: string) => Promise<EncryptedPayload>;
  decrypt: (payload: EncryptedPayload) => Promise<string>;
  updateWorkspaceDir: (dir: string) => Promise<void>;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export function VaultProvider({ children }: { children: React.ReactNode }) {
  const { storage, user } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  // A senha mestra vive EXCLUSIVAMENTE em memória (React state) — nunca vai para disco ou nuvem.
  const [passphrase, setPassphrase] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingProfile(true);
    setPassphrase(null);
    storage
      .getUserProfile()
      .then((p) => {
        if (active) setProfile(p);
      })
      .catch(() => {
        if (active) setProfile(null);
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });
    return () => {
      active = false;
    };
  }, [storage, user?.uid]);

  const isInitialized = Boolean(profile?.vaultVerifier);
  const isUnlocked = Boolean(passphrase);

  const setupVault = useCallback(
    async (newPassphrase: string) => {
      if (newPassphrase.length < 8) {
        throw new Error('A senha mestra deve ter pelo menos 8 caracteres.');
      }
      const verifier = await createVaultVerifier(newPassphrase);
      const now = new Date().toISOString();
      const updated: UserProfile = {
        ...(profile || { createdAt: now }),
        email: user?.email || profile?.email,
        displayName: user?.displayName || profile?.displayName,
        vaultVersion: 1,
        vaultVerifier: verifier,
        updatedAt: now,
      };
      await storage.saveUserProfile(updated);
      setProfile(updated);
      setPassphrase(newPassphrase);
    },
    [profile, storage, user]
  );

  const unlockVault = useCallback(
    async (candidate: string): Promise<boolean> => {
      if (!profile?.vaultVerifier) {
        return false;
      }
      const ok = await verifyVaultPassphrase(profile.vaultVerifier, candidate);
      if (ok) {
        setPassphrase(candidate);
      }
      return ok;
    },
    [profile]
  );

  const lockVault = useCallback(() => {
    setPassphrase(null);
  }, []);

  const encrypt = useCallback(
    async (plaintext: string): Promise<EncryptedPayload> => {
      if (!passphrase) {
        throw new Error('Desbloqueie o Cofre E2EE antes de salvar dados criptografados.');
      }
      return encryptText(plaintext, passphrase);
    },
    [passphrase]
  );

  const decrypt = useCallback(
    async (payload: EncryptedPayload): Promise<string> => {
      if (!passphrase) {
        throw new Error('Desbloqueie o Cofre E2EE para ler dados criptografados.');
      }
      return decryptText(payload, passphrase);
    },
    [passphrase]
  );

  const updateWorkspaceDir = useCallback(
    async (dir: string) => {
      const now = new Date().toISOString();
      const updated: UserProfile = {
        ...(profile || { createdAt: now }),
        defaultWorkspaceDir: dir,
        updatedAt: now,
      };
      await storage.saveUserProfile(updated);
      setProfile(updated);
    },
    [profile, storage]
  );

  return (
    <VaultContext.Provider
      value={{
        isInitialized,
        isUnlocked,
        loadingProfile,
        profile,
        setupVault,
        unlockVault,
        lockVault,
        encrypt,
        decrypt,
        updateWorkspaceDir,
      }}
    >
      {children}
    </VaultContext.Provider>
  );
}

export function useVault(): VaultContextValue {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error('useVault deve ser usado dentro de VaultProvider');
  return ctx;
}
