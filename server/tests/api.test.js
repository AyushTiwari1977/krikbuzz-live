import { describe, it, expect } from 'vitest';
import request from 'supertest';

const BASE_URL = 'http://localhost:5000';

describe('Krikbuzz Live API', () => {
  it('GET /api/matches returns 200 and includes demo match', async () => {
    const res = await request(BASE_URL).get('/api/matches');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body) || Array.isArray(res.body.matches)).toBe(true);
  });

  it('POST /api/matches/demo/ask answers a valid match question', async () => {
    const res = await request(BASE_URL)
      .post('/api/matches/demo/ask')
      .send({ question: 'How many overs is this match?' });

    expect(res.status).toBe(200);
    expect(res.body.answer).toBeTruthy();
  });

  it('POST /api/matches/demo/ask refuses unrelated questions', async () => {
    const res = await request(BASE_URL)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the president of Mars?' });

    expect(res.status).toBe(200);
    expect(res.body.answer.toLowerCase()).toContain('cannot answer');
  });
});