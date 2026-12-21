import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  LogIn,
  LogOut,
  MessageSquare,
  Send,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { api, getStoredUser, setAuth } from './api';

const DEMO_MATCH_ID = 'demo';

function ballBadge(b) {
  if (b.is_wicket || b.isWicket) return { label: 'W', cls: 'wicket' };
  const extra = b.extra_type || b.extraType;
  if (extra) return { label: extra === 'wide' ? 'Wd' : 'Nb', cls: 'extra' };
  const runs = b.runs_off_bat ?? b.runsOffBat ?? 0;
  if (runs === 4) return { label: '4', cls: 'four' };
  if (runs === 6) return { label: '6', cls: 'six' };
  return { label: String(runs), cls: '' };
}

function normalizeBall(b) {
  return {
    seq: b.seq,
    innings: b.innings,
    over: b.over ?? b.over_num,
    ballInOver: b.ballInOver ?? b.ball_in_over,
    isLegal: b.isLegal ?? b.is_legal,
    runsOffBat: b.runsOffBat ?? b.runs_off_bat ?? 0,
    totalRuns: b.totalRuns ?? b.total_runs ?? 0,
    isWicket: b.isWicket ?? b.is_wicket ?? false,
    extraType: b.extraType ?? b.extra_type ?? null,
    batter: b.batter,
    bowler: b.bowler,
    commentary: b.commentary,
  };
}

