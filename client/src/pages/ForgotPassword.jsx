import { useState } from 'react';
import { ArrowLeft, Mail, Send } from 'lucide-react';

const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export default function ForgotPassword({ onBackToLogin }) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState({ type: '', text: '' });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setStatus({ type: '', text: '' });

    try {
      const res = await fetch(`${API_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();

      if (!res.ok) {
        setStatus({ type: 'err', text: data.error || 'Something went wrong.' });
      } else {
        setStatus({ type: 'ok', text: data.message });
        setEmail('');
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
          onClick={onBackToLogin || (() => (window.location.href = '/'))}
        >
          <ArrowLeft size={14} /> Back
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
              <Mail size={18} />
            </div>
            <h2 style={{ margin: '0 0 6px', fontSize: 20, fontWeight: 700 }}>
              Forgot Password
            </h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Enter your registered email address and we&apos;ll send you a reset link.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label
                htmlFor="forgot-email"
                style={{ fontSize: 13, fontWeight: 600, opacity: 0.9 }}
              >
                Email address
              </label>
              <input
                id="forgot-email"
                className="input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                style={{ width: '100%', boxSizing: 'border-box' }}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn primary"
              style={{ width: '100%', justifyContent: 'center', padding: '10px 14px' }}
            >
              <Send size={14} /> {loading ? 'Sending…' : 'Send Reset Link'}
            </button>
          </form>

          {status.text && (
            <div className={status.type === 'ok' ? 'msg-ok' : 'msg-err'}>
              {status.text}
            </div>
          )}

          <button
            type="button"
            className="btn"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={onBackToLogin || (() => (window.location.href = '/'))}
          >
            <ArrowLeft size={14} /> Back to Login
          </button>
        </div>
      </main>
    </div>
  );
}