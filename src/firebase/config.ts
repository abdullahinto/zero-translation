// ============================================================================
// Firebase Web Configuration
// ============================================================================
// Paste your real Firebase Web App credentials from the Firebase Console:
// Project Settings -> General -> Your apps -> SDK setup and configuration.
//
// The Firebase web config is public by design; security is enforced by
// Firestore security rules (see /firestore.rules).
// ============================================================================

export const ALLOWED_EMAIL = 'abdullahambalvi52@gmail.com';

export const firebaseConfig = {
  apiKey: 'REPLACE_WITH_YOUR_FIREBASE_API_KEY',
  authDomain: 'REPLACE_WITH_YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'REPLACE_WITH_YOUR_PROJECT_ID',
  storageBucket: 'REPLACE_WITH_YOUR_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'REPLACE_WITH_YOUR_MESSAGING_SENDER_ID',
  appId: 'REPLACE_WITH_YOUR_APP_ID',
};

export function isFirebaseConfigured(): boolean {
  return (
    Boolean(firebaseConfig.apiKey) &&
    Boolean(firebaseConfig.projectId) &&
    !firebaseConfig.apiKey.startsWith('REPLACE_WITH_') &&
    !firebaseConfig.projectId.startsWith('REPLACE_WITH_')
  );
}
