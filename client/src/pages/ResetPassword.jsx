import { useState } from 'react';
import { ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export default function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get('token');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [status, setStatus] = useState({ type: '', text: '' });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setStatus({ type: '', text: '' });

    if (!token) {
      setStatus({ type: 'err', text: 'Invalid or missing reset token in URL.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setStatus({ type: 'err', text: 'Passwords do not match.' });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = await res.json();

      if (!res.ok) {
        setStatus({ type: 'err', text: data.error || 'Reset failed.' });
      } else {
        setStatus({ type: 'ok', text: data.message });
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch {
      setStatus({ type: 'err', text: 'Network error. Please try again.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="dot live" />
          Krikbuzz Live
        </div>
        <button
          type="button"
          className="btn"
          onClick={() => (window.location.href = '/')}
        >
          <ArrowLeft size={14} /> Home
        </button>
      </header>

      <main
        className="panel"
        style={{
          minHeight: 'calc(100vh - 90px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          className="card"
          style={{
            width: '100%',
            maxWidth: 420,
            padding: 24,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 40,
                height: 40,
                borderRadius: 10,
                background: 'var(--card-2, rgba(74, 222, 128, 0.12))',
                border: '1px solid var(--border, rgba(255,255,255,0.1))',
                color: 'var(--accent, #4ade80)',
                marginBottom: 12,
              }}
            >
              <KeyRound size={18} />
            </div>
            <h2 style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 700 }}>
              Reset Password
            </h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Choose a new password for your Krikbuzz Live account.
            </p>
          </div>

          {!token ? (
            <div className="msg-err">
              No reset token found. Please request a new password reset link.
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label
                  htmlFor="new-password"
                  style={{ fontSize: 13, fontWeight: 600, opacity: 0.9 }}
                >
                  New Password
                </label>
                <input
                  id="new-password"
                  className="input"
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label
                  htmlFor="confirm-password"
                  style={{ fontSize: 13, fontWeight: 600, opacity: 0.9 }}
                >
                  Confirm Password
                </label>
                <input
                  id="confirm-password"
                  className="input"
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  style={{ width: '100%', boxSizing: 'border-box' }}
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn primary"
                style={{ width: '100%', justifyContent: 'center', padding: '10px 14px' }}
              >
                <CheckCircle2 size={14} /> {loading ? 'Updating…' : 'Update Password'}
              </button>
            </form>
          )}

          {status.text && (
            <div className={status.type === 'ok' ? 'msg-ok' : 'msg-err'}>
              {status.text}
            </div>
          )}

          <button
            type="button"
            className="btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={() => (window.location.href = '/')}
          >
            <ArrowLeft size={14} /> Back to Login
          </button>
        </div>
      </main>
    </div>
  );
}