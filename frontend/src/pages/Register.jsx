import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Camera, UserPlus, Eye, EyeOff } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import "./Auth.css";

export default function Register() {
  const navigate = useNavigate();
  const location = useLocation();
  const { register, loading } = useAuth();

  const [form, setForm] = useState({
    name: "",
    username: "",
    email: "",
    phone: "",
    password: "",
    confirmPassword: "",
    profilePhoto: "",
  });

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const change = (e) => {
    setForm((old) => ({
      ...old,
      [e.target.name]: e.target.value,
    }));
    setError("");
  };

  const handlePhoto = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("Please select an image file.");
      return;
    }

    if (file.size > 1024 * 1024) {
      setError("Demo profile photo must be under 1 MB.");
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      const image = String(reader.result || "");
      setPreview(image);
      setForm((old) => ({ ...old, profilePhoto: image }));
      setError("");
    };

    reader.onerror = () => setError("Could not read selected image.");
    reader.readAsDataURL(file);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (form.name.trim().length < 2) {
      return setError("Please enter your full name.");
    }

    if (!/^[a-zA-Z0-9._]{3,20}$/.test(form.username)) {
      return setError("Username must be 3-20 characters. Use letters, numbers, dot or underscore.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      return setError("Please enter a valid email address.");
    }

    if (!/^\d{10}$/.test(form.phone)) {
      return setError("Mobile number must contain 10 digits.");
    }

    if (form.password.length < 8) {
      return setError("Password must contain at least 8 characters.");
    }

    if (form.password !== form.confirmPassword) {
      return setError("Passwords do not match.");
    }

    try {
      await register(form);
      setSuccess("Account created! You are now signed in.");
      navigate(location.state?.from?.pathname || "/", { replace: true });
    } catch (err) {
      setError(err.message || "Registration failed.");
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card auth-register-card">
        <Link to="/" className="auth-brand">Like<span>up</span></Link>

        <div className="auth-heading">
          <h1>Create your account</h1>
          <p>Join Likeup and connect with your community.</p>
        </div>

        <form onSubmit={submit} className="auth-form">
          <div className="auth-photo-picker">
            <div className="auth-avatar-preview">
              {preview ? (
                <img src={preview} alt="Profile preview" />
              ) : (
                <Camera size={28} />
              )}
            </div>

            <label className="auth-photo-label">
              <Camera size={16} /> Add Profile Photo
              <input
                type="file"
                accept="image/*"
                onChange={handlePhoto}
                hidden
              />
            </label>
            <small>Optional · Maximum 1 MB for this demo</small>
          </div>

          <label>
            Full Name
            <input
              name="name"
              value={form.name}
              onChange={change}
              placeholder="Enter your full name"
              autoComplete="name"
              required
            />
          </label>

          <label>
            Username
            <input
              name="username"
              value={form.username}
              onChange={change}
              placeholder="Choose a username"
              autoComplete="username"
              required
            />
          </label>

          <label>
            Email Address
            <input
              type="email"
              name="email"
              value={form.email}
              onChange={change}
              placeholder="Enter your email"
              autoComplete="email"
              required
            />
          </label>

          <label>
            Mobile Number
            <input
              name="phone"
              value={form.phone}
              onChange={(e) => setForm((old) => ({
                ...old,
                phone: e.target.value.replace(/\D/g, "").slice(0, 10),
              }))}
              placeholder="10 digit mobile number"
              inputMode="numeric"
              autoComplete="tel"
              required
            />
          </label>

          <label>
            Password
            <div className="auth-password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                value={form.password}
                onChange={change}
                placeholder="Create password"
                autoComplete="new-password"
                aria-invalid={Boolean(error)}
                minLength={8}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          <label>
            Confirm Password
            <div className="auth-password-wrap">
              <input
                type={showConfirmPassword ? "text" : "password"}
                name="confirmPassword"
                value={form.confirmPassword}
                onChange={change}
                placeholder="Confirm password"
                autoComplete="new-password"
                aria-invalid={Boolean(error)}
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((visible) => !visible)}
                aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                aria-pressed={showConfirmPassword}
              >
                {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          {error && <div className="auth-message auth-error" role="alert">{error}</div>}
          {success && <div className="auth-message auth-success" role="status">{success}</div>}

          <button className="auth-primary-button" disabled={loading || Boolean(success)}>
            <UserPlus size={18} />
            {loading ? "Creating account..." : success ? "Account Created" : "Create Account"}
          </button>
        </form>

        <p className="auth-footer">
          Already have an account? <Link to="/login">Login</Link>
        </p>
      </div>
    </div>
  );
}
