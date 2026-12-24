'use strict';
/** Pure cricket logic: formats, fixtures, scoreboard maths, outcomes, scoring.
 *  Dependency-free so it is unit-testable and explainable in the walkthrough. */

/** Format rules for the simulator. Test cricket has no fixed over limit in
 *  real life; the simulator caps an innings at 90 overs (a full day's play)
 *  so a demo match always progresses. Labelled as simulator everywhere. */
const FORMATS = {
  T20: { maxOvers: 20, innings: 2, parScore: 165, label: 'T20' },
  ODI: { maxOvers: 50, innings: 2, parScore: 285, label: 'ODI' },
  TEST: { maxOvers: 90, innings: 4, parScore: 320, label: 'Test' },
};
const formatOf = (match) => FORMATS[String(match?.format || 'T20').toUpperCase()] || FORMATS.T20;

function squad(prefix) {
  return ['opener', 'batter', 'middle', 'finisher', 'keeper', 'allrounder',
    'spinner', 'pacer', 'bowler', 'tail', 'eleven'].map((r, i) => `${prefix}${i + 1}. ${r}`);
}
const TEAMS = {
  'Chennai Kings': ['A. opener', 'R. batter', 'V. middle', 'S. finisher', 'K. keeper', 'D. allrounder', 'P. spinner', 'M. pacer', 'J. bowler', 'T. tail', 'N. eleven'],
  'Mumbai Stars': ['I. opener', 'S. batter', 'T. middle', 'H. finisher', 'Q. keeper', 'P. allrounder', 'K. spinner', 'B. pacer', 'J. bowler', 'R. tail', 'L. eleven'],
  'Bengaluru Royals': squad('B'),
  'Hyderabad Suns': squad('H'),
  India: squad('IND'),
  Australia: squad('AUS'),
  England: squad('ENG'),
  'New Zealand': squad('NZ'),
};

/** Simulator fixtures across every format. `demo` stays the default T20 so
 *  existing links, tests and the submission contract keep working. */
const MATCHES = [
  { id: 'demo', source: 'simulator', title: 'Chennai Kings vs Mumbai Stars', venue: 'Chepauk, Chennai', format: 'T20', series: 'Krikbuzz Simulator League', descriptor: 'Match 1', shortA: 'CK', shortB: 'MS', teamA: 'Chennai Kings', teamB: 'Mumbai Stars', status: 'live', statusText: 'Demo simulator match — generated ball by ball, not a real fixture' },
  { id: 'sim-t20-blr-hyd', source: 'simulator', title: 'Bengaluru Royals vs Hyderabad Suns', venue: 'Chinnaswamy, Bengaluru', format: 'T20', series: 'Krikbuzz Simulator League', descriptor: 'Match 2', shortA: 'BR', shortB: 'HS', teamA: 'Bengaluru Royals', teamB: 'Hyderabad Suns', status: 'live', statusText: 'Demo simulator match — generated ball by ball, not a real fixture' },
  { id: 'sim-odi-ind-aus', source: 'simulator', title: 'India vs Australia', venue: 'Wankhede, Mumbai', format: 'ODI', series: 'Simulator ODI Series', descriptor: '1st ODI', shortA: 'IND', shortB: 'AUS', teamA: 'India', teamB: 'Australia', status: 'live', statusText: 'Demo simulator match — generated ball by ball, not a real fixture' },
  { id: 'sim-test-eng-nz', source: 'simulator', title: 'England vs New Zealand', venue: "Lord's, London", format: 'TEST', series: 'Simulator Test Championship', descriptor: '1st Test', shortA: 'ENG', shortB: 'NZ', teamA: 'England', teamB: 'New Zealand', status: 'live', statusText: 'Demo simulator match — 90-over innings cap, not a real fixture' },
];
const MAX_OVERS = 20; // T20 default, kept for contract/back-compat
/** XI for any team: named squads for simulator fixtures, generated roles for
 *  real teams in a simulated companion (never claimed as real players). */
function squadFor(team) {
  if (TEAMS[team]) return TEAMS[team];
  const short = String(team || 'Team').split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase() || 'TM';
  return squad(short);
}
const matchById = (id) => MATCHES.find((m) => m.id === id) || null;

/** Weighted outcome for one delivery. Returns {runs, extra, wicket, legal}.
 *  Longer formats score slower and lose wickets less often per ball. */
function randomOutcome(rng = Math.random, format = 'T20') {
  const r = rng();
  const f = String(format).toUpperCase();
  if (f === 'TEST') {
    if (r < 0.02) return { runs: 1, extra: 'wide', wicket: false, legal: false };
    if (r < 0.035) return { runs: 1, extra: 'noball', wicket: false, legal: false };
    if (r < 0.065) return { runs: 0, extra: null, wicket: true, legal: true };
    if (r < 0.62) return { runs: 0, extra: null, wicket: false, legal: true };
    if (r < 0.88) return { runs: 1, extra: null, wicket: false, legal: true };
    if (r < 0.94) return { runs: 2, extra: null, wicket: false, legal: true };
    if (r < 0.95) return { runs: 3, extra: null, wicket: false, legal: true };
    if (r < 0.995) return { runs: 4, extra: null, wicket: false, legal: true };
    return { runs: 6, extra: null, wicket: false, legal: true };
  }
  if (f === 'ODI') {
    if (r < 0.025) return { runs: 1, extra: 'wide', wicket: false, legal: false };
    if (r < 0.04) return { runs: 1, extra: 'noball', wicket: false, legal: false };
    if (r < 0.075) return { runs: 0, extra: null, wicket: true, legal: true };
    if (r < 0.50) return { runs: 0, extra: null, wicket: false, legal: true };
    if (r < 0.80) return { runs: 1, extra: null, wicket: false, legal: true };
    if (r < 0.88) return { runs: 2, extra: null, wicket: false, legal: true };
    if (r < 0.90) return { runs: 3, extra: null, wicket: false, legal: true };
    if (r < 0.98) return { runs: 4, extra: null, wicket: false, legal: true };
    return { runs: 6, extra: null, wicket: false, legal: true };
  }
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

/** Scoreboard for the current epoch+innings from stored balls. Correct to the
 *  ball: overs count legal deliveries only; run rate = runs / legal overs. */
function scoreboard(balls, match) {
  const m = match || MATCHES[0];
  if (!balls.length) return { runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, innings: 1, epoch: 1, battingTeam: m.teamA, bowlingTeam: m.teamB, currentOver: 0, ballsInOver: 0, lastSeq: 0 };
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
    currentOver: Math.floor(legalBalls / 6),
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
  return over === sb.currentOver && sb.ballsInOver === 0;
}
module.exports = { TEAMS, squadFor, MATCHES, MAX_OVERS, FORMATS, formatOf, matchById, randomOutcome, isLegal, scoreboard, BUCKETS, bucketForRuns, predictionPoints, predictionOpen };