function formatStartTime(dt) {
  if (!dt) return 'TBA';
  const parsed = new Date(dt.endsWith('Z') ? dt : `${dt}Z`);
  if (Number.isNaN(parsed.getTime())) return dt;
  return parsed.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function App() {
  const [user, setUser] = useState(() => getStoredUser());
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [tab, setTab] = useState('feed');
  const [connected, setConnected] = useState(false);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chat, setChat] = useState([]);

  const [liveMatches, setLiveMatches] = useState([]);
  const [upcomingMatches, setUpcomingMatches] = useState([]);
  const [selectedMatch, setSelectedMatch] = useState(null); // null = demo simulator

  const activeMatchId = selectedMatch ? selectedMatch.id : DEMO_MATCH_ID;

  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [predStatus, setPredStatus] = useState({ type: '', text: '' });

  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState('');

  const [question, setQuestion] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [askBusy, setAskBusy] = useState(false);

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);

  const refreshLeaderboard = (matchId = activeMatchId) => {
    api.getLeaderboard(matchId).then((d) => setLeaderboard(d.leaderboard || [])).catch(() => {});
  };

  // Poll real live & upcoming matches every 5 minutes
  useEffect(() => {
    const load = () =>
      api.getLiveMatches()
        .then((d) => {
          const live = d.live || d.matches || [];
          const upcoming = d.upcoming || [];
          setLiveMatches(live);
          setUpcomingMatches(upcoming);
          setSelectedMatch((prev) => {
            if (!prev) return null;
            return live.find((m) => m.id === prev.id) || upcoming.find((m) => m.id === prev.id) || prev;
          });
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // Reload balls, chat, leaderboard & WebSocket whenever activeMatchId changes
  useEffect(() => {
    let active = true;
    let reconnectTimer = null;
    lastSeqRef.current = 0;
    setBalls([]);
    setChat([]);
    setLeaderboard([]);
    setAskAnswer('');
    setPredStatus({ type: '', text: '' });

    if (activeMatchId === DEMO_MATCH_ID) {
      api.getBalls(activeMatchId, 0).then((d) => {
        if (!active) return;
        const list = (d.balls || []).map(normalizeBall);
        setBalls(list);
        if (list.length > 0) lastSeqRef.current = list[list.length - 1].seq;
      }).catch(() => {});
    }

    api.getChat(activeMatchId).then((d) => {
      if (active) setChat(d.messages || []);
    }).catch(() => {});

    refreshLeaderboard(activeMatchId);

    function connect() {
      if (!active) return;
      const ws = new WebSocket(api.getWsUrl(activeMatchId, lastSeqRef.current));
      wsRef.current = ws;

      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (active) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
      ws.onerror = () => ws.close();

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'ball' && activeMatchId === DEMO_MATCH_ID) {
            const incoming = normalizeBall(msg);
            lastSeqRef.current = Math.max(lastSeqRef.current, incoming.seq);
            setBalls((prev) => {
              if (prev.some((b) => b.seq === incoming.seq)) return prev;
              if (prev.length > 0 && incoming.seq < prev[prev.length - 1].seq) {
                return [incoming];
              }
              return [...prev, incoming];
            });
          } else if (msg.type === 'commentary_update' && activeMatchId === DEMO_MATCH_ID) {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
            );
          } else if (msg.type === 'chat') {
            setChat((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev.slice(-49), msg];
            });
          } else if (msg.type === 'leaderboard_update') {
            refreshLeaderboard(activeMatchId);
          }
        } catch {
          // ignore malformed event
        }
      };
    }

    connect();

    return () => {
      active = false;
      clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [activeMatchId]);

  // Derived scoreboard for demo match
  const summary = useMemo(() => {
    if (balls.length === 0) {
      return { innings: 1, runs: 0, wickets: 0, over: 0, ball: 0, crr: '0.00', nextOver: 1 };
    }
    const latest = balls[balls.length - 1];
    const innBalls = balls.filter((b) => b.innings === latest.innings);
    const runs = innBalls.reduce((s, b) => s + b.totalRuns, 0);
    const wickets = innBalls.reduce((s, b) => s + (b.isWicket ? 1 : 0), 0);
    const legal = innBalls.filter((b) => b.isLegal).length;
    const over = Math.floor(legal / 6);
    const ball = legal % 6;
    const crr = legal > 0 ? ((runs * 6) / legal).toFixed(2) : '0.00';
    return { innings: latest.innings, runs, wickets, over, ball, crr, nextOver: over + 1 };
  }, [balls]);

  // Derived innings/over for selected real match (used for Predictions)
  const realSummary = useMemo(() => {
    if (!selectedMatch || !selectedMatch.score || selectedMatch.score.length === 0) {
      return { innings: 1, nextOver: 1 };
    }
    const innings = selectedMatch.score.length;
    const lastInn = selectedMatch.score[innings - 1];
    const nextOver = Math.floor(Number(lastInn.overs) || 0) + 1;
    return { innings, nextOver };
  }, [selectedMatch]);

  // Group deliveries strictly by counting 6 legal balls per over
  const currentOverBalls = useMemo(() => {
    if (balls.length === 0) return [];
    const latest = balls[balls.length - 1];
    const innBalls = balls.filter((b) => b.innings === latest.innings);

    let legalCount = 0;
    let currentOverGroup = [];

    for (const b of innBalls) {
      if (legalCount === 6) {
        currentOverGroup = [];
        legalCount = 0;
      }
      currentOverGroup.push(b);
      if (b.isLegal) {
        legalCount += 1;
      }
    }

    return currentOverGroup;
  }, [balls]);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const res =
        authMode === 'signup'
          ? await api.signup(authForm.name, authForm.email, authForm.password)
          : await api.login(authForm.email, authForm.password);
      setAuth(res.token, res.user);
      setUser(res.user);
      setShowAuthModal(false);
      setAuthForm({ name: '', email: '', password: '' });
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = () => {
    setAuth(null, null);
    setUser(null);
  };

  const handlePredict = async () => {
    if (!user) {
      setShowAuthModal(true);
      return;
    }
    setPredStatus({ type: '', text: '' });
    const inn = selectedMatch ? realSummary.innings : summary.innings;
    const ov = selectedMatch ? realSummary.nextOver : summary.nextOver;
    try {
      await api.submitPrediction(activeMatchId, inn, ov, selectedBucket);
      setPredStatus({
        type: 'ok',
        text: `Locked ${selectedBucket} runs for Inn ${inn} · Over ${ov}!`,
      });
      refreshLeaderboard(activeMatchId);
    } catch (err) {
      setPredStatus({ type: 'err', text: err.message });
    }
  };

  const handleSendChat = async (e) => {
    e.preventDefault();
    if (!user) {
      setShowAuthModal(true);
      return;
    }
    const text = chatText.trim();
    if (!text) return;
    setChatError('');
    try {
      await api.sendChat(activeMatchId, text);
      setChatText('');
    } catch (err) {
      setChatError(err.message);
    }
  };

  const handleAsk = async (e) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    setAskBusy(true);
    setAskAnswer('');
    try {
      const res = await api.askMatch(activeMatchId, q);
      setAskAnswer(res.answer);
    } catch (err) {
      setAskAnswer(err.message);
    } finally {
      setAskBusy(false);
    }
  };

  return (
    <div className="app">
      {/* Header */}
      <header className="topbar">
        <div className="brand">
          <span className={`dot ${connected ? 'live' : ''}`} />
          Krikbuzz Live
        </div>
        {user ? (
          <button className="btn" onClick={handleLogout}>
            <LogOut size={14} /> {user.name.split(' ')[0]}
          </button>
        ) : (
          <button className="btn primary" onClick={() => setShowAuthModal(true)}>
            <LogIn size={14} /> Login
          </button>
        )}
      </header>

      {/* Live Scoreboard */}
      <section className="scoreboard">
        <div className="sb-top">
          <span>{selectedMatch ? selectedMatch.name : 'IND vs AUS · Demo T5'}</span>
          <span className={`badge ${selectedMatch ? (selectedMatch.matchEnded ? 'off' : '') : connected ? '' : 'off'}`}>
            {selectedMatch
              ? selectedMatch.matchEnded
                ? 'Ended'
                : selectedMatch.matchStarted
                ? 'Live API'
                : 'Upcoming'
              : connected
              ? 'Live WS'
              : 'Reconnecting'}
          </span>
        </div>

        {selectedMatch ? (
          <div>
            <div className="score-meta" style={{ marginBottom: 8 }}>
              {selectedMatch.venue} · {selectedMatch.status}
            </div>
            {(selectedMatch.score || []).length === 0 ? (
              <div className="score-big" style={{ fontSize: 22 }}>
                Starts {formatStartTime(selectedMatch.dateTimeGMT)}
              </div>
            ) : (
              selectedMatch.score.map((s, idx) => (
                <div
                  key={idx}
                  className="score-row"
                  style={{ marginBottom: idx < selectedMatch.score.length - 1 ? 8 : 0 }}
                >
                  <div>
                    <div className="score-meta" style={{ fontWeight: 600 }}>
                      {s.inning}
                    </div>
                    <div className="score-big" style={{ fontSize: 28 }}>
                      {s.runs}/{s.wickets}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{s.overs} ov</div>
                  </div>
                </div>
              ))
            )}
            <button
              className="btn"
              style={{ marginTop: 12 }}
              onClick={() => setSelectedMatch(null)}
            >
              ← Back to Demo Ball-by-Ball
            </button>
          </div>
        ) : (
          <>
            <div className="score-row">
              <div>
                <div className="score-big">
                  {summary.runs}/{summary.wickets}
                </div>
                <div className="score-meta">
                  Innings {summary.innings} · {summary.over}.{summary.ball} ov
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>CRR {summary.crr}</div>
                <div className="score-meta">{balls.length} balls tracked</div>
              </div>
            </div>
            <div className="recent-balls">
              <span className="score-meta" style={{ alignSelf: 'center', marginRight: 4 }}>
                This over:
              </span>
              {currentOverBalls.length === 0 ? (
                <span className="score-meta">Waiting for ball 1…</span>
              ) : (
                currentOverBalls.map((b) => {
                  const { label, cls } = ballBadge(b);
                  return (
                    <span key={b.seq} className={`ball-pill ${cls}`}>
                      {label}
                    </span>
                  );
                })
              )}
            </div>
          </>
        )}
      </section>

      {/* Navigation Tabs */}
      <nav className="tabs">
        <button className={`tab ${tab === 'feed' ? 'active' : ''}`} onClick={() => setTab('feed')}>
          <Activity size={16} /> Live
        </button>
        <button className={`tab ${tab === 'predict' ? 'active' : ''}`} onClick={() => setTab('predict')}>
          <Trophy size={16} /> Predict
        </button>
        <button className={`tab ${tab === 'chat' ? 'active' : ''}`} onClick={() => setTab('chat')}>
          <MessageSquare size={16} /> Chat
        </button>
        <button className={`tab ${tab === 'ask' ? 'active' : ''}`} onClick={() => setTab('ask')}>
          <Sparkles size={16} /> Ask AI
        </button>
      </nav>

      {/* Tab Content */}
      <main className="panel">
        {tab === 'feed' && (
          <>
            {selectedMatch ? (
              <div className="card">
                <div style={{ fontWeight: 700, marginBottom: 6 }}>Match Summary & Commentary</div>
                <div className="muted" style={{ marginBottom: 8 }}>
                  Free API provides live innings scores & match status (ball-by-ball feed requires a paid tier).
                </div>
                <div style={{ fontSize: 14, color: '#334155', marginBottom: 10 }}>
                  <strong>Status:</strong> {selectedMatch.status}
                </div>
                {(selectedMatch.score || []).map((s, idx) => (
                  <div key={idx} className="lb-row">
                    <span>{s.inning}</span>
                    <span style={{ fontWeight: 700, color: '#15803d' }}>
                      {s.runs}/{s.wickets} ({s.overs} ov)
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <>
                {liveMatches.length > 0 && (
                  <div className="card">
                    <div style={{ fontWeight: 700, marginBottom: 8 }}>Real Live & Recent Matches</div>
                    {liveMatches.slice(0, 5).map((m) => (
                      <div
                        key={m.id}
                        onClick={() => {
                          setSelectedMatch(m);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="lb-row"
                        style={{ flexDirection: 'column', gap: 4, cursor: 'pointer', padding: '10px' }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</div>
                        <div className="muted">{m.status}</div>
                        {(m.score || []).map((s, idx) => (
                          <div key={idx} style={{ fontSize: 13, fontWeight: 700, color: '#15803d' }}>
                            {s.inning}: {s.runs}/{s.wickets} ({s.overs} ov)
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}

                <div className="card">
                  <div style={{ fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Calendar size={15} /> Upcoming Matches
                  </div>
                  {upcomingMatches.length === 0 ? (
                    <div className="muted">No upcoming matches returned by the API right now.</div>
                  ) : (
                    upcomingMatches.slice(0, 5).map((m) => (
                      <div
                        key={m.id}
                        onClick={() => {
                          setSelectedMatch(m);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="lb-row"
                        style={{ flexDirection: 'column', gap: 2, cursor: 'pointer', padding: '10px' }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</div>
                        <div className="muted">
                          {m.venue} · {formatStartTime(m.dateTimeGMT)}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {balls.length === 0 ? (
                  <div className="card muted">Waiting for live deliveries from the simulator…</div>
                ) : (
                  [...balls]
                    .reverse()
                    .slice(0, 25)
                    .map((b) => {
                      const { label, cls } = ballBadge(b);
                      return (
                        <div key={b.seq} className="feed-item">
                          <span className="over-tag">
                            {b.over}.{b.ballInOver}
                          </span>
                          <span className={`ball-pill ${cls}`}>{label}</span>
                          <div style={{ flex: 1, fontSize: 14 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 2 }}>
                              {b.bowler} → {b.batter}
                            </div>
                            <div style={{ color: '#334155' }}>{b.commentary}</div>
                          </div>
                        </div>
                      );
                    })
                )}
              </>
            )}
          </>
        )}

        {tab === 'predict' && (
          <>
            <div className="card">
              <div style={{ fontWeight: 700, marginBottom: 4 }}>
                Predict Runs · {selectedMatch ? selectedMatch.teams.join(' vs ') : 'Demo'} · Inn{' '}
                {selectedMatch ? realSummary.innings : summary.innings}, Over{' '}
                {selectedMatch ? realSummary.nextOver : summary.nextOver}
              </div>
              <div className="muted">
                Exact bucket: <strong>10 pts</strong> · Adjacent: <strong>3 pts</strong>
              </div>
              <div className="bucket-grid">
                {['0-5', '6-10', '11+'].map((bucket) => (
                  <button
                    key={bucket}
                    className={`bucket-btn ${selectedBucket === bucket ? 'selected' : ''}`}
                    onClick={() => setSelectedBucket(bucket)}
                  >
                    {bucket}
                  </button>
                ))}
              </div>
              <button className="btn primary" style={{ width: '100%', justifyContent: 'center' }} onClick={handlePredict}>
                {user ? 'Lock Prediction' : 'Login to Predict'}
              </button>
              {predStatus.text && (
                <div className={predStatus.type === 'ok' ? 'msg-ok' : 'msg-err'}>
                  {predStatus.text}
                </div>
              )}
            </div>

            <div className="card">
              <div style={{ fontWeight: 700, marginBottom: 8 }}>Live Leaderboard</div>
              {leaderboard.length === 0 ? (
                <div className="muted">No predictions scored yet for this match.</div>
              ) : (
                leaderboard.map((row, idx) => (
                  <div key={row.user_id} className="lb-row">
                    <span>
                      <strong>#{idx + 1}</strong> {row.name}
                    </span>
                    <span style={{ color: 'var(--accent)', fontWeight: 700 }}>{row.points} pts</span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'chat' && (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 14 }}>
              Fan Chat · {selectedMatch ? selectedMatch.name : 'IND vs AUS · Demo T5'}
            </div>
            <div className="chat-list">
              {chat.length === 0 ? (
                <div className="muted">No messages yet for this match. Say hi!</div>
              ) : (
                chat.map((m) => (
                  <div key={m.id} className="chat-msg">
                    <div className="chat-author">{m.user_name}</div>
                    <div>{m.text}</div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSendChat} className="row">
              <input
                className="input"
                placeholder={user ? 'Send a message (AI moderated)…' : 'Login to chat…'}
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
              />
              <button className="btn primary" type="submit">
                <Send size={15} />
              </button>
            </form>
            {chatError && <div className="msg-err">{chatError}</div>}
          </div>
        )}

        {tab === 'ask' && (
          <div className="card">
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Ask the Match (AI Grounded)</div>
            <div className="muted" style={{ marginBottom: 10 }}>
              {selectedMatch
                ? `Ask about ${selectedMatch.name}.`
                : 'Answers are generated strictly from verified Postgres match stats.'}
            </div>
            <form onSubmit={handleAsk} className="row">
              <input
                className="input"
                placeholder="e.g. Who is winning right now?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button className="btn primary" type="submit" disabled={askBusy}>
                {askBusy ? '…' : 'Ask'}
              </button>
            </form>
            {askAnswer && (
              <div
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--card-2)',
                  border: '1px solid var(--border)',
                  fontSize: 14,
                }}
              >
                {askAnswer}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Login / Signup Modal */}
      {showAuthModal && (
        <div className="modal-backdrop" onClick={() => setShowAuthModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{authMode === 'login' ? 'Login to Krikbuzz' : 'Create Fan Account'}</h3>
              <button className="btn" onClick={() => setShowAuthModal(false)}>
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {authMode === 'signup' && (
                <input
                  className="input"
                  placeholder="Full name"
                  required
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                />
              )}
              <input
                className="input"
                type="email"
                placeholder="Email"
                required
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
              />
              <input
                className="input"
                type="password"
                placeholder="Password"
                required
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
              />
              {authError && <div className="msg-err">{authError}</div>}
              <button className="btn primary" type="submit" disabled={authBusy} style={{ justifyContent: 'center' }}>
                {authBusy ? 'Please wait…' : authMode === 'login' ? 'Login' : 'Sign Up'}
              </button>
            </form>
            <button
              className="btn"
              style={{ justifyContent: 'center' }}
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'signup' : 'login');
                setAuthError('');
              }}
            >
              {authMode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Login'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}