import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = async () => {
  clearCustomSession();
  await signOut(auth);
};

export interface CustomAccountSession {
  token: string;
  account: {
    id: number;
    storeId: number | null;
    role: 'super_admin' | 'owner';
    approvalStatus: string;
    name: string;
    phone: string;
    email: string;
    username: string;
    mustChangePassword: boolean;
  };
}

const CUSTOM_SESSION_STORAGE_KEY = 'suhail_merchant_session_v1';

let activeCustomSession: CustomAccountSession | null = null;

function readStoredSession(): CustomAccountSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(CUSTOM_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CustomAccountSession>;
    if (parsed && typeof parsed.token === 'string' && parsed.token.startsWith('ws.') && parsed.account) {
      return parsed as CustomAccountSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function setCustomSession(session: CustomAccountSession | null): void {
  activeCustomSession = session;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (session) {
      window.localStorage.setItem(CUSTOM_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(CUSTOM_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or restricted-context errors
  }
}

export function getCustomSession(): CustomAccountSession | null {
  if (activeCustomSession) return activeCustomSession;
  const restored = readStoredSession();
  if (restored) {
    activeCustomSession = restored;
  }
  return activeCustomSession;
}

export function clearCustomSession(): void {
  activeCustomSession = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(CUSTOM_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const sess = getCustomSession();

  if (sess?.token) {
    headers.set('Authorization', `Bearer ${sess.token}`);
  } else {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      throw new Error('يجب تسجيل الدخول أولاً.');
    }
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
