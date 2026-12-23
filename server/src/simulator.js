const pool = require('./db');
const { broadcastToMatch, formatBallEvent } = require('./wsHub');

const TEAMS = {
  1: {
    name: 'IND',
    batters: [
      'R. Sharma', 'S. Gill', 'V. Kohli', 'S. Yadav', 'H. Pandya',
      'R. Jadeja', 'A. Patel', 'K. Yadav', 'M. Siraj', 'J. Bumrah', 'A. Singh',
    ],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'],
  },
  2: {
    name: 'AUS',
    batters: [
      'T. Head', 'M. Marsh', 'S. Smith', 'G. Maxwell', 'M. Stoinis',
      'J. Inglis', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood', 'N. Ellis',
    ],
    bowlers: ['J. Bumrah', 'M. Siraj', 'A. Singh', 'H. Pandya', 'R. Jadeja'],
  },
};

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'run out'];
const TOTAL_OVERS_PER_INNINGS = 5;

let matchState = {
  innings: 1,
  strikerIdx: 0,
  nonStrikerIdx: 1,
  nextBatterIdx: 2,
  bowlerIdx: 0,
};

function resetMatchState(innings = 1) {
  matchState = {
    innings,
    strikerIdx: 0,
    nonStrikerIdx: 1,
    nextBatterIdx: 2,
    bowlerIdx: 0,
  };
}

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function rollDelivery() {
  const r = Math.random();
  if (r < 0.06) return { isLegal: false, runsOffBat: 0, extras: 1, extraType: 'wide', isWicket: false, wicketType: null };
  if (r < 0.09) return { isLegal: false, runsOffBat: 1, extras: 1, extraType: 'noball', isWicket: false, wicketType: null };
  if (r < 0.16) return { isLegal: true, runsOffBat: 0, extras: 0, extraType: null, isWicket: true, wicketType: pickRandom(WICKET_TYPES) };
  if (r < 0.36) return { isLegal: true, runsOffBat: 0, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.62) return { isLegal: true, runsOffBat: 1, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.76) return { isLegal: true, runsOffBat: 2, extras: 0, extraType: null, isWicket: false, wicketType: null };
  if (r < 0.90) return { isLegal: true, runsOffBat: 4, extras: 0, extraType: null, isWicket: false, wicketType: null };
  return { isLegal: true, runsOffBat: 6, extras: 0, extraType: null, isWicket: false, wicketType: null };
}

const BUCKETS = ['0-5', '6-10', '11+'];

function getBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function scorePrediction(predicted, actual) {
  const diff = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

async function scoreCompletedOver(matchId, innings, overNum) {
  try {
    const { rows: runRows } = await pool.query(
      `SELECT COALESCE(SUM(total_runs), 0)::int AS over_runs
       FROM balls
       WHERE match_id = $1 AND innings = $2 AND over_num = $3`,
      [matchId, innings, overNum]
    );
    const actualBucket = getBucket(runRows[0].over_runs);

    const { rows: preds } = await pool.query(
      `SELECT id, bucket FROM predictions
       WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND points_awarded IS NULL`,
      [matchId, innings, overNum]
    );

    if (preds.length === 0) return;

    for (const p of preds) {
      const pts = scorePrediction(p.bucket, actualBucket);
      await pool.query(
        `UPDATE predictions SET points_awarded = $1 WHERE id = $2`,
        [pts, p.id]
      );
    }

    broadcastToMatch(matchId, {
      type: 'leaderboard_update',
      matchId,
      innings,
      over: overNum,
      actualBucket,
      overRuns: runRows[0].over_runs,
    });
    console.log(`[Score] Scored Inn ${innings} Ov ${overNum} -> ${runRows[0].over_runs} runs (${actualBucket})`);
  } catch (err) {
    console.error('Scoring error:', err);
  }
}

async function generateAsyncCommentary(matchId, ballRow) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const ballSummary = JSON.stringify({
      innings: ballRow.innings,
      over: `${ballRow.over_num}.${ballRow.ball_in_over}`,
      batter: ballRow.batter,
      bowler: ballRow.bowler,
      runsOffBat: ballRow.runs_off_bat,
      extras: ballRow.extras,
      extraType: ballRow.extra_type,
      isWicket: ballRow.is_wicket,
      wicketType: ballRow.wicket_type,
    });

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Write ONE short, punchy cricket commentary line (max 15 words) strictly using this ball JSON. Do not invent scores, match situation, or extra facts.\nBall: ${ballSummary}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 40 },
        }),
      }
    );

    if (!resp.ok) return;
    const data = await resp.json();
    const line = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!line) return;

    await pool.query(
      `UPDATE balls SET commentary = $1 WHERE id = $2`,
      [line, ballRow.id]
    );

    broadcastToMatch(matchId, {
      type: 'commentary_update',
      matchId,
      seq: ballRow.seq,
      commentary: line,
    });
  } catch (err) {
    console.error('AI commentary error:', err.message);
  } finally {
    clearTimeout(timer);
  }
}

