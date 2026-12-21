const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:5000';

export function getToken() {
  return localStorage.getItem('krikbuzz_token');
}

export function setAuth(token, user) {
  if (token && user) {
    localStorage.setItem('krikbuzz_token', token);
    localStorage.setItem('krikbuzz_user', JSON.stringify(user));
  } else {
    localStorage.removeItem('krikbuzz_token');
    localStorage.removeItem('krikbuzz_user');
  }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem('krikbuzz_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const resp = await fetch(`${API_URL}${path}`, { ...options, headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `Request failed (${resp.status})`);
    err.status = resp.status;
    throw err;
  }
  return data;
}

export const api = {
  signup: (name, email, password) =>
    request('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),

    getLiveMatches: () => request('/api/live-matches'),
  login: (email, password) =>
    request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  getMatches: () => request('/api/matches'),
  getBalls: (matchId, since = 0) => request(`/api/matches/${matchId}/balls?since=${since}`),
  getLeaderboard: (matchId) => request(`/api/matches/${matchId}/leaderboard`),
  getChat: (matchId) => request(`/api/matches/${matchId}/chat`),
  submitPrediction: (matchId, innings, over, bucket) =>
    request(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings, over, bucket }),
    }),
  sendChat: (matchId, text) =>
    request(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  askMatch: (matchId, question) =>
    request(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
  getWsUrl: (matchId, since = 0) => `${WS_URL}/ws?matchId=${matchId}&since=${since}`,
};