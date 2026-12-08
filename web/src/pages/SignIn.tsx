import { useState, type FormEvent } from "react";
import { api, type User } from "../api.ts";
import { Mark } from "../icons.tsx";

export function SignInPage({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!username || !password) return;
    setBusy(true);
    setError(null);
    try {
      onSignedIn((await api.signIn(username, password)).user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <div className="signin-glow" aria-hidden />
      <form className="signin-card" onSubmit={submit}>
        <span className="signin-mark"><Mark size={40} /></span>
        <h1>Lodestar</h1>
        <p>Welcome back. Sign in to listen.</p>
        <label className="field">
          <span>Username</span>
          <input id="username" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus value={username}
            onChange={(event) => setUsername(event.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input id="password" type="password" autoComplete="current-password" value={password}
            onChange={(event) => setPassword(event.target.value)} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="play-big wide" disabled={busy || !username || !password}>{busy ? "Signing in" : "Sign in"}</button>
      </form>
    </main>
  );
}
