# Zero Translation

A personal 90-day American English writing gym built as an installable Progressive Web App (PWA) with React, Vite, TypeScript, Tailwind CSS, Firebase (Auth + Firestore offline persistence), Recharts, and client-side `@google/genai`.

## Zero Environment Variables Required

This app runs cleanly on Vercel, Netlify, or localhost with **zero server-side environment variables**:

1. **Firebase Web Config** lives directly in `src/firebase/config.ts` (public client SDK keys).
2. **Gemini API Key** is entered in the in-app **Settings** tab and stored only in your browser's `localStorage` (`zt_gemini_key`).

## Local Development

```bash
npm install
npm run dev
```

Production build check:

```bash
npm run build
```

## Deploy to Vercel (Recommended)

1. Push this repository to GitHub.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository.
3. Confirm the auto-detected build settings:
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Leave Environment Variables empty and click **Deploy**.

### Required Post-Deploy Step: Firebase Authorized Domains

Google Sign-In will fail on your new Vercel domain until you authorize it in Firebase:

1. Open [Firebase Console](https://console.firebase.google.com/) → select your project.
2. Go to **Authentication → Settings → Authorized domains**.
3. Click **Add domain** and paste your Vercel URL (e.g., `zero-translation.vercel.app`, without `https://`).
4. Save and refresh your deployed app.

### Firestore Security Rules

Ensure your project's Firestore rules restrict access strictly to your Google account:

```firestore
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isOwner(uid) {
      return request.auth != null
        && request.auth.uid == uid
        && request.auth.token.email == 'abdullahambalvi52@gmail.com';
    }

    match /users/{uid}/{document=**} {
      allow read, write: if isOwner(uid);
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

## Install on Android / iPhone (PWA)

- **Android (Chrome):** Open your deployed HTTPS URL → tap **Install** in the header/Settings (or Chrome menu → *Install app*). It opens full-screen (`standalone`).
- **iPhone (Safari):** Open your deployed HTTPS URL → tap **Share** → **Add to Home Screen**.
