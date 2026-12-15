import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { firebaseConfig, isFirebaseConfigured } from './config';

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let firebaseDb: Firestore | null = null;
let persistenceMode: 'multi-tab' | 'single-tab' | 'memory' | 'unconfigured' = 'unconfigured';

function initFirebaseIfConfigured(): void {
  if (!isFirebaseConfigured()) {
    persistenceMode = 'unconfigured';
    return;
  }

  if (firebaseApp && firebaseAuth && firebaseDb) {
    return;
  }

  const existingApps = getApps();
  if (existingApps.length > 0) {
    firebaseApp = existingApps[0];
    firebaseAuth = getAuth(firebaseApp);
    firebaseDb = getFirestore(firebaseApp);
    if (persistenceMode === 'unconfigured') {
      persistenceMode = 'multi-tab';
    }
    return;
  }

  firebaseApp = initializeApp(firebaseConfig);
  firebaseAuth = getAuth(firebaseApp);

  try {
    firebaseDb = initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
    persistenceMode = 'multi-tab';
  } catch {
    try {
      firebaseDb = initializeFirestore(firebaseApp, {
        localCache: persistentLocalCache({
          tabManager: persistentSingleTabManager({ forceOwnership: false }),
        }),
      });
      persistenceMode = 'single-tab';
    } catch {
      firebaseDb = getFirestore(firebaseApp);
      persistenceMode = 'memory';
    }
  }
}

initFirebaseIfConfigured();

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function getFirebaseAuth(): Auth {
  initFirebaseIfConfigured();
  if (!firebaseAuth) {
    throw new Error('Firebase is not configured. Paste your Firebase web config into src/firebase/config.ts.');
  }
  return firebaseAuth;
}

export function getFirebaseDb(): Firestore {
  initFirebaseIfConfigured();
  if (!firebaseDb) {
    throw new Error('Firebase is not configured. Paste your Firebase web config into src/firebase/config.ts.');
  }
  return firebaseDb;
}

export function getPersistenceMode(): 'multi-tab' | 'single-tab' | 'memory' | 'unconfigured' {
  return persistenceMode;
}

export async function signInWithGoogle(): Promise<User> {
  const auth = getFirebaseAuth();
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function signOutUser(): Promise<void> {
  if (!firebaseAuth) return;
  await firebaseSignOut(firebaseAuth);
}

export function subscribeToAuth(callback: (user: User | null) => void): () => void {
  initFirebaseIfConfigured();
  if (!firebaseAuth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(firebaseAuth, callback);
}
