import { memo, useEffect, useState } from 'react';
import '../App.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const POLL_INTERVAL_MS = 50 * 1000;

const MatchCard = memo(function MatchCard({ match }) {
  const isLive = match.status === 'In play';
  return (
    <div className={`match-card ${isLive ? 'live' : ''}`}>
      <div className="match-meta">
        <span>{match.league} · {match.format}</span>
        <span className={`match-status ${isLive ? 'live' : ''}`}>
          {isLive ? '● LIVE' : match.status}
        </span>
      </div>

      <div className="team-list">
        <div className="team-row">
          <div className="team-info">
            {match.home.logo && <img src={match.home.logo} alt="" className="team-logo" />}
            <span className="team-name">{match.home.name}</span>
          </div>
          <span className="team-score">
            {match.home.score || '-'}{' '}
            {match.home.info ? <span className="team-overs">({match.home.info})</span> : null}
          </span>
        </div>

        <div className="team-row">
          <div className="team-info">
            {match.away.logo && <img src={match.away.logo} alt="" className="team-logo" />}
            <span className="team-name">{match.away.name}</span>
          </div>
          <span className="team-score">
            {match.away.score || '-'}{' '}
            {match.away.info ? <span className="team-overs">({match.away.info})</span> : null}
          </span>
        </div>
      </div>

      {match.report && <div className="match-report">{match.report}</div>}
    </div>
  );
});

export default function RealMatches() {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadMatches = (silent = false) => {
    if (silent && document.hidden) return;
    if (!silent) setLoading(true);
    setError('');
    fetch(`${API_BASE}/api/external/matches`)
      .then((r) => {
        if (!r.ok) throw new Error('Could not load live matches');
        return r.json();
      })
      .then((data) => setMatches(data.matches || []))
      .catch((err) => {
        if (!silent) setError(err.message);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  };

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) loadMatches(true);
    };
    loadMatches(false);
    const timer = setInterval(() => loadMatches(true), POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  if (loading) {
    return <div className="card muted">Loading real-time matches…</div>;
  }

  if (error) {
    return (
      <div className="card">
        <div className="msg-err" style={{ marginTop: 0 }}>{error}</div>
        <button className="btn" style={{ marginTop: 10 }} onClick={() => loadMatches(false)}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="real-wrap">
      <div className="real-header">
        <h2 className="real-title">Real Cricket Matches</h2>
        <button onClick={() => loadMatches(false)} className="btn">
          Refresh
        </button>
      </div>

      {matches.length === 0 ? (
        <div className="card muted">No matches found for today.</div>
      ) : (
        <div className="real-grid">
          {matches.map((m) => (
            <MatchCard key={m.id} match={m} />
          ))}
        </div>
      )}
    </div>
  );
}