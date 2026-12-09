import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

let cachedApp: FirebaseApp | null = null;

export function isFirebaseAuthEnabled(): boolean {
  const cfg = firebaseConfig as Record<string, unknown>;
  return Boolean(
    cfg &&
      typeof cfg.apiKey === 'string' &&
      cfg.apiKey.length > 0 &&
      typeof cfg.projectId === 'string' &&
      cfg.projectId.length > 0 &&
      cfg.projectId !== 'remixed-project-id'
  );
}

function getFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  const existing = getApps();
  cachedApp = existing.length > 0 ? existing[0] : initializeApp(firebaseConfig);
  return cachedApp;
}

export async function signInWithGooglePopup(): Promise<{
  idToken: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}> {
  if (!isFirebaseAuthEnabled()) {
    throw new Error('Autenticação Google via Firebase não configurada.');
  }
  const app = getFirebaseApp();
  const auth = getAuth(app);
  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.setCustomParameters({ prompt: 'select_account' });

  const result = await signInWithPopup(auth, provider);
  const idToken = await result.user.getIdToken(true);
  const email = result.user.email;
  const displayName = result.user.displayName;
  const photoURL = result.user.photoURL;

  // Backend manages INCONCHAT's own session token, so sign out the transient Firebase client cache
  signOut(auth).catch(() => {});

  return { idToken, email, displayName, photoURL };
}
