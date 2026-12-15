import React from 'react';
import { isFirebaseConfigured } from '../firebase/config';

interface SignInScreenProps {
  onSignIn: () => Promise<void>;
  loading: boolean;
  error: string | null;
}

export const SignInScreen: React.FC<SignInScreenProps> = ({
  onSignIn,
  loading,
  error,
}) => {
  const configured = isFirebaseConfigured();

  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#090D14] px-5 py-12">
      <div className="w-full max-w-md border border-slate-800 bg-[#111824] rounded-lg p-8 sm:p-10">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
          Zero Translation
        </h1>
        <p className="mt-2 text-sm text-slate-400 leading-relaxed">
          90-day English writing training log. Direct production, measured timing, no translation.
        </p>

        <div className="mt-6 flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500">
          <span>Sprint Dec 18 – Jan 16</span>
          <span aria-hidden="true">·</span>
          <span>105 min / day</span>
          <span aria-hidden="true">·</span>
          <span>PKT 05:00 boundary</span>
        </div>

        <div className="mt-8">
          <button
            type="button"
            onClick={onSignIn}
            disabled={loading}
            className="w-full min-h-[48px] flex items-center justify-center gap-3 rounded-md bg-amber-500 px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:opacity-60 whitespace-nowrap"
          >
            <svg
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <path d="M21.805 10.023h-9.805v3.954h5.617c-.242 1.29-.976 2.383-2.078 3.117v2.586h3.36c1.965-1.809 3.097-4.477 3.097-7.648 0-.672-.066-1.348-.191-2.009z" />
              <path d="M12 22c2.758 0 5.07-.914 6.762-2.477l-3.36-2.586c-.918.617-2.094.98-3.402.98-2.621 0-4.844-1.77-5.637-4.148H2.89v2.668C4.574 19.777 8.02 22 12 22z" />
              <path d="M6.363 13.77a5.996 5.996 0 0 1 0-3.54V7.562H2.89a9.997 9.997 0 0 0 0 8.875l3.473-2.668z" />
              <path d="M12 6.082c1.496 0 2.84.516 3.898 1.527l2.926-2.926C17.062 3.047 14.75 2 12 2 8.02 2 4.574 4.223 2.89 7.562l3.473 2.668C7.156 7.852 9.379 6.082 12 6.082z" />
            </svg>
            <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-md border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}

        {!configured && (
          <div className="mt-6 border-t border-slate-800 pt-5 text-xs leading-relaxed text-slate-400">
            <p className="font-medium text-slate-300">Firebase config placeholder detected</p>
            <p className="mt-1">
              Paste your Firebase Web App credentials into{' '}
              <code className="font-mono text-amber-400">src/firebase/config.ts</code> to enable
              Google sign-in and Firestore sync.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
