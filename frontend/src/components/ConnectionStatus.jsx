import { useState } from "react";
import useBackendHealth from "../hooks/useBackendHealth";

export default function ConnectionStatus() {
  const health = useBackendHealth();
  const [showDetails, setShowDetails] = useState(false);
  if (!health.visible) return null;

  const storageOnly = health.storageNotice && health.db === "connected";
  const message = storageOnly
    ? "Media storage is syncing"
    : health.backendDown ? "Server connection unavailable" : `Database ${health.db || "connection"}`;

  return (
    <aside className="connection-banner" role="status" aria-live="polite">
      <span className="connection-status-dot" aria-hidden="true" />
      <button type="button" className="connection-details-toggle" onClick={() => setShowDetails((shown) => !shown)} aria-expanded={showDetails}>
        {storageOnly ? message : `Connection issue · ${showDetails ? "Hide" : "Details"}`}
      </button>
      {showDetails && (
        <span className="connection-banner-details">
          <strong className="connection-banner-message">{message}{storageOnly ? ". Uploads continue locally and will sync automatically." : "; retrying automatically."}</strong>
          <span>{storageOnly ? `R2: ${health.r2}; active storage: ${health.storageDriverActive}.` : health.error}</span>
          <a href={health.healthUrl} target="_blank" rel="noreferrer">{health.healthUrl}</a>
          {!storageOnly && <button type="button" className="secondary-button" onClick={health.retry}>Retry now</button>}
        </span>
      )}
    </aside>
  );
}