async function generateSingleBall(matchId = 'demo') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: lastRows } = await client.query(
      `SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1`,
      [matchId]
    );

    const last = lastRows[0];
    let nextSeq = last ? last.seq + 1 : 1;
    let innings = last ? last.innings : 1;
    let overNum = 0;
    let legalBallsInOver = 0;

    if (last) {
      const { rows: innStats } = await client.query(
        `SELECT
           COALESCE(SUM(CASE WHEN is_legal THEN 1 ELSE 0 END), 0)::int AS legal_balls,
           COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets
         FROM balls
         WHERE match_id = $1 AND innings = $2`,
        [matchId, innings]
      );

      const totalLegalBalls = innStats[0].legal_balls;
      const totalWickets = innStats[0].wickets;

      overNum = Math.floor(totalLegalBalls / 6);
      legalBallsInOver = totalLegalBalls % 6;

      // Switch innings or reset match when overs complete or 10 wickets fall
      if (totalLegalBalls >= TOTAL_OVERS_PER_INNINGS * 6 || totalWickets >= 10) {
        if (innings === 1) {
          innings = 2;
          overNum = 0;
          legalBallsInOver = 0;
          resetMatchState(2);
          console.log(`[Simulator] Innings 1 ended (${totalWickets} wkts). Starting Innings 2.`);
        } else {
          await client.query(`DELETE FROM balls WHERE match_id = $1`, [matchId]);
          nextSeq = 1;
          innings = 1;
          overNum = 0;
          legalBallsInOver = 0;
          resetMatchState(1);
          console.log('[Simulator] Match ended! Resetting Demo T5.');
        }
      }
    } else {
      resetMatchState(1);
    }

    // Keep in-memory state aligned with the current innings
    if (matchState.innings !== innings) {
      resetMatchState(innings);
    }

    const battingOrder = TEAMS[innings].batters;
    const bowlingOrder = TEAMS[innings].bowlers;
    const batter = battingOrder[matchState.strikerIdx] || battingOrder[battingOrder.length - 1];
    const bowler = bowlingOrder[matchState.bowlerIdx % bowlingOrder.length];

    const d = rollDelivery();
    const ballInOver = d.isLegal ? legalBallsInOver + 1 : legalBallsInOver;
    const totalRuns = d.runsOffBat + d.extras;

    const fallbackCommentary = d.isWicket
      ? `OUT! ${bowler} strikes — ${batter} is ${d.wicketType}.`
      : d.extraType
      ? `${d.extraType.toUpperCase()} by ${bowler}, ${totalRuns} extra run(s) added.`
      : d.runsOffBat === 6
      ? `SIX! ${batter} launches ${bowler} over the ropes!`
      : d.runsOffBat === 4
      ? `FOUR! ${batter} crunches ${bowler} through the gap.`
      : d.runsOffBat === 0
      ? `Dot ball from ${bowler} to ${batter}.`
      : `${batter} works ${bowler} for ${d.runsOffBat}.`;

    const { rows: inserted } = await client.query(
      `INSERT INTO balls (
        match_id, seq, innings, over_num, ball_in_over, is_legal,
        runs_off_bat, extras, extra_type, total_runs,
        is_wicket, wicket_type, batter, bowler, commentary
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      RETURNING *`,
      [
        matchId, nextSeq, innings, overNum, ballInOver, d.isLegal,
        d.runsOffBat, d.extras, d.extraType, totalRuns,
        d.isWicket, d.wicketType, batter, bowler, fallbackCommentary,
      ]
    );

    await client.query(
      `UPDATE matches SET current_innings = $1, current_over = $2, updated_at = NOW() WHERE id = $3`,
      [innings, overNum, matchId]
    );

    await client.query('COMMIT');

    // Advance real cricket state after commit
    if (d.isWicket) {
      matchState.strikerIdx = matchState.nextBatterIdx;
      matchState.nextBatterIdx += 1;
    } else if (d.runsOffBat % 2 === 1) {
      [matchState.strikerIdx, matchState.nonStrikerIdx] = [matchState.nonStrikerIdx, matchState.strikerIdx];
    }

    if (d.isLegal && ballInOver === 6) {
      [matchState.strikerIdx, matchState.nonStrikerIdx] = [matchState.nonStrikerIdx, matchState.strikerIdx];
      matchState.bowlerIdx += 1;
      scoreCompletedOver(matchId, innings, overNum);
    }

    const ballRow = inserted[0];
    broadcastToMatch(matchId, formatBallEvent(ballRow));
    generateAsyncCommentary(matchId, ballRow);
    console.log(`[Ball #${ballRow.seq}] ${TEAMS[innings].name} Inn ${innings} Ov ${overNum}.${ballInOver} | ${ballRow.commentary}`);
    return ballRow;
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Simulator error:', err);
    return null;
  } finally {
    client.release();
  }
}

let intervalId = null;

function startDemoSimulator(intervalMs = 3000) {
  if (intervalId) return;
  console.log(`Starting always-live demo simulator (${intervalMs}ms/ball)`);
  intervalId = setInterval(() => {
    generateSingleBall('demo');
  }, intervalMs);
}

module.exports = { startDemoSimulator, generateSingleBall };