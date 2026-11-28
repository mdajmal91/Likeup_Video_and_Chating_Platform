import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { notify } from "../utils/feedback";
import "./Logout.css";

export default function Logout() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async () => {
    setIsLoggingOut(true);

    try {
      await logout();
    } catch (logoutError) {
      notify(logoutError.response?.data?.message || "Your local session was cleared, but the server did not confirm logout.", "error");
    }
    navigate("/login", { replace: true });
  };

  const handleCancel = () => {
    navigate(-1);
  };

  return (
    <div className="logout-page">
      <div className="logout-card">
        <div className="logout-icon">
          <LogOut size={36} />
        </div>

        <h1>Logout</h1>

        <p>
          Are you sure you want to logout from your LikeUp account?
        </p>

        <div className="logout-buttons">
          <button
            className="logout-confirm-btn"
            onClick={handleLogout}
            disabled={isLoggingOut}
          >
            <LogOut size={18} />
            Yes, Logout
          </button>

          <button
            className="logout-cancel-btn"
            onClick={handleCancel}
          >
            Cancel
          </button>
        </div>

        <div className="logout-security">
          <ShieldCheck size={16} />
          Your account data will remain safe.
        </div>
      </div>
    </div>
  );
}
