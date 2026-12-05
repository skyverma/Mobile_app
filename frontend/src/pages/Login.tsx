import { Eye, EyeOff, Lock, UserRound } from "lucide-react";
import { FormEvent, useState } from "react";
import { Navigate } from "react-router-dom";
import { ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";

export function LoginPage() {
  const { ready, token, login } = useAuth();
  const [username, setUsername] = useState("owner");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (ready && token) return <Navigate to="/" replace />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username.trim(), password, remember);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-trinity-navy p-12 text-white lg:flex">
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-trinity-yellow text-2xl font-bold text-trinity-navy">D</div>
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-trinity-yellow">DeZora Mobile</p>
          <h1 className="mt-3 max-w-md text-4xl font-bold leading-tight">Sales, EMI and customers in one simple desk.</h1>
          <p className="mt-4 max-w-md text-white/75">Speak a sale, check the form, and the EMI dates are ready. Reminders go out two days before each due date.</p>
        </div>
        <p className="text-sm text-white/50">Owner access only</p>
      </section>
      <section className="grid place-items-center bg-trinity-paper px-4 py-10">
        <form onSubmit={onSubmit} className="w-full max-w-md rounded-3xl bg-white p-8 shadow-card">
          <p className="text-sm font-semibold text-trinity-blue">DeZora Mobile</p>
          <h2 className="mt-1 text-2xl font-bold text-trinity-navy">Owner sign in</h2>
          <p className="mt-1 text-sm text-trinity-muted">Use the shop login. The session closes after 30 quiet minutes.</p>
          <label className="mt-6 block text-sm font-semibold text-trinity-ink">
            Username
            <span className="mt-2 flex items-center gap-2 rounded-2xl border border-black/10 px-3">
              <UserRound size={18} className="text-trinity-faint" />
              <input className="w-full py-3 outline-none" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
            </span>
          </label>
          <label className="mt-4 block text-sm font-semibold text-trinity-ink">
            Password
            <span className="mt-2 flex items-center gap-2 rounded-2xl border border-black/10 px-3">
              <Lock size={18} className="text-trinity-faint" />
              <input
                className="w-full py-3 outline-none"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
              />
              <button type="button" className="text-trinity-muted" onClick={() => setShowPassword((value) => !value)} aria-label="Show password">
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
          </label>
          <label className="mt-4 flex items-center gap-2 text-sm text-trinity-muted">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="accent-trinity-blue" />
            Remember this device
          </label>
          {error && <p className="mt-4 rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button disabled={busy} className="mt-6 w-full rounded-2xl bg-trinity-yellow py-3 font-bold text-trinity-ink disabled:opacity-60">
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <p className="mt-4 text-center text-xs text-trinity-faint">First login: owner / dezora123</p>
        </form>
      </section>
    </div>
  );
}
