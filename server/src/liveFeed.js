const { broadcastToMatch } = require('./wsHub');

const API_KEY = process.env.CRICKET_API_KEY || process.env.CRIC_API_KEY;
const POLL_MS = Number(process.env.LIVE_POLL_MS) || 60000;
const API_URL = `https://api.cricapi.com/v1/currentMatches?apikey=${API_KEY}&offset=0`;

let latestMatches = [];
let pollTimer = null;

function getLatestLiveMatches() {
  return latestMatches;
}

async function fetchLiveMatches() {
  if (!API_KEY) {
    console.warn('[LiveFeed] CRICKET_API_KEY / CRIC_API_KEY is missing in server/.env');
    return;
  }

  try {
    const resp = await fetch(API_URL);
    if (!resp.ok) {
      console.error(`[LiveFeed] API HTTP error: ${resp.status}`);
      return;
    }

    const json = await resp.json();

    if (json.status === 'failure' || !Array.isArray(json.data)) {
      console.error('[LiveFeed] API response issue:', json.reason || json);
      return;
    }

    const allMatches = json.data;
    const liveOnly = allMatches.filter((m) => m.matchStarted && !m.matchEnded);

    latestMatches = (liveOnly.length > 0 ? liveOnly : allMatches.slice(0, 6)).map((m) => ({
      id: m.id,
      name: m.name,
      status: m.status,
      venue: m.venue,
      isLive: Boolean(m.matchStarted && !m.matchEnded),
      teams: m.teams || [],
      scores: (m.score || []).map((s) => ({
        inning: s.inning,
        runs: s.r,
        wickets: s.w,
        overs: s.o,
      })),
      updatedAt: new Date().toISOString(),
    }));

    for (const match of latestMatches) {
      broadcastToMatch(match.id, {
        type: 'live_score_update',
        matchId: match.id,
        match,
      });
    }

    console.log(
      `[LiveFeed] API returned ${allMatches.length} total (${liveOnly.length} live). Showing ${latestMatches.length}.`
    );
  } catch (err) {
    console.error('[LiveFeed] Fetch failed:', err.message);
  }
}

function startLiveFeed() {
  if (pollTimer) return;
  console.log(`[LiveFeed] Polling real-time cricket API every ${POLL_MS / 1000}s`);
  fetchLiveMatches();
  pollTimer = setInterval(fetchLiveMatches, POLL_MS);
}

module.exports = { startLiveFeed, getLatestLiveMatches };