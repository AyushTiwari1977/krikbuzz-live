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

const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || '*' }));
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

// Required contract: Grounded "Ask the match"
app.post('/api/matches/:id/ask', async (req, res) => {
  const { id } = req.params;
  const question = (req.body?.question || '').trim();
  if (!question) {
    return res.status(400).json({ error: 'question is required' });
  }

  try {
    // 1. Pull exact, verified stats from Postgres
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
      // Deterministic fallback when no API key is configured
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


// Fetch real-world live matches from CricketData.org (30s cached)
app.get('/api/live-matches', async (_req, res) => {
  const data = await fetchLiveMatches();
  return res.json({
    matches: data.live,      // keeps backward compatibility
    live: data.live,
    upcoming: data.upcoming,
  });
});
const server = http.createServer(app);
attachWebSocketServer(server);

// In-memory sliding window rate limit: 5 messages per 10 seconds per user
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

// Fast binary AI moderation with keyword fallback so it never hangs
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

// Required contract: Submit prediction (locked once over starts, 1 per fan per over)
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

    // Lock if the requested over has already started or passed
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

// Required contract: Live leaderboard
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

// Fetch recent chat history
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

// Required contract: Realtime fan chat with rate limit + AI moderation (HTTP 422 on abuse)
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
server.listen(PORT, () => {
  console.log(`Krikbuzz Live API listening on http://localhost:${PORT}`);
  startDemoSimulator(3000);
});