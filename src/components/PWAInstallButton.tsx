import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSModal, setShowIOSModal] = useState(false);

  if (isInstalled || (!isInstallable && !isIOS)) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await promptInstall();
    } else if (isIOS) {
      setShowIOSModal(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Install Zero Translation app"
        className={
          compact
            ? 'inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap'
            : 'inline-flex min-h-[44px] items-center gap-2 rounded-md bg-amber-500 px-4 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap'
        }
      >
        <Download className="h-3.5 w-3.5" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>

      {showIOSModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-lg border border-slate-800 bg-[#111824] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-100">
                Install Zero Translation
              </h3>
              <button
                type="button"
                onClick={() => setShowIOSModal(false)}
                aria-label="Close install instructions"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded text-slate-400 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Add Zero Translation to your home screen for full-screen training:
            </p>
            <ol className="list-decimal list-inside space-y-2 text-xs text-slate-200">
              <li>
                Tap the <Share className="inline h-3.5 w-3.5 text-amber-400 mx-0.5" />{' '}
                <span className="font-semibold">Share</span> button in Safari.
              </li>
              <li>
                Scroll down and tap <span className="font-semibold">Add to Home Screen</span>.
              </li>
              <li>
                Tap <span className="font-semibold">Add</span> to open full-screen.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSModal(false)}
              className="w-full min-h-[44px] rounded-md bg-amber-500 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
