const { WebSocketServer } = require('ws');
const pool = require('./db');

const rooms = new Map();

function getRoom(matchId) {
  if (!rooms.has(matchId)) {
    rooms.set(matchId, new Set());
  }
  return rooms.get(matchId);
}

function broadcastToMatch(matchId, payload) {
  const room = rooms.get(matchId);
  if (!room || room.size === 0) return;

  const message = JSON.stringify(payload);
  for (const ws of room) {
    if (ws.readyState === ws.OPEN) {
      if (ws._replaying) {
        ws._buffer.push(payload);
      } else {
        ws.send(message);
      }
    }
  }
}

function formatBallEvent(row) {
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.match_id,
    innings: row.innings,
    over: row.over_num,
    ballInOver: row.ball_in_over,
    isLegal: row.is_legal,
    runsOffBat: row.runs_off_bat,
    extras: row.extras,
    extraType: row.extra_type,
    totalRuns: row.total_runs,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    batter: row.batter,
    bowler: row.bowler,
    commentary: row.commentary,
    createdAt: row.created_at,
  };
}

function attachWebSocketServer(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const matchId = url.searchParams.get('matchId') || 'demo';
    const rawSince = url.searchParams.get('since');
    const since = rawSince !== null ? Math.max(0, parseInt(rawSince, 10) || 0) : null;

    ws._replaying = since !== null;
    ws._buffer = [];

    const room = getRoom(matchId);
    room.add(ws);

    ws.on('close', () => {
      room.delete(ws);
      if (room.size === 0) rooms.delete(matchId);
    });

    ws.on('error', () => {
      room.delete(ws);
    });

    if (since !== null) {
      try {
        const { rows } = await pool.query(
          `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`,
          [matchId, since]
        );

        let lastSentSeq = since;
        for (const row of rows) {
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify(formatBallEvent(row)));
            lastSentSeq = Math.max(lastSentSeq, row.seq);
          }
        }

        ws._replaying = false;
        for (const event of ws._buffer) {
          if (ws.readyState !== ws.OPEN) break;
          if (event.type === 'ball' && event.seq <= lastSentSeq) continue;
          ws.send(JSON.stringify(event));
        }
        ws._buffer = [];
      } catch (err) {
        console.error('WS replay error:', err);
        ws._replaying = false;
        ws._buffer = [];
      }
    }
  });

  return wss;
}

module.exports = { attachWebSocketServer, broadcastToMatch, formatBallEvent };