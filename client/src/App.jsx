import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  Globe,
  LogIn,
  LogOut,
  MessageSquare,
  Send,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { api, getStoredUser, setAuth } from './api';
import RealMatches from './pages/RealMatches';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';

const DEMO_MATCH_ID = 'demo';
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const POLL_INTERVAL_MS = 30 * 1000;
const LAST_MATCH_KEY = 'krikbuzz_last_live_match';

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

function parseOversToOverBall(oversStr) {
  const num = parseFloat(String(oversStr || '').replace(/[^\d.]/g, '')) || 0;
  const over = Math.floor(num);
  const ballInOver = Math.min(6, Math.round((num - over) * 10));
  return { over, ballInOver, raw: num };
}

function mapHighlightlyMatch(m) {
  const score = [];
  if (m.home?.score) {
    const [runs, wickets = '0'] = String(m.home.score).split('/');
    score.push({
      inning: m.home.name,
      runs: Number(runs) || 0,
      wickets: Number(wickets) || 0,
      overs: m.home.info || '',
    });
  }
  if (m.away?.score) {
    const [runs, wickets = '0'] = String(m.away.score).split('/');
    score.push({
      inning: m.away.name,
      runs: Number(runs) || 0,
      wickets: Number(wickets) || 0,
      overs: m.away.info || '',
    });
  }

  return {
    id: String(m.id),
    name: `${m.home?.name || 'Home'} vs ${m.away?.name || 'Away'}`,
    teams: [m.home?.name || 'Home', m.away?.name || 'Away'],
    venue: m.venue || '',
    league: m.league || '',
    format: m.format || '',
    status: m.report || m.status || 'Scheduled',
    rawStatus: m.status || 'Scheduled',
    dateTimeGMT: m.startTime,
    matchStarted:
      m.status === 'In play' || m.status === 'Stumps' || m.status === 'Finished',
    matchEnded: m.status === 'Finished',
    score,
  };
}

function buildFallbackCommentary(match, runsDiff, wicketsDiff, oversLabel) {
  if (wicketsDiff > 0) {
    return `WICKET! ${match.name} — breakthrough at ${oversLabel}. ${match.status}`;
  }
  if (runsDiff >= 6) {
    return `SIX! Massive strike in ${match.name} (+${runsDiff} runs at ${oversLabel}). ${match.status}`;
  }
  if (runsDiff === 4) {
    return `FOUR! Cleanly struck to the boundary in ${match.name} at ${oversLabel}.`;
  }
  if (runsDiff > 0) {
    return `${runsDiff} run${runsDiff > 1 ? 's' : ''} added in ${match.name} (${oversLabel}). ${match.status}`;
  }
  return `Live update for ${match.name} (${oversLabel}): ${match.status}`;
}

