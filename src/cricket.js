'use strict';
/** Pure cricket logic: scoreboard maths, ball outcomes, prediction scoring.
 *  Kept dependency-free so it is unit-testable and explainable in the walkthrough. */

const TEAMS = {
  'Chennai Kings': ['A. opener', 'R. batter', 'V. middle', 'S. finisher', 'K. keeper', 'D. allrounder', 'P. spinner', 'M. pacer', 'J. bowler', 'T. tail', 'N. eleven'],
  'Mumbai Stars': ['I. opener', 'S. batter', 'T. middle', 'H. finisher', 'Q. keeper', 'P. allrounder', 'K. spinner', 'B. pacer', 'J. bowler', 'R. tail', 'L. eleven'],
};
const MATCHES = [
  { id: 'demo', source: 'simulator', title: 'Chennai Kings vs Mumbai Stars', venue: 'Chepauk, Chennai', format: 'T20', teamA: 'Chennai Kings', teamB: 'Mumbai Stars', status: 'live', statusText: 'Demo simulator match — generated ball by ball, not a real fixture' },
];
const MAX_OVERS = 20;

/** Weighted outcome for one delivery. Returns {runs, extra, wicket, legal}. */
function randomOutcome(rng = Math.random) {
  const r = rng();
  if (r < 0.03) return { runs: 1, extra: 'wide', wicket: false, legal: false };
  if (r < 0.05) return { runs: 1, extra: 'noball', wicket: false, legal: false };
  if (r < 0.10) return { runs: 0, extra: null, wicket: true, legal: true };
  if (r < 0.42) return { runs: 0, extra: null, wicket: false, legal: true };
  if (r < 0.72) return { runs: 1, extra: null, wicket: false, legal: true };
  if (r < 0.82) return { runs: 2, extra: null, wicket: false, legal: true };
  if (r < 0.85) return { runs: 3, extra: null, wicket: false, legal: true };
  if (r < 0.95) return { runs: 4, extra: null, wicket: false, legal: true };
  return { runs: 6, extra: null, wicket: false, legal: true };
}

const isLegal = (b) => b.legal !== false && !b.extra;

/** Scoreboard for the current epoch+innings from stored balls. Correct to the ball:
 *  overs count legal deliveries only; run rate = runs / legal overs. */
function scoreboard(balls) {
  if (!balls.length) return { runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, innings: 1, epoch: 1, battingTeam: MATCHES[0].teamA, lastSeq: 0 };
  const last = balls[balls.length - 1];
  const cur = balls.filter((b) => b.epoch === last.epoch && b.innings === last.innings);
  const runs = cur.reduce((s, b) => s + b.runs, 0);
  const wickets = cur.filter((b) => b.wicket).length;
  const legalBalls = cur.filter(isLegal).length;
  return {
    runs, wickets, legalBalls,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls ? +(runs / (legalBalls / 6)).toFixed(2) : 0,
    innings: last.innings, epoch: last.epoch,
    battingTeam: last.battingTeam, bowlingTeam: last.bowlingTeam,
    currentOver: Math.floor(legalBalls / 6), // 0-indexed over in progress / next
    ballsInOver: legalBalls % 6,
    lastSeq: last.seq,
  };
}

const BUCKETS = ['0-5', '6-10', '11+'];
function bucketForRuns(runs) { return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'; }
/** 10 exact bucket, 3 adjacent bucket, else 0. */
function predictionPoints(bucket, actualRuns) {
  const diff = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketForRuns(actualRuns)));
  return diff === 0 ? 10 : diff === 1 ? 3 : 0;
}
/** A prediction is open only for an over that has not started yet. */
function predictionOpen(sb, innings, over) {
  if (innings !== sb.innings) return innings === sb.innings + 1 && over === 0;
  if (over > sb.currentOver) return true;
  // Between overs (or before the first ball) the next over has not started
  // yet, so predicting it is still open; it locks on its first legal ball.
  return over === sb.currentOver && sb.ballsInOver === 0;
}
module.exports = { TEAMS, MATCHES, MAX_OVERS, randomOutcome, isLegal, scoreboard, BUCKETS, bucketForRuns, predictionPoints, predictionOpen };
