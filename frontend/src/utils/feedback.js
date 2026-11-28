export function notify(message, type = "info") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("likeup-toast", {
    detail: {
      id: `${Date.now()}-${Math.random()}`,
      message: String(message || ""),
      type,
    },
  }));
}

export function confirmAction(message, options = {}) {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Confirmation dialogs are only available in the browser."));
  }

  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent("likeup-confirm", {
      detail: {
        message: String(message || "Are you sure?"),
        title: options.title || "Please confirm",
        confirmLabel: options.confirmLabel || "Confirm",
        cancelLabel: options.cancelLabel || "Cancel",
        destructive: Boolean(options.destructive),
        resolve,
      },
    }));
  });
}
