"use client";

import { useEffect, useState, type FormEvent } from "react";

type Props = {
  mode: "request" | "reset";
  contactEmail: string;
  token?: string;
};

export function AdminPasswordRecovery({ mode, contactEmail, token = "" }: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    if (mode === "reset" && token) {
      window.history.replaceState(null, "", "/admin/reset-password");
    }
  }, [mode, token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "request"
            ? { action: "request", email }
            : { action: "complete", token, password, confirmPassword },
        ),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string; success?: boolean };
      if (!response.ok || !data.success) throw new Error(data.error ?? "Password recovery could not be completed.");
      if (mode === "request") {
        setNotice(data.message ?? "If this email belongs to an active manager account, reset instructions will be sent.");
      } else {
        setComplete(true);
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Password recovery could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  const contactLink = contactEmail ? (
    <a href={`mailto:${contactEmail}?subject=${encodeURIComponent("Sunrise Motel manager portal access")}`}>{contactEmail}</a>
  ) : (
    <span>the motel administrator</span>
  );

  return (
    <main className="admin-auth-page">
      <section className="admin-auth-card" aria-labelledby="password-recovery-title">
        <span className="admin-badge">MANAGER PORTAL</span>
        {mode === "request" ? (
          <>
            <h1 id="password-recovery-title">Reset your password</h1>
            <p>Enter the email address on your manager account. We’ll email a secure reset link when the address belongs to an active account.</p>
            {notice ? <div className="admin-auth-notice" role="status">{notice}</div> : null}
            {error ? <div className="admin-auth-error" role="alert">{error}</div> : null}
            <form onSubmit={submit} className="admin-modal-form">
              <label>
                <span>Manager account email</span>
                <input
                  required
                  maxLength={180}
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </label>
              <button className="admin-btn admin-btn-primary" type="submit" disabled={busy}>
                {busy ? "Sending…" : "Email me a reset link"}
              </button>
            </form>
            <p className="admin-auth-links">
              If you don’t receive an email, or you need a new account invitation, contact an administrator at {contactLink}.
            </p>
          </>
        ) : complete ? (
          <>
            <h1 id="password-recovery-title">Password updated</h1>
            <p>Your password has been changed and existing manager portal sessions have been signed out.</p>
            <a className="admin-btn admin-btn-primary" href="/admin?login=1">Return to manager sign-in</a>
          </>
        ) : (
          <>
            <h1 id="password-recovery-title">Choose a new password</h1>
            <p>Use at least 8 characters. This secure link can only be used once.</p>
            {!token ? <div className="admin-auth-error" role="alert">This reset link is incomplete or expired. Request a new one below.</div> : null}
            {error ? <div className="admin-auth-error" role="alert">{error}</div> : null}
            {token ? (
              <form onSubmit={submit} className="admin-modal-form">
                <label>
                  <span>New password</span>
                  <input
                    required
                    minLength={8}
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
                <label>
                  <span>Confirm new password</span>
                  <input
                    required
                    minLength={8}
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                  />
                </label>
                <button className="admin-btn admin-btn-primary" type="submit" disabled={busy}>
                  {busy ? "Updating…" : "Update password"}
                </button>
              </form>
            ) : null}
            <p className="admin-auth-links">
              <a href="/admin/forgot-password">Request another reset link</a> or contact an administrator at {contactLink}.
            </p>
          </>
        )}
        <p className="admin-auth-links"><a href="/admin?login=1">Back to manager sign-in</a></p>
      </section>
    </main>
  );
}
