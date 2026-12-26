import { useState } from 'react';

const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState({ type: '', text: '' });

  async function handleSubmit(e) {
    e.preventDefault();
    setStatus({ type: '', text: '' });

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setStatus({ type: 'error', text: 'Please enter your email address.' });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setStatus({
          type: 'error',
          text: data.error || `Request failed (HTTP ${res.status}).`,
        });
        return;
      }

      setStatus({
        type: 'success',
        text: data.message || 'If an account with that email exists, a reset link has been sent.',
      });
      setEmail('');
    } catch {
      setStatus({
        type: 'error',
        text: 'Unable to reach the server. Please check if the backend is running.',
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={styles.page}>
      <div style={styles.card}>
        <h1 style={styles.brand}>Krikbuzz Live</h1>
        <h2 style={styles.title}>Forgot Password</h2>
        <p style={styles.subtitle}>
          Enter the email linked to your account and we&apos;ll send you a password reset link.
        </p>

        <form onSubmit={handleSubmit} style={styles.form}>
          <label style={styles.label} htmlFor="fp-email">
            Email Address
          </label>
          <input
            id="fp-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
            style={styles.input}
          />

          <button type="submit" disabled={loading} style={styles.button}>
            {loading ? 'Sending…' : 'Send Reset Link'}
          </button>
        </form>

        {status.text && (
          <div
            style={{
              ...styles.alert,
              ...(status.type === 'success' ? styles.alertSuccess : styles.alertError),
            }}
          >
            {status.text}
          </div>
        )}

        <div style={styles.footer}>
          <a href="/" style={styles.link}>
            ← Back to Krikbuzz Live
          </a>
        </div>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    background: '#09090b',
    color: '#f4f4f5',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  card: {
    width: '100%',
    maxWidth: '420px',
    background: '#18181b',
    border: '1px solid #27272a',
    borderRadius: '14px',
    padding: '28px',
    boxShadow: '0 20px 40px rgba(0, 0, 0, 0.45)',
  },
  brand: {
    margin: '0 0 6px',
    fontSize: '14px',
    fontWeight: 700,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: '#22c55e',
  },
  title: {
    margin: '0 0 8px',
    fontSize: '24px',
    fontWeight: 700,
    color: '#f4f4f5',
  },
  subtitle: {
    margin: '0 0 22px',
    fontSize: '14px',
    lineHeight: 1.5,
    color: '#a1a1aa',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  label: {
    fontSize: '13px',
    fontWeight: 500,
    color: '#d4d4d8',
  },
  input: {
    padding: '12px 14px',
    borderRadius: '8px',
    border: '1px solid #3f3f46',
    background: '#09090b',
    color: '#f4f4f5',
    fontSize: '14px',
    outline: 'none',
  },
  button: {
    marginTop: '6px',
    padding: '12px',
    borderRadius: '8px',
    border: 'none',
    background: '#22c55e',
    color: '#09090b',
    fontSize: '14px',
    fontWeight: 700,
    cursor: 'pointer',
  },
  alert: {
    marginTop: '16px',
    padding: '10px 12px',
    borderRadius: '8px',
    fontSize: '13px',
    lineHeight: 1.4,
  },
  alertSuccess: {
    background: 'rgba(34, 197, 94, 0.12)',
    border: '1px solid rgba(34, 197, 94, 0.35)',
    color: '#4ade80',
  },
  alertError: {
    background: 'rgba(239, 68, 68, 0.12)',
    border: '1px solid rgba(239, 68, 68, 0.35)',
    color: '#f87171',
  },
  footer: {
    marginTop: '20px',
    textAlign: 'center',
  },
  link: {
    fontSize: '13px',
    color: '#4ade80',
    textDecoration: 'none',
  },
};