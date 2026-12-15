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
  apiKey: "AIzaSyBcX9tKT0cV0hdOeIQd3XDhoXwT22x32sU",
  authDomain: "icp-tracker.firebaseapp.com",
  projectId: "icp-tracker",
  storageBucket: "icp-tracker.firebasestorage.app",
  messagingSenderId: "375532285934",
  appId: "1:375532285934:web:aed16af76ee0a39555e8ff"
};

export function isFirebaseConfigured(): boolean {
  return (
    Boolean(firebaseConfig.apiKey) &&
    Boolean(firebaseConfig.projectId) &&
    !firebaseConfig.apiKey.startsWith('REPLACE_WITH_') &&
    !firebaseConfig.projectId.startsWith('REPLACE_WITH_')
  );
}
