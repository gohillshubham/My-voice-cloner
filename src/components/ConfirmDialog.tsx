import { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { ConfirmationRequest } from '../types/studio';

interface ConfirmDialogProps {
  request: ConfirmationRequest | null;
  onClose: () => void;
}

export function ConfirmDialog({ request, onClose }: ConfirmDialogProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!request) return null;

  const handleConfirm = async () => {
    setIsBusy(true);
    setError(null);
    try {
      await request.onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed. Please try again.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[#262A33] bg-[#16181D] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                request.destructive
                  ? 'border-[#DC2626]/40 bg-[#DC2626]/10 text-[#F87171]'
                  : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <h2 id="confirm-dialog-title" className="text-base font-semibold text-[#F3F4F6]">
              {request.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-md p-1.5 text-[#9CA3AF] transition-colors hover:bg-[#1D2028] hover:text-[#F3F4F6] disabled:opacity-40"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[#9CA3AF]">{request.description}</p>

        {request.itemName && (
          <div className="mt-3 rounded-lg border border-[#262A33] bg-[#0E0F12] px-3.5 py-2.5 font-mono text-xs text-[#F3F4F6]">
            {request.itemName}
          </div>
        )}

        {error && (
          <p className="mt-3 text-xs text-[#F87171]" role="alert">
            {error}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-lg border border-[#262A33] bg-transparent px-4 py-2 text-sm font-medium text-[#F3F4F6] transition-colors hover:bg-[#1D2028] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isBusy}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
              request.destructive
                ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                : 'bg-[#F59E0B] text-[#0E0F12] hover:bg-[#D97706]'
            }`}
          >
            {isBusy ? 'Working…' : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
