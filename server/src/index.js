require('dotenv').config();
const { fetchLiveMatches } = require('./livePoller');
const http = require('http');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const pool = require('./db');
const { signToken, requireAuth, requireAdmin } = require('./auth');
const { attachWebSocketServer, broadcastToMatch } = require('./wsHub');
const { startDemoSimulator, generateSingleBall } = require('./simulator');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const app = express();

const allowedOrigins = [
  'http://localhost:5173',
  'https://krikbuzz-live-kohl.vercel.app',
  process.env.CLIENT_ORIGIN,
]
  .filter(Boolean)
  .map((url) => url.replace(/\/$/, ''));

// MUST be BEFORE all routes
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  })
);
app.use(express.json());

const mailTransporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS, // 16-char Gmail App Password (no spaces)
  },
});

// POST /api/auth/forgot-password
app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = (req.body.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ error: 'Please enter your email address.' });
    }

    const { rows } = await pool.query(
      'SELECT id, email FROM users WHERE LOWER(email) = $1',
      [email]
    );

    if (rows.length === 0) {
      return res.json({
        message: 'If an account with that email exists, a reset link has been sent.',
      });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    await pool.query(
      `UPDATE users
       SET reset_token_hash = $1, reset_token_expires_at = $2
       WHERE id = $3`,
      [tokenHash, expiresAt, rows[0].id]
    );

    const clientOrigin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').replace(/\/$/, '');
    const resetLink = `${clientOrigin}/reset-password?token=${rawToken}`;

    await mailTransporter.sendMail({
      from: `"Krikbuzz Live" <${process.env.EMAIL_USER}>`,
      to: rows[0].email,
      subject: 'Reset your Krikbuzz Live password',
      html: `
        <div style="font-family: Arial, sans-serif; background:#09090b; color:#f4f4f5; padding:24px; border-radius:12px;">
          <h2 style="margin:0 0 12px; color:#22c55e;">Krikbuzz Live</h2>
          <p>You requested a password reset. Click the button below (valid for 15 minutes):</p>
          <p style="margin:24px 0;">
            <a href="${resetLink}" style="background:#22c55e; color:#09090b; padding:12px 20px; border-radius:8px; text-decoration:none; font-weight:bold;">
              Reset Password
            </a>
          </p>
          <p style="font-size:12px; color:#a1a1aa;">Or copy this link: ${resetLink}</p>
          <p style="font-size:12px; color:#a1a1aa;">If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
    });

    return res.json({
      message: 'If an account with that email exists, a reset link has been sent.',
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ error: 'Unable to send reset email right now.' });
  }
});

// POST /api/auth/reset-password
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (!token) {
      return res.status(400).json({ error: 'Missing reset token.' });
    }
    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const { rows } = await pool.query(
      `SELECT id FROM users
       WHERE reset_token_hash = $1
         AND reset_token_expires_at > NOW()`,
      [tokenHash]
    );

    if (rows.length === 0) {
      return res.status(400).json({ error: 'Reset link is invalid or has expired.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    await pool.query(
      `UPDATE users
       SET password_hash = $1,
           reset_token_hash = NULL,
           reset_token_expires_at = NULL
       WHERE id = $2`,
      [passwordHash, rows[0].id]
    );

    return res.json({ message: 'Password updated successfully. You can now log in.' });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
  })
);
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/auth/signup', async (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'email, password, and name are required' });
  }
  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'fan')
       RETURNING id, name, email, role, created_at`,
      [name.trim(), email.trim().toLowerCase(), hash]
    );
    const user = rows[0];
    return res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Email already registered' });
    }
    console.error('Signup error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, name, email, role, password_hash FROM users WHERE email = $1`,
      [email.trim().toLowerCase()]
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    const safeUser = { id: user.id, name: user.name, email: user.email, role: user.role };
    return res.json({ token: signToken(safeUser), user: safeUser });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/matches', async (_req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM matches ORDER BY id ASC`);
    return res.json({ matches: rows });
  } catch (err) {
    console.error('Matches error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/matches/:id/balls', async (req, res) => {
  const { id } = req.params;
  const since = Math.max(0, parseInt(req.query.since, 10) || 0);
  try {
    const { rows } = await pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`,
      [id, since]
    );
    return res.json({ balls: rows });
  } catch (err) {
    console.error('Balls fetch error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  const ball = await generateSingleBall(req.params.id);
  if (!ball) {
    return res.status(500).json({ error: 'Failed to simulate ball' });
  }
  return res.status(201).json({ ball });
});

app.post('/api/matches/:id/ask', async (req, res) => {
  const { id } = req.params;
  const question = (req.body?.question || '').trim();
  if (!question) {
    return res.status(400).json({ error: 'question is required' });
  }

  try {
    const [scoreRes, battersRes, bowlersRes, recentRes] = await Promise.all([
      pool.query(
        `SELECT innings,
                COALESCE(SUM(total_runs), 0)::int AS runs,
                COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets,
                COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls
         FROM balls WHERE match_id = $1
         GROUP BY innings ORDER BY innings ASC`,
        [id]
      ),
      pool.query(
        `SELECT batter,
                COALESCE(SUM(runs_off_bat), 0)::int AS runs,
                COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::int AS balls,
                COALESCE(SUM(CASE WHEN runs_off_bat = 4 THEN 1 ELSE 0 END), 0)::int AS fours,
                COALESCE(SUM(CASE WHEN runs_off_bat = 6 THEN 1 ELSE 0 END), 0)::int AS sixes
         FROM balls WHERE match_id = $1
         GROUP BY batter ORDER BY runs DESC LIMIT 5`,
        [id]
      ),
      pool.query(
        `SELECT bowler,
                COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets,
                COALESCE(SUM(total_runs), 0)::int AS runs_conceded,
                COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls
         FROM balls WHERE match_id = $1
         GROUP BY bowler ORDER BY wickets DESC, runs_conceded ASC LIMIT 5`,
        [id]
      ),
      pool.query(
        `SELECT seq, innings, over_num, ball_in_over, total_runs, is_wicket, batter, bowler, commentary
         FROM balls WHERE match_id = $1
         ORDER BY seq DESC LIMIT 6`,
        [id]
      ),
    ]);

    const TOTAL_OVERS_PER_INNINGS = id === 'demo' ? 5 : null;

    const snapshot = {
      matchId: id,
      matchFormat: id === 'demo' ? 'T5 (5 overs per innings)' : 'Live match',
      totalOversPerInnings: TOTAL_OVERS_PER_INNINGS,
      inningsSummary: scoreRes.rows.map((r) => ({
        innings: r.innings,
        score: `${r.runs}/${r.wickets}`,
        oversBowled: `${Math.floor(r.legal_balls / 6)}.${r.legal_balls % 6}`,
        ballsRemaining:
          TOTAL_OVERS_PER_INNINGS !== null
            ? Math.max(0, TOTAL_OVERS_PER_INNINGS * 6 - r.legal_balls)
            : null,
        runRate: r.legal_balls > 0 ? Number(((r.runs * 6) / r.legal_balls).toFixed(2)) : 0,
      })),
      topBatters: battersRes.rows,
      topBowlers: bowlersRes.rows,
      lastSixBalls: recentRes.rows,
    };

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      const topBatter = snapshot.topBatters[0];
      return res.json({
        answer: topBatter
          ? `Top scorer so far is ${topBatter.batter} with ${topBatter.runs} runs (${topBatter.balls} balls). (Add GEMINI_API_KEY for full Q&A.)`
          : 'No balls have been bowled yet.',
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `You are Krikbuzz Live's match assistant.
Answer the user's question STRICTLY using the verified Match Data JSON below.
Rules:
- Never invent any number, player, or event not present in the Match Data JSON.
- If asked "who will win" or for a prediction, give a brief lean based strictly on the current score, wickets, and run rate, and note it is only an estimate.
- Only reply "I cannot answer that from the current match data." if the question is completely unrelated to the match or the JSON has no data at all.
- Keep the answer concise (1-2 sentences).
Match Data JSON:
${JSON.stringify(snapshot)}

Question: ${question}`,
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0.1, maxOutputTokens: 120 },
          }),
        }
      );

      if (!resp.ok) {
        console.error('Gemini ask HTTP error:', resp.status);
        return res.json({ answer: `AI is temporarily unavailable (HTTP ${resp.status}).` });
      }

      const data = await resp.json();
      const answer =
        data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
        'I cannot answer that from the current match data.';

      return res.json({ answer });
    } catch (err) {
      return res.json({
        answer:
          err.name === 'AbortError'
            ? 'AI took too long to respond. Please try again.'
            : 'Could not reach AI right now.',
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.error('Ask the match error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/live-matches', async (_req, res) => {
  const data = await fetchLiveMatches();
  return res.json({
    matches: data.live,
    live: data.live,
    upcoming: data.upcoming,
  });
});

// In-memory store for Highlightly live match snapshots & ball-by-ball diff feed
const prevExternalSnapshots = new Map();
const externalLiveFeed = new Map(); // matchId -> array of recent events

function parseOversParts(oversStr) {
  const num = parseFloat(String(oversStr || '').replace(/[^\d.]/g, '')) || 0;
  const over = Math.floor(num);
  const ballInOver = Math.min(6, Math.round((num - over) * 10));
  return { over, ballInOver };
}

function buildUpdateEvent(m, runsDiff, wicketsDiff) {
  const lastInn = m.away?.score ? m.away : m.home;
  const { over, ballInOver } = parseOversParts(lastInn?.info);
  const oversLabel = lastInn?.info || `${over}.${ballInOver} ov`;

  let commentary = `Live update: ${lastInn?.name} ${lastInn?.score} (${oversLabel}). ${m.report || m.status}`;
  if (wicketsDiff > 0) {
    commentary = `WICKET! ${lastInn?.name} lose a wicket at ${oversLabel} — now ${lastInn?.score}. ${m.report || ''}`;
  } else if (runsDiff >= 6) {
    commentary = `SIX! Massive hit — +${runsDiff} runs for ${lastInn?.name} (${oversLabel}). ${m.report || ''}`;
  } else if (runsDiff === 4) {
    commentary = `FOUR! Boundary added for ${lastInn?.name} at ${oversLabel}.`;
  } else if (runsDiff > 0) {
    commentary = `${runsDiff} run${runsDiff > 1 ? 's' : ''} added — ${lastInn?.name} ${lastInn?.score} (${oversLabel}).`;
  }

  return {
    type: 'external_ball',
    seq: Date.now() + Math.floor(Math.random() * 1000),
    matchId: String(m.id),
    over,
    ballInOver,
    isLegal: true,
    runsOffBat: Math.max(0, runsDiff),
    totalRuns: Math.max(0, runsDiff),
    isWicket: wicketsDiff > 0,
    extraType: null,
    batter: lastInn?.name || m.home?.name,
    bowler: 'Live Feed',
    commentary,
  };
}

async function generateExternalCommentary(match, event, scoreLabel, oversLabel) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return event.commentary;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const teamA = match.home?.name || 'Home';
    const teamB = match.away?.name || 'Away';
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Write one energetic, broadcast-style cricket commentary line (max 1-2 sentences) for ${teamA} vs ${teamB}.
Event: ${event.isWicket ? 'WICKET fell!' : event.runsOffBat >= 6 ? 'SIX!' : event.runsOffBat === 4 ? 'FOUR!' : `+${event.totalRuns} run(s)`}.
Current score: ${scoreLabel} (${oversLabel}). Status: ${match.report || match.status}.`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 90 },
        }),
      }
    );
    if (!resp.ok) return event.commentary;
    const data = await resp.json();
    return (
      data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
      event.commentary
    );
  } catch {
    return event.commentary;
  } finally {
    clearTimeout(timer);
  }
}

