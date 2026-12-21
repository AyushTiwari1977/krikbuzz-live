const { broadcastToMatch } = require('./wsHub');

let cachedData = { live: [], upcoming: [] };
let lastFetched = 0;

async function fetchLiveMatches() {
  const apiKey = process.env.CRIC_API_KEY;
  if (!apiKey) {
    console.warn('[LivePoller] CRIC_API_KEY is missing from environment');
    return cachedData;
  }

  // Cache for 5 minutes to protect free-tier quota
  if (
    Date.now() - lastFetched < 5 * 60 * 1000 &&
    (cachedData.live.length > 0 || cachedData.upcoming.length > 0)
  ) {
    return cachedData;
  }

  try {
    const url = `https://api.cricapi.com/v1/currentMatches?apikey=${apiKey}&offset=0`;
    const resp = await fetch(url);
    const data = await resp.json();

    if (data.status !== 'success' || !Array.isArray(data.data)) {
      console.warn('[LivePoller] API error:', data.reason || data.status);
      return cachedData;
    }

    const formatted = data.data.map((m) => ({
      id: m.id,
      name: m.name,
      matchType: m.matchType || 't20',
      status: m.status,
      venue: m.venue,
      dateTimeGMT: m.dateTimeGMT || m.date,
      teams: m.teams || [],
      matchStarted: Boolean(m.matchStarted),
      matchEnded: Boolean(m.matchEnded),
      score: (m.score || []).map((s) => ({
        inning: s.inning,
        runs: s.r,
        wickets: s.w,
        overs: s.o,
      })),
    }));

    const live = formatted.filter((m) => m.matchStarted).slice(0, 10);
    const upcoming = formatted.filter((m) => !m.matchStarted).slice(0, 10);

    cachedData = { live, upcoming };
    lastFetched = Date.now();
    broadcastToMatch('live-hub', { type: 'live_matches', ...cachedData });
    return cachedData;
  } catch (err) {
    console.error('[LivePoller] Fetch error:', err.message);
    return cachedData;
  }
}

module.exports = { fetchLiveMatches };