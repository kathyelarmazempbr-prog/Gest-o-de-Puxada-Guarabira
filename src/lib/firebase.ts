import { deleteApp, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import type { EntityStatus } from '../types.ts';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const firestoreDbId = firebaseConfig.firestoreDatabaseId || '(default)';
export const db = getFirestore(app, firestoreDbId);
export const storage = getStorage(app, firebaseConfig.storageBucket);
export const googleProvider = new GoogleAuthProvider();

// Ensure persistent session across reloads and browser restarts
const persistenceReady = setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Firebase persistence setup note:', err instanceof Error ? err.message : err);
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export interface MappedFirebaseAuthError {
  code: string;
  message: string;
  isProviderDisabled: boolean;
}

export class FirebaseProvisioningError extends Error {
  code: string;
  isProviderDisabled: boolean;

  constructor(code: string, message: string, isProviderDisabled = false) {
    super(message);
    this.name = 'FirebaseProvisioningError';
    this.code = code;
    this.isProviderDisabled = isProviderDisabled;
  }
}

export function extractFirebaseErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (msg.includes('CONFIGURATION_NOT_FOUND')) {
    return 'auth/configuration-not-found';
  }
  if (msg.includes('PASSWORD_LOGIN_DISABLED') || msg.includes('OPERATION_NOT_ALLOWED')) {
    return 'auth/operation-not-allowed';
  }
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i);
  if (match?.[1]) return match[1].toLowerCase();
  return 'unknown';
}

export function mapFirebaseAuthError(error: unknown): MappedFirebaseAuthError {
  const code = extractFirebaseErrorCode(error);
  switch (code) {
    case 'auth/configuration-not-found':
      return {
        code,
        isProviderDisabled: true,
        message:
          'A autenticação do Firebase ainda precisa ser ativada no Console do Firebase (Authentication > Sign-in method).',
      };
    case 'auth/operation-not-allowed':
      return {
        code,
        isProviderDisabled: true,
        message:
          'O login por E-mail/Matrícula e senha está desativado no Firebase deste projeto. Use "Entrar com Google" acima ou ative o provedor "E-mail/senha" no Console do Firebase (Authentication > Sign-in method).',
      };
    case 'auth/email-already-in-use':
      return {
        code,
        isProviderDisabled: false,
        message: 'Este e-mail já está cadastrado no Firebase Authentication.',
      };
    case 'auth/invalid-email':
      return {
        code,
        isProviderDisabled: false,
        message: 'O endereço de e-mail informado é inválido.',
      };
    case 'auth/weak-password':
      return {
        code,
        isProviderDisabled: false,
        message: 'A senha deve possuir no mínimo 6 caracteres no Firebase Authentication.',
      };
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return {
        code,
        isProviderDisabled: false,
        message: 'E-mail ou senha incorretos.',
      };
    case 'auth/user-not-found':
      return {
        code,
        isProviderDisabled: false,
        message: 'Nenhuma conta foi encontrada para este e-mail.',
      };
    case 'auth/user-disabled':
      return {
        code,
        isProviderDisabled: false,
        message: 'Esta conta foi desativada ou bloqueada. Contate o administrador.',
      };
    case 'auth/too-many-requests':
      return {
        code,
        isProviderDisabled: false,
        message: 'Muitas tentativas em sequência. Aguarde alguns instantes e tente novamente.',
      };
    case 'auth/network-request-failed':
      return {
        code,
        isProviderDisabled: false,
        message: 'Falha de comunicação com o Firebase. Verifique sua conexão com a internet.',
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        isProviderDisabled: false,
        message: 'O login com Google foi cancelado antes da conclusão.',
      };
    case 'auth/popup-blocked':
      return {
        code,
        isProviderDisabled: false,
        message: 'O navegador bloqueou a janela do Google. Permita pop-ups e tente novamente.',
      };
    default: {
      const raw = error instanceof Error ? error.message : String(error ?? '');
      return {
        code,
        isProviderDisabled: false,
        message: raw || 'Erro inesperado ao autenticar no Firebase.',
      };
    }
  }
}

export async function probeEmailPasswordProvider(): Promise<{
  enabled: boolean;
  reason?: string;
}> {
  if (!firebaseConfig.apiKey) {
    return { enabled: false, reason: 'Chave do Firebase não configurada.' };
  }
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'probe-provider-check@invalid.local',
          password: 'ProbePasswordCheck!123',
          returnSecureToken: false,
        }),
      }
    );
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const errCode = body?.error?.message || '';
    if (
      errCode.includes('PASSWORD_LOGIN_DISABLED') ||
      errCode.includes('OPERATION_NOT_ALLOWED')
    ) {
      return {
        enabled: false,
        reason:
          'O provedor E-mail/senha está desativado no Console do Firebase (Authentication > Sign-in method > E-mail/senha).',
      };
    }
    return { enabled: true };
  } catch {
    return { enabled: true };
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client appears offline).');
    }
    return false;
  }
}

export async function signInWithGoogle(): Promise<{
  idToken: string;
  uid: string;
  email: string;
  displayName: string;
}> {
  await persistenceReady;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const idToken = await result.user.getIdToken();
    return {
      idToken,
      uid: result.user.uid,
      email: result.user.email || '',
      displayName: result.user.displayName || result.user.email || 'Usuário Google',
    };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    throw new FirebaseProvisioningError(mapped.code, mapped.message, mapped.isProviderDisabled);
  }
}