async function recordExternalDiffs(matches) {
  for (const m of matches) {
    if (m.status !== 'In play') continue;
    const matchId = String(m.id);
    const teamA = m.home?.name || 'Home';
    const teamB = m.away?.name || 'Away';
    const matchTitle = `${teamA} vs ${teamB}`;
    const lastInn = m.away?.score ? m.away : m.home;
    if (!lastInn?.score) continue;

    const inningsNum = m.away?.score ? 2 : 1;
    const [runsStr, wktsStr = '0'] = String(lastInn.score).split('/');
    const current = {
      runs: Number(runsStr) || 0,
      wickets: Number(wktsStr) || 0,
      overs: lastInn.info || '',
    };
    const { over } = parseOversParts(current.overs);

    // 1. Ensure the real match exists in Postgres `matches` table
    try {
      await pool.query(
        `INSERT INTO matches (id, title, team_a, team_b, current_innings, current_over)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE
         SET title = EXCLUDED.title,
             team_a = EXCLUDED.team_a,
             team_b = EXCLUDED.team_b,
             current_innings = EXCLUDED.current_innings,
             current_over = EXCLUDED.current_over`,
        [matchId, matchTitle, teamA, teamB, inningsNum, over]
      );
    } catch (err) {
      console.error('External match upsert error:', err.message);
    }

    const prev = prevExternalSnapshots.get(matchId);
    const isSeed = !prev;
    const runsDiff = prev ? current.runs - prev.runs : 0;
    const wicketsDiff = prev ? current.wickets - prev.wickets : 0;
    const oversChanged = prev ? current.overs !== prev.overs : false;

    if (isSeed || runsDiff > 0 || wicketsDiff > 0 || oversChanged) {
      const event = buildUpdateEvent(
        m,
        Math.max(0, runsDiff),
        Math.max(0, wicketsDiff)
      );

      // 2. Persist the event into Postgres `balls` table
      try {
        const { rows: seqRows } = await pool.query(
          `SELECT COALESCE(MAX(seq), 0)::int AS max_seq FROM balls WHERE match_id = $1`,
          [matchId]
        );
        const nextSeq = seqRows[0].max_seq + 1;

        await pool.query(
          `INSERT INTO balls (
             match_id, seq, innings, over_num, ball_in_over,
             is_legal, runs_off_bat, total_runs, is_wicket,
             extra_type, batter, bowler, commentary
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            matchId,
            nextSeq,
            inningsNum,
            event.over,
            event.ballInOver,
            event.isLegal,
            event.runsOffBat,
            event.totalRuns,
            event.isWicket,
            event.extraType,
            event.batter,
            event.bowler,
            event.commentary,
          ]
        );
        event.seq = nextSeq;

        // Generate & persist AI commentary without blocking the poller
        const scoreLabel = `${lastInn.name} ${lastInn.score}`;
        const oversLabel = lastInn.info || `${event.over}.${event.ballInOver} ov`;
        generateExternalCommentary(m, event, scoreLabel, oversLabel).then(async (aiText) => {
          if (!aiText || aiText === event.commentary) return;
          try {
            await pool.query(
              `UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3`,
              [aiText, matchId, nextSeq]
            );
            broadcastToMatch(matchId, {
              type: 'commentary_update',
              matchId,
              seq: nextSeq,
              commentary: aiText,
            });
          } catch (err) {
            console.error('External AI commentary update error:', err.message);
          }
        });
      } catch (err) {
        console.error('External ball insert error:', err.message);
      }

      // 3. Keep in-memory cache + push over WebSocket
      const list = externalLiveFeed.get(matchId) || [];
      externalLiveFeed.set(matchId, [event, ...list].slice(0, 300));
      prevExternalSnapshots.set(matchId, current);

      if (!isSeed) {
        broadcastToMatch(matchId, event);
      }
    }
  }
}

const HIGHLIGHTLY_BASE = 'https://cricket.highlightly.net';
const CACHE_TTL_MS = 30 * 1000; // 30 seconds for faster live updates
const cache = {
  matches: { data: null, expiresAt: 0, date: '' },
};

app.get('/api/external/matches', async (req, res) => {
  try {
    const apiKey = process.env.HIGHLIGHTLY_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'HIGHLIGHTLY_API_KEY is missing' });
    }

    const date = req.query.date || new Date().toISOString().slice(0, 10);

    if (
      cache.matches.data &&
      cache.matches.date === date &&
      Date.now() < cache.matches.expiresAt
    ) {
      return res.json({ ...cache.matches.data, cached: true });
    }

    const response = await fetch(
      `${HIGHLIGHTLY_BASE}/matches?date=${encodeURIComponent(date)}&limit=100`,
      { headers: { 'x-rapidapi-key': apiKey } }
    );

    if (!response.ok) {
      const text = await response.text();
      return res.status(response.status).json({ error: 'Highlightly error', details: text });
    }

    const json = await response.json();
    const matches = (json.data || []).map((m) => ({
      id: m.id,
      format: m.format,
      league: m.league?.name || '',
      venue: m.venue?.name || '',
      startTime: m.startTime,
      status: m.state?.description || 'Scheduled',
      report: m.state?.report || '',
      home: {
        name: m.homeTeam?.name,
        abbr: m.homeTeam?.abbreviation,
        logo: m.homeTeam?.logo,
        score: m.state?.teams?.home?.score,
        info: m.state?.teams?.home?.info,
      },
      away: {
        name: m.awayTeam?.name,
        abbr: m.awayTeam?.abbreviation,
        logo: m.awayTeam?.logo,
        score: m.state?.teams?.away?.score,
        info: m.state?.teams?.away?.info,
      },
    }));

    matches.sort((a, b) => (a.status === 'In play' ? -1 : b.status === 'In play' ? 1 : 0));

    await recordExternalDiffs(matches);

    // Push fresh scoreboard state instantly to all connected WebSocket clients
    for (const m of matches) {
      if (m.status === 'In play') {
        broadcastToMatch(String(m.id), { type: 'match_update', match: m });
      }
    }

    const payload = { date, count: matches.length, matches };
    cache.matches = { data: payload, expiresAt: Date.now() + CACHE_TTL_MS, date };

    res.json({ ...payload, cached: false });
  } catch (err) {
    console.error('External matches error:', err.message);
    res.status(500).json({ error: 'Failed to fetch live matches' });
  }
});

app.get('/api/external/matches/:id/feed', async (req, res) => {
  const matchId = String(req.params.id);
  try {
    const { rows } = await pool.query(
      `SELECT match_id AS "matchId", seq, innings,
              over_num AS over, ball_in_over AS "ballInOver",
              is_legal AS "isLegal", runs_off_bat AS "runsOffBat",
              total_runs AS "totalRuns", is_wicket AS "isWicket",
              extra_type AS "extraType", batter, bowler, commentary
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 300`,
      [matchId]
    );
    return res.json({ matchId, events: rows });
  } catch (err) {
    console.error('External feed DB error:', err.message);
    return res.json({ matchId, events: externalLiveFeed.get(matchId) || [] });
  }
});

app.get('/api/external/matches/:id', async (req, res) => {
  try {
    const apiKey = process.env.HIGHLIGHTLY_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'HIGHLIGHTLY_API_KEY is missing' });

    const response = await fetch(`${HIGHLIGHTLY_BASE}/matches/${encodeURIComponent(req.params.id)}`, {
      headers: { 'x-rapidapi-key': apiKey },
    });

    if (!response.ok) {
      const text = await response.text();
      return res.status(response.status).json({ error: 'Highlightly error', details: text });
    }

    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch match details' });
  }
});

const server = http.createServer(app);
attachWebSocketServer(server);

const chatRateMap = new Map();
function isChatRateLimited(userId) {
  const now = Date.now();
  const windowMs = 10_000;
  const timestamps = (chatRateMap.get(userId) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= 5) return true;
  timestamps.push(now);
  chatRateMap.set(userId, timestamps);
  return false;
}

async function isMessageAbusive(text) {
  const blocked = /\b(idiot|stupid|hate|kill|abuse|fuck|shit|bastard)\b/i;
  if (blocked.test(text)) return true;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Reply with ONLY one word: BLOCK if the following sports chat message contains abuse, harassment, hate speech, or slurs. Otherwise reply ALLOW.\nMessage: "${text}"`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 5 },
        }),
      }
    );
    if (!resp.ok) return false;
    const data = await resp.json();
    const verdict = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim().toUpperCase() || '';
    return verdict.includes('BLOCK');
  } catch (err) {
    console.error('Moderation API error:', err.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

app.post('/api/matches/:id/predictions', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { innings, over, bucket } = req.body || {};

  if (!['0-5', '6-10', '11+'].includes(bucket)) {
    return res.status(400).json({ error: 'bucket must be 0-5, 6-10, or 11+' });
  }
  const innNum = parseInt(innings, 10);
  const overNum = parseInt(over, 10);
  if (!Number.isInteger(innNum) || !Number.isInteger(overNum) || overNum < 0) {
    return res.status(400).json({ error: 'Valid innings and over integers are required' });
  }

  try {
    const { rows: matchRows } = await pool.query(
      `SELECT current_innings, current_over FROM matches WHERE id = $1`,
      [id]
    );
    if (!matchRows[0]) {
      return res.status(404).json({ error: 'Match not found' });
    }
    const { current_innings, current_over } = matchRows[0];

    if (innNum < current_innings || (innNum === current_innings && overNum <= current_over)) {
      return res.status(400).json({ error: 'Prediction locked: this over has already started' });
    }

    const { rows } = await pool.query(
      `INSERT INTO predictions (match_id, user_id, innings, over_num, bucket)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, match_id, user_id, innings, over_num AS over, bucket, points_awarded, created_at`,
      [id, req.user.id, innNum, overNum, bucket]
    );
    return res.status(201).json({ prediction: rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'You already submitted a prediction for this over' });
    }
    console.error('Prediction error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/matches/:id/leaderboard', async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT u.id AS user_id, u.name,
              COALESCE(SUM(p.points_awarded), 0)::int AS points,
              COUNT(p.id)::int AS predictions
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       ORDER BY points DESC, predictions ASC
       LIMIT 20`,
      [id]
    );
    return res.json({ leaderboard: rows });
  } catch (err) {
    console.error('Leaderboard error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/matches/:id/chat', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, match_id, user_id, user_name, text, created_at
       FROM chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.params.id]
    );
    return res.json({ messages: rows.reverse() });
  } catch (err) {
    console.error('Chat fetch error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
  const { id } = req.params;
  const text = (req.body?.text || '').trim();
  if (!text) {
    return res.status(400).json({ error: 'Message text is required' });
  }
  if (isChatRateLimited(req.user.id)) {
    return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
  }
  if (await isMessageAbusive(text)) {
    return res.status(422).json({ error: 'Message blocked by AI moderation' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO chat_messages (match_id, user_id, user_name, text)
       VALUES ($1, $2, $3, $4)
       RETURNING id, match_id, user_id, user_name, text, created_at`,
      [id, req.user.id, req.user.name, text]
    );
    const msg = rows[0];
    broadcastToMatch(id, { type: 'chat', ...msg });
    return res.status(201).json({ message: msg });
  } catch (err) {
    console.error('Chat post error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

const PORT = process.env.PORT || 5000;
const DEMO_INTERVAL_MS = 4500; // Snappy 4.5s per ball for Demo simulator

server.listen(PORT, () => {
  console.log(`Krikbuzz Live API listening on http://localhost:${PORT}`);
  startDemoSimulator(DEMO_INTERVAL_MS);

  // Single server-side poller aligned with CACHE_TTL_MS (30s)
  setInterval(() => {
    fetch(`http://localhost:${PORT}/api/external/matches`).catch(() => {});
  }, CACHE_TTL_MS);
});