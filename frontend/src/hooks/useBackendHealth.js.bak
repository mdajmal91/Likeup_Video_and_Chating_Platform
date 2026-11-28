import { useCallback, useEffect, useRef, useState } from "react";
import api from "../utils/api";

const nextDelay = (attempt) => Math.min(2000 * (2 ** Math.max(0, attempt - 1)), 30000);

export default function useBackendHealth() {
  const [health, setHealth] = useState({ db: "checking", r2: "unknown", storageDriverActive: "local", backendDown: false, visible: false, storageNotice: false, error: "" });
  const failures = useRef(0);
  const retryAttempt = useRef(0);
  const outage = useRef(false);
  const active = useRef(false);
  const timer = useRef(null);
  const checking = useRef(false);

  const poll = useCallback(async function pollHealth() {
    if (!active.current || checking.current) return;
    checking.current = true;
    let delay;
    try {
      const { data } = await api.get("/health", { timeout: 4000 });
      const db = data?.db || data?.database?.status || "disconnected";
      const healthy = data?.ready === true || (data?.success === true && db === "connected");
      checking.current = false;
      retryAttempt.current = healthy ? 0 : retryAttempt.current + 1;
      failures.current = healthy ? 0 : failures.current + 1;
      const r2 = data?.r2 || "unknown";
      const storageNotice = ["degraded", "down"].includes(r2);
      const visible = failures.current >= 3 || storageNotice;
      if (visible) outage.current = true;
      setHealth({
        db,
        r2,
        storageDriverActive: data?.storageDriverActive || "unknown",
        backendDown: false,
        visible,
        storageNotice,
        error: healthy ? "" : data?.message || "Database connection is not ready.",
      });
      if (healthy && outage.current) {
        outage.current = false;
        window.dispatchEvent(new Event("likeup-backend-recovered"));
      }
      delay = healthy ? 60000 : nextDelay(retryAttempt.current);
    } catch (error) {
      checking.current = false;
      failures.current += 1;
      retryAttempt.current += 1;
      const status = error.response?.status;
      const responseData = error.response?.data;
      const databaseUnavailable = status === 503;
      const db = responseData?.db || responseData?.database || "disconnected";
      const visible = failures.current >= 3;
      if (visible) outage.current = true;
      setHealth({
        db,
        r2: "unknown",
        storageDriverActive: "unknown",
        backendDown: !databaseUnavailable && !status,
        visible,
        storageNotice: false,
        error: responseData?.message || (databaseUnavailable
          ? "MongoDB is unavailable. The backend is retrying the connection."
          : error?.message || "Readiness request failed."),
      });
      delay = nextDelay(retryAttempt.current);
    }
    if (active.current) timer.current = window.setTimeout(pollHealth, delay);
  }, []);

  useEffect(() => {
    active.current = true;
    void poll();
    return () => {
      active.current = false;
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [poll]);

  const retry = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    retryAttempt.current = 0;
    void poll();
  }, [poll]);

  return { ...health, retry, healthUrl: `${window.location.origin}/api/health` };
}