function MainApp() {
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
  const [selectedMatch, setSelectedMatch] = useState(() => {
    try {
      const saved = localStorage.getItem(LAST_MATCH_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [matchesLoaded, setMatchesLoaded] = useState(false);
  const [forceDemo, setForceDemo] = useState(false);

  const prevSnapshotsRef = useRef({});
  const [aiFeedByMatch, setAiFeedByMatch] = useState({});
  const [aiCommentBusy, setAiCommentBusy] = useState(false);

  const activeMatchId = selectedMatch
    ? selectedMatch.id
    : forceDemo || (matchesLoaded && liveMatches.length === 0)
    ? DEMO_MATCH_ID
    : null;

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
    if (!matchId) return;
    api.getLeaderboard(matchId).then((d) => setLeaderboard(d.leaderboard || [])).catch(() => {});
  };

  const generateAiCommentaryForEvent = async (match, eventSeq, promptText, fallbackText) => {
    try {
      const res = await api.askMatch(match.id, promptText);
      const aiText = res?.answer || fallbackText;
      setAiFeedByMatch((prev) => ({
        ...prev,
        [match.id]: (prev[match.id] || []).map((item) =>
          item.seq === eventSeq ? { ...item, commentary: aiText, isAi: true } : item
        ),
      }));
    } catch {
      setAiFeedByMatch((prev) => ({
        ...prev,
        [match.id]: (prev[match.id] || []).map((item) =>
          item.seq === eventSeq ? { ...item, commentary: fallbackText } : item
        ),
      }));
    }
  };

  const handleGenerateAiCommentary = async () => {
    if (!selectedMatch) return;
    setAiCommentBusy(true);
    const lastInn = selectedMatch.score?.[selectedMatch.score.length - 1];
    const { over, ballInOver } = parseOversToOverBall(lastInn?.overs);
    const seq = Date.now();
    const scoreSummary = (selectedMatch.score || [])
      .map((s) => `${s.inning}: ${s.runs}/${s.wickets} (${s.overs || '0 ov'})`)
      .join(' | ');

    const fallback = `${selectedMatch.name} — ${scoreSummary}. ${selectedMatch.status}`;
    const eventItem = {
      seq,
      innings: selectedMatch.score?.length || 1,
      over,
      ballInOver,
      isLegal: true,
      runsOffBat: 0,
      totalRuns: 0,
      isWicket: false,
      extraType: null,
      batter: lastInn?.inning || selectedMatch.teams[0],
      bowler: 'AI Commentary',
      commentary: 'Generating live AI commentary…',
      isAi: false,
    };

    setAiFeedByMatch((prev) => ({
      ...prev,
      [selectedMatch.id]: [eventItem, ...(prev[selectedMatch.id] || [])].slice(0, 300),
    }));

    const prompt = `Write one energetic, broadcast-style live cricket commentary line (1-2 sentences) for ${selectedMatch.name}. Current score: ${scoreSummary}. Match status: ${selectedMatch.status}.`;
    await generateAiCommentaryForEvent(selectedMatch, seq, prompt, fallback);
    setAiCommentBusy(false);
  };

  // Visibility-aware polling every 30 seconds
  useEffect(() => {
    const load = () => {
      if (document.hidden) return;
      fetch(`${API_BASE}/api/external/matches`)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((d) => {
          const mapped = (d.matches || []).map(mapHighlightlyMatch);
          const live = mapped.filter((m) => m.matchStarted && !m.matchEnded);
          const upcoming = mapped.filter((m) => !m.matchStarted);

          setLiveMatches(live);
          setUpcomingMatches(upcoming);
          setMatchesLoaded(true);

          live.forEach((m) => {
            const lastInn = m.score?.[m.score.length - 1];
            if (!lastInn) return;

            const prev = prevSnapshotsRef.current[m.id];
            const currentSnap = {
              runs: lastInn.runs,
              wickets: lastInn.wickets,
              overs: lastInn.overs,
              innings: m.score.length,
            };

            const { over, ballInOver } = parseOversToOverBall(lastInn.overs);
            const oversLabel = lastInn.overs || `${over}.${ballInOver} ov`;

            if (!prev) {
              const seq = Date.now() + Math.floor(Math.random() * 1000);
              const fallback = `${lastInn.inning} are ${lastInn.runs}/${lastInn.wickets} (${oversLabel}). ${m.status}`;
              setAiFeedByMatch((feedPrev) => {
                if ((feedPrev[m.id] || []).length > 0) return feedPrev;
                return {
                  ...feedPrev,
                  [m.id]: [
                    {
                      seq,
                      innings: currentSnap.innings,
                      over,
                      ballInOver,
                      isLegal: true,
                      runsOffBat: 0,
                      totalRuns: 0,
                      isWicket: false,
                      extraType: null,
                      batter: lastInn.inning,
                      bowler: 'Live Snapshot',
                      commentary: fallback,
                      isAi: false,
                    },
                  ],
                };
              });
              prevSnapshotsRef.current[m.id] = currentSnap;
              return;
            }

            const runsDiff = currentSnap.runs - prev.runs;
            const wicketsDiff = currentSnap.wickets - prev.wickets;
            const oversChanged = currentSnap.overs !== prev.overs;

            if (runsDiff > 0 || wicketsDiff > 0 || oversChanged) {
              const seq = Date.now() + Math.floor(Math.random() * 1000);
              const fallback = buildFallbackCommentary(
                m,
                Math.max(0, runsDiff),
                Math.max(0, wicketsDiff),
                oversLabel
              );

              const newEvent = {
                seq,
                innings: currentSnap.innings,
                over,
                ballInOver,
                isLegal: true,
                runsOffBat: Math.max(0, runsDiff),
                totalRuns: Math.max(0, runsDiff),
                isWicket: wicketsDiff > 0,
                extraType: null,
                batter: lastInn.inning,
                bowler: 'Live API Diff',
                commentary: fallback,
                isAi: false,
              };

              setAiFeedByMatch((feedPrev) => ({
                ...feedPrev,
                [m.id]: [newEvent, ...(feedPrev[m.id] || [])].slice(0, 300),
              }));

              const prompt = `Write one energetic live cricket commentary line (max 2 sentences) for ${m.name}. Update: ${wicketsDiff > 0 ? 'WICKET fell!' : `+${Math.max(0, runsDiff)} runs scored.`} Score is now ${lastInn.inning} ${currentSnap.runs}/${currentSnap.wickets} (${oversLabel}). Status: ${m.status}.`;
              generateAiCommentaryForEvent(m, seq, prompt, fallback);

              prevSnapshotsRef.current[m.id] = currentSnap;
            }
          });

          if (!forceDemo && (live.length > 0 || upcoming.length > 0 || mapped.length > 0)) {
            setSelectedMatch((prev) => {
              const nextMatch = prev
                ? mapped.find((m) => m.id === prev.id) || live[0] || upcoming[0] || mapped[0]
                : live[0] || upcoming[0] || mapped[0];
              if (nextMatch) {
                try {
                  localStorage.setItem(LAST_MATCH_KEY, JSON.stringify(nextMatch));
                } catch {}
              }
              return nextMatch;
            });
          }
        })
        .catch((err) => {
          console.error('Highlightly fetch failed:', err);
          setMatchesLoaded(true);
        });
    };

    const onVisibilityChange = () => {
      if (!document.hidden) load();
    };

    load();
    const timer = setInterval(load, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [forceDemo]);

  // Reload balls, shared feed, chat, leaderboard & WebSocket whenever activeMatchId changes
  useEffect(() => {
    if (!activeMatchId) return;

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
    } else {
      fetch(`${API_BASE}/api/external/matches/${activeMatchId}/feed`)
        .then((r) => (r.ok ? r.json() : { events: [] }))
        .then((d) => {
          if (!active || !d.events?.length) return;
          setAiFeedByMatch((prev) => ({
            ...prev,
            [activeMatchId]: d.events,
          }));
        })
        .catch(() => {});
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
          } else if (msg.type === 'commentary_update') {
            if (activeMatchId === DEMO_MATCH_ID) {
              setBalls((prev) =>
                prev.map((b) =>
                  b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b
                )
              );
            } else if (msg.matchId === activeMatchId) {
              setAiFeedByMatch((prev) => ({
                ...prev,
                [activeMatchId]: (prev[activeMatchId] || []).map((b) =>
                  b.seq === msg.seq ? { ...b, commentary: msg.commentary, isAi: true } : b
                ),
              }));
            }
          } else if (msg.type === 'external_ball' && msg.matchId === activeMatchId) {
            setAiFeedByMatch((prev) => {
              const existing = prev[activeMatchId] || [];
              if (existing.some((e) => e.seq === msg.seq)) return prev;
              return { ...prev, [activeMatchId]: [msg, ...existing].slice(0, 300) };
            });
          } else if (msg.type === 'match_update' && msg.match) {
            const updated = mapHighlightlyMatch(msg.match);
            setLiveMatches((prev) =>
              prev.map((m) => (m.id === updated.id ? updated : m))
            );
            setSelectedMatch((prev) => {
              if (prev && prev.id === updated.id) {
                try {
                  localStorage.setItem(LAST_MATCH_KEY, JSON.stringify(updated));
                } catch {}
                return updated;
              }
              return prev;
            });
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
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [activeMatchId]);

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

  const realSummary = useMemo(() => {
    if (!selectedMatch || !selectedMatch.score || selectedMatch.score.length === 0) {
      return { innings: 1, nextOver: 1 };
    }
    const innings = selectedMatch.score.length;
    const lastInn = selectedMatch.score[innings - 1];
    const parsedOvers = parseFloat(String(lastInn.overs).replace(/[^\d.]/g, '')) || 0;
    const nextOver = Math.floor(parsedOvers) + 1;
    return { innings, nextOver };
  }, [selectedMatch]);

  const activeFeedBalls = useMemo(() => {
    if (selectedMatch) {
      return aiFeedByMatch[selectedMatch.id] || [];
    }
    return [...balls].reverse();
  }, [selectedMatch, aiFeedByMatch, balls]);

  const currentOverBalls = useMemo(() => {
    if (selectedMatch) {
      return (aiFeedByMatch[selectedMatch.id] || []).slice(0, 6).reverse();
    }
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
  }, [selectedMatch, aiFeedByMatch, balls]);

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
    if (!activeMatchId) return;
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
    if (!activeMatchId) return;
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
    if (!activeMatchId) return;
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

      <section className="scoreboard">
        <div className="sb-top">
          <span>
            {selectedMatch
              ? selectedMatch.name
              : forceDemo || matchesLoaded
              ? 'IND vs AUS · Demo T5'
              : 'Loading live match…'}
          </span>
          <span
            className={`badge ${
              selectedMatch ? (selectedMatch.matchEnded ? 'off' : '') : connected ? '' : 'off'
            }`}
          >
            {selectedMatch
              ? selectedMatch.matchEnded
                ? 'Ended'
                : selectedMatch.rawStatus === 'In play'
                ? '● LIVE'
                : selectedMatch.rawStatus
              : connected
              ? 'Live WS'
              : 'Connecting'}
          </span>
        </div>

        {!selectedMatch && !matchesLoaded && !forceDemo ? (
          <div style={{ padding: '18px 0' }} className="score-meta">
            Loading live match…
          </div>
        ) : selectedMatch ? (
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
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{s.overs || '-'}</div>
                  </div>
                </div>
              ))
            )}
            <div className="recent-balls">
              <span className="score-meta" style={{ alignSelf: 'center', marginRight: 4 }}>
                Recent updates:
              </span>
              {currentOverBalls.length === 0 ? (
                <span className="score-meta">Tracking live deltas…</span>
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
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button
                className="btn primary"
                onClick={handleGenerateAiCommentary}
                disabled={aiCommentBusy}
              >
                <Sparkles size={14} /> {aiCommentBusy ? 'Generating…' : 'AI Commentary Now'}
              </button>
              {import.meta.env.DEV && (
                <button
                  className="btn"
                  onClick={() => {
                    setSelectedMatch(null);
                    setForceDemo(true);
                  }}
                >
                  ← Demo Simulator
                </button>
              )}
            </div>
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
                <div className="score-meta">{balls.length} balls tracked · 4.5s pace</div>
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

      <nav className="tabs">
        <button className={`tab ${tab === 'feed' ? 'active' : ''}`} onClick={() => setTab('feed')}>
          <Activity size={16} /> Live
        </button>
        <button className={`tab ${tab === 'real' ? 'active' : ''}`} onClick={() => setTab('real')}>
          <Globe size={16} /> Scores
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

      <main className="panel">
        {tab === 'feed' && (
          <>
            {activeFeedBalls.length === 0 ? (
              <div className="card muted">
                {selectedMatch
                  ? 'Waiting for next score update (polls every 30s + instant WS push), or click "AI Commentary Now" above.'
                  : matchesLoaded || forceDemo
                  ? 'Waiting for live deliveries from the simulator…'
                  : 'Loading live match updates…'}
              </div>
            ) : (
              activeFeedBalls.map((b) => {
                const { label, cls } = ballBadge(b);
                return (
                  <div key={b.seq} className="feed-item">
                    <span className="over-tag">
                      {b.over}.{b.ballInOver}
                    </span>
                    <span className={`ball-pill ${cls}`}>{label}</span>
                    <div style={{ flex: 1, fontSize: 14 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 2 }}>
                        {b.bowler} → {b.batter}{' '}
                        {b.isAi && (
                          <span style={{ color: '#4ade80', fontSize: 11, marginLeft: 4 }}>
                            ● AI
                          </span>
                        )}
                      </div>
                      <div style={{ color: '#cbd5e1' }}>{b.commentary}</div>
                    </div>
                  </div>
                );
              })
            )}

            {liveMatches.length > 1 && selectedMatch && (
              <div className="card">
                <div style={{ fontWeight: 700, marginBottom: 8 }}>Switch Live Match</div>
                {liveMatches
                  .filter((m) => m.id !== selectedMatch.id)
                  .map((m) => (
                    <div
                      key={m.id}
                      onClick={() => {
                        setForceDemo(false);
                        setSelectedMatch(m);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="lb-row"
                      style={{ flexDirection: 'column', gap: 4, cursor: 'pointer', padding: '10px' }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</div>
                      <div className="muted">{m.status}</div>
                    </div>
                  ))}
              </div>
            )}

            {!selectedMatch && upcomingMatches.length > 0 && (
              <div className="card">
                <div style={{ fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Calendar size={15} /> Upcoming Matches
                </div>
                {upcomingMatches.slice(0, 5).map((m) => (
                  <div
                    key={m.id}
                    onClick={() => {
                      setForceDemo(false);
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
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'real' && <RealMatches />}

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
              {authMode === 'login' && (
                <div style={{ textAlign: 'right', marginTop: -4 }}>
                  <a
                    href="/forgot-password"
                    style={{ fontSize: 12, color: '#4ade80', textDecoration: 'none' }}
                  >
                    Forgot password?
                  </a>
                </div>
              )}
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

export default function App() {
  const path = window.location.pathname;
  if (path === '/forgot-password') return <ForgotPassword />;
  if (path === '/reset-password') return <ResetPassword />;
  return <MainApp />;
}