export async function signInWithFirebaseEmail(
  email: string,
  password: string
): Promise<{
  idToken: string;
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}> {
  await persistenceReady;
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const idToken = await cred.user.getIdToken();
    return {
      idToken,
      uid: cred.user.uid,
      email: cred.user.email || email.trim(),
      displayName: cred.user.displayName || cred.user.email || 'Usuário',
      emailVerified: cred.user.emailVerified,
    };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    throw new FirebaseProvisioningError(mapped.code, mapped.message, mapped.isProviderDisabled);
  }
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    throw new FirebaseProvisioningError(mapped.code, mapped.message, mapped.isProviderDisabled);
  }
}

export function subscribeFirebaseAuthState(
  cb: (user: FirebaseUser | null) => void
): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signOutFirebase(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth);
  }
}

export interface ProvisionedFirebaseDriverResult {
  uid: string;
  email: string;
  rollback: () => Promise<void>;
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

/**
 * Provision a Driver user in Firebase Auth + Firestore using an isolated secondary App
 * so the currently logged-in Administrator is NEVER signed out.
 * Validates both Auth creation and Firestore persistence; supports rollback if backend fails.
 */
export async function provisionDriverWithFirebaseAuth(params: {
  code: string;
  name: string;
  email: string;
  password: string;
  status: EntityStatus;
  notes?: string;
  avatarUrl?: string;
}): Promise<ProvisionedFirebaseDriverResult> {
  const secondaryName = `driver-provision-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);
  const secondaryDb = getFirestore(secondaryApp, firestoreDbId);

  let createdUser: FirebaseUser | null = null;

  try {
    await setPersistence(secondaryAuth, inMemoryPersistence);
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      params.email.trim().toLowerCase(),
      params.password
    );
    createdUser = cred.user;

    await updateProfile(createdUser, {
      displayName: params.name.trim().slice(0, 120),
    });

    const uid = sanitizeDocId(createdUser.uid);
    const normalizedCode = params.code.trim().toUpperCase().slice(0, 30);
    const driverId = sanitizeDocId(`drv-${normalizedCode}`);
    const normalizedEmail = params.email.trim().toLowerCase().slice(0, 160);
    const normalizedName = params.name.trim().toUpperCase().slice(0, 120);

    const userPayload: Record<string, unknown> = {
      uid,
      name: normalizedName,
      email: normalizedEmail,
      role: 'MOTORISTA',
      driverId,
      driverCode: normalizedCode,
      active: params.status === 'ATIVO',
      blocked: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.avatarUrl) {
      userPayload.avatarUrl = params.avatarUrl.slice(0, 700000);
    }

    await setDoc(doc(secondaryDb, 'users', uid), userPayload);

    // Ensure driver record exists in Firestore linked to this UID when not already present
    const driverRef = doc(secondaryDb, 'drivers', driverId);
    let driverDocExists = false;
    try {
      const snap = await getDocFromServer(driverRef);
      driverDocExists = snap.exists();
    } catch {
      driverDocExists = false;
    }

    if (!driverDocExists) {
      const driverPayload: Record<string, unknown> = {
        id: driverId,
        code: normalizedCode,
        name: normalizedName,
        status: params.status,
        uid,
        email: normalizedEmail,
        blocked: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (params.notes) driverPayload.notes = params.notes.trim().slice(0, 500);
      if (params.avatarUrl) driverPayload.avatarUrl = params.avatarUrl.slice(0, 700000);
      try {
        await setDoc(driverRef, driverPayload);
      } catch (drvErr) {
        // If status was INATIVO, secondary non-admin user cannot create INATIVO driver doc;
        // admin mirror will write it if admin is authenticated with Firebase.
        if (params.status === 'ATIVO') {
          throw drvErr;
        }
      }
    }

    // Verify /users/{uid} actually exists on Firestore server
    const verifiedSnap = await getDocFromServer(doc(secondaryDb, 'users', uid));
    if (!verifiedSnap.exists()) {
      throw new Error('Falha ao confirmar gravação do perfil do motorista no Firestore.');
    }

    const userToRollback = createdUser;
    // Sign out from secondary auth before releasing (keep rollback handle capable of re-auth if needed)
    await signOut(secondaryAuth).catch(() => undefined);
    await deleteApp(secondaryApp).catch(() => undefined);

    return {
      uid,
      email: normalizedEmail,
      rollback: async () => {
        const rbName = `driver-rollback-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const rbApp = initializeApp(firebaseConfig, rbName);
        const rbAuth = getAuth(rbApp);
        try {
          await setPersistence(rbAuth, inMemoryPersistence);
          const rbCred = await signInWithEmailAndPassword(
            rbAuth,
            normalizedEmail,
            params.password
          );
          await rbCred.user.delete();
        } catch {
          try {
            await userToRollback.delete();
          } catch {
            // Best-effort cleanup
          }
        } finally {
          await signOut(rbAuth).catch(() => undefined);
          await deleteApp(rbApp).catch(() => undefined);
        }
      },
    };
  } catch (err) {
    // Atomic rollback if Firestore write failed after Auth user was created
    if (createdUser) {
      try {
        await createdUser.delete();
      } catch {
        // Best-effort cleanup
      }
    }
    await signOut(secondaryAuth).catch(() => undefined);
    await deleteApp(secondaryApp).catch(() => undefined);

    if (err instanceof FirebaseProvisioningError) {
      throw err;
    }
    const mapped = mapFirebaseAuthError(err);
    throw new FirebaseProvisioningError(mapped.code, mapped.message, mapped.isProviderDisabled);
  }
}
