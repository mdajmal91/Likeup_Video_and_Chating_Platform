import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

const TOAST_DURATION = 3600;

export default function GlobalFeedback() {
  const [toasts, setToasts] = useState([]);
  const [confirmation, setConfirmation] = useState(null);
  const confirmButtonRef = useRef(null);
  const confirmDialogRef = useRef(null);
  const confirmationRef = useRef(null);
  const previousFocusRef = useRef(null);

  const finishConfirmation = useCallback((accepted) => {
    const activeConfirmation = confirmationRef.current;
    if (!activeConfirmation) return;
    confirmationRef.current = null;
    setConfirmation(null);
    activeConfirmation.resolve(accepted);
    window.requestAnimationFrame(() => previousFocusRef.current?.focus?.());
  }, []);

  useEffect(() => {
    const timers = new Map();
    const handleToast = (event) => {
      const toast = event.detail;
      if (!toast?.message) return;
      setToasts((current) => [...current, toast].slice(-4));
      timers.set(toast.id, window.setTimeout(() => {
        setToasts((current) => current.filter((item) => item.id !== toast.id));
        timers.delete(toast.id);
      }, TOAST_DURATION));
    };
    const handleConfirm = (event) => {
      const next = event.detail;
      if (typeof next?.resolve !== "function") return;
      if (confirmationRef.current) confirmationRef.current.resolve(false);
      previousFocusRef.current = document.activeElement;
      confirmationRef.current = next;
      setConfirmation(next);
    };
    window.addEventListener("likeup-toast", handleToast);
    window.addEventListener("likeup-confirm", handleConfirm);
    return () => {
      window.removeEventListener("likeup-toast", handleToast);
      window.removeEventListener("likeup-confirm", handleConfirm);
      timers.forEach((timer) => window.clearTimeout(timer));
      confirmationRef.current?.resolve(false);
      confirmationRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!confirmation) return undefined;
    confirmButtonRef.current?.focus();
    const closeOnEscape = (event) => {
      if (event.key === "Escape") finishConfirmation(false);
      if (event.key !== "Tab") return;
      const focusable = confirmDialogRef.current?.querySelectorAll("button:not(:disabled)");
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [confirmation, finishConfirmation]);

  function dismissToast(id) {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }

  return (
    <>
      <div className="global-toast-stack" aria-live="polite" aria-relevant="additions removals">
        {toasts.map((toast) => {
          const Icon = toast.type === "success"
            ? CheckCircle2
            : toast.type === "error" ? AlertCircle : Info;
          return (
            <div className={`global-toast is-${toast.type || "info"}`} key={toast.id} role={toast.type === "error" ? "alert" : "status"}>
              <Icon size={18} aria-hidden="true" />
              <span>{toast.message}</span>
              <button type="button" aria-label="Dismiss notification" onClick={() => dismissToast(toast.id)}>
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>

      {confirmation && (
        <div className="global-confirm-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) finishConfirmation(false);
        }}>
          <section
            className="global-confirm-dialog"
            ref={confirmDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="global-confirm-title"
            aria-describedby="global-confirm-message"
          >
            <h2 id="global-confirm-title">{confirmation.title}</h2>
            <p id="global-confirm-message">{confirmation.message}</p>
            <div className="global-confirm-actions">
              <button type="button" className="secondary-button" onClick={() => finishConfirmation(false)}>
                {confirmation.cancelLabel}
              </button>
              <button
                type="button"
                ref={confirmButtonRef}
                className={confirmation.destructive ? "global-confirm-danger" : "primary-button"}
                onClick={() => finishConfirmation(true)}
              >
                {confirmation.confirmLabel}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
