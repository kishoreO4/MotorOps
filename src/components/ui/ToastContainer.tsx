import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useApp } from '../../app/AppContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useApp();

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2">
      <AnimatePresence>
        {toasts.map((toast) => {
          const icon =
            toast.variant === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-[#4E9B2A]" />
            ) : toast.variant === 'warning' ? (
              <AlertTriangle className="h-4 w-4 text-[#D1602D]" />
            ) : toast.variant === 'error' ? (
              <XCircle className="h-4 w-4 text-[#C82820]" />
            ) : (
              <Info className="h-4 w-4 text-[#26343A]" />
            );

          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              className="pointer-events-auto flex items-start gap-3 rounded-lg border border-[#E3E9E4] bg-white px-3.5 py-3 shadow-md"
            >
              <div className="mt-0.5 shrink-0">{icon}</div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#26343A]">{toast.title}</p>
                {toast.description && (
                  <p className="mt-0.5 text-[11px] text-[#74817B]">{toast.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="rounded p-0.5 text-[#74817B] hover:bg-[#F1F4F1] hover:text-[#26343A]"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
