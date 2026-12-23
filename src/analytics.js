'use strict';
/**
 * Grounded match analytics computed ONLY from stored balls:
 * win probability, momentum, required run rate, partnership, last-10,
 * top scorer/bowler, and the G2 innings summary (3 highlights).
 * Every number here is derived from the ball records passed in — nothing
 * is generated or fetched. The win-probability model is a transparent
 * logistic heuristic (documented in ARCHITECTURE.md), not a black box.
 */
const { scoreboard, isLegal, MAX_OVERS } = require('./cricket');

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const clamp01 = (x) => Math.min(0.99, Math.max(0.01, x));
const PAR_SCORE = 165; // typical T20 par used only as innings-1 baseline

function inningsBalls(balls, epoch, innings) {
  return balls.filter((b) => b.epoch === epoch && b.innings === innings);
}
function totals(cur) {
  return {
    runs: cur.reduce((s, b) => s + b.runs, 0),
    wickets: cur.filter((b) => b.wicket).length,
    legalBalls: cur.filter(isLegal).length,
  };
}

/**
 * Win probability for the BATTING team, 0..1.
 * Innings 1: project a final total from current rate + wickets in hand,
 * compare with par. Innings 2: runs needed vs balls/wickets left and
 * required rate vs scoring rate. Decided chases return 0/1 (draw 0.5).
 */
function winProbability(balls) {
  if (!balls.length) return { batting: 0.5, bowling: 0.5, basis: 'no balls yet' };
  const sb = scoreboard(balls);
  const cur = inningsBalls(balls, sb.epoch, sb.innings);
  const t = totals(cur);
  const ballsLeft = Math.max(0, MAX_OVERS * 6 - t.legalBalls);
  const wicketsLeft = Math.max(0, 10 - t.wickets);
  const rr = t.legalBalls ? t.runs / (t.legalBalls / 6) : 0;

  if (sb.innings === 2) {
    const first = totals(inningsBalls(balls, sb.epoch, 1));
    const target = first.runs + 1;
    const needed = target - t.runs;
    if (needed <= 0) return { batting: 1, bowling: 0, basis: 'target reached', target, needed: 0 };
    if (ballsLeft === 0 || wicketsLeft === 0) {
      const tied = needed === 1;
      return { batting: tied ? 0.5 : 0, bowling: tied ? 0.5 : 1, basis: tied ? 'scores level' : 'innings over', target, needed };
    }
    const requiredRate = needed / (ballsLeft / 6);
    // Resource pressure: required rate above scoring rate and wickets lost
    // both push probability down; balls in hand cushion it.
    const score = (rr - requiredRate) * 0.55 + (wicketsLeft - 5) * 0.22 + Math.min(ballsLeft, 60) / 60 * 0.2;
    const batting = clamp01(sigmoid(score));
    return { batting: +batting.toFixed(3), bowling: +(1 - batting).toFixed(3),
      basis: `need ${needed} off ${ballsLeft} balls, ${wicketsLeft} wickets in hand`, target, needed, requiredRate: +requiredRate.toFixed(2) };
  }
  // Innings 1 projection: remaining overs at a wicket-adjusted rate.
  const wicketFactor = 0.55 + 0.45 * (wicketsLeft / 10);
  // Blend current rate with par rate early (2 dot balls must not tank it);
  // the observed rate dominates as the innings progresses.
  const weight = Math.min(1, t.legalBalls / 60);
  const expectedRate = weight * rr + (1 - weight) * (PAR_SCORE / MAX_OVERS);
  const projected = t.runs + (ballsLeft / 6) * expectedRate * wicketFactor;
  const batting = clamp01(sigmoid((projected - PAR_SCORE) / 16));
  return { batting: +batting.toFixed(3), bowling: +(1 - batting).toFixed(3),
    basis: `projected ${Math.round(projected)} vs par ${PAR_SCORE}`, projected: Math.round(projected) };
}

/** Win-probability + runs momentum sampled after every ball of this innings. */
function momentumSeries(balls) {
  if (!balls.length) return [];
  const sb = scoreboard(balls);
  const start = balls.findIndex((b) => b.epoch === sb.epoch && b.innings === sb.innings);
  const points = [];
  for (let i = Math.max(0, start); i < balls.length; i++) {
    const upto = balls.slice(0, i + 1);
    const wp = winProbability(upto);
    const prev = points.length ? points[points.length - 1].winProb : 0.5;
    points.push({ seq: balls[i].seq, over: balls[i].over, ballInOver: balls[i].ballInOver,
      runs: balls[i].runs, wicket: !!balls[i].wicket, winProb: wp.batting,
      impact: +((wp.batting - prev) * 100).toFixed(1) });
  }
  return points;
}

function topBy(cur, pred, key, value) {
  const by = {};
  cur.filter(pred).forEach((b) => { by[b[key]] = (by[b[key]] || 0) + value(b); });
  const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
  return top ? { name: top[0], value: top[1] } : null;
}

/** Live insight cards: RRR, partnership, last 10 balls, top scorer/bowler. */
function insights(balls) {
  const sb = scoreboard(balls);
  const cur = balls.length ? inningsBalls(balls, sb.epoch, sb.innings) : [];
  const t = totals(cur);
  const ballsLeft = Math.max(0, MAX_OVERS * 6 - t.legalBalls);
  let target = null; let requiredRate = null; let needed = null;
  if (sb.innings === 2 && balls.length) {
    target = totals(inningsBalls(balls, sb.epoch, 1)).runs + 1;
    needed = Math.max(0, target - t.runs);
    requiredRate = ballsLeft ? +(needed / (ballsLeft / 6)).toFixed(2) : null;
  }
  // Current partnership: runs/balls since the last wicket (or innings start).
  let partnership = { runs: 0, balls: 0 };
  for (let i = cur.length - 1; i >= 0; i--) {
    if (cur[i].wicket) break;
    partnership.runs += cur[i].runs;
    if (isLegal(cur[i])) partnership.balls += 1;
  }
  const last10 = cur.slice(-10).map((b) => ({
    seq: b.seq, runs: b.runs, wicket: !!b.wicket, extra: b.extra || null,
    label: b.wicket ? 'W' : b.extra === 'wide' ? 'wd' : b.extra === 'noball' ? 'nb' : String(b.runs),
  }));
  const topScorer = topBy(cur, (b) => !b.extra, 'batter', (b) => b.runs);
  const topBowler = topBy(cur, (b) => b.wicket, 'bowler', () => 1);
  const boundaries = cur.filter((b) => b.runs === 4 || b.runs === 6).length;
  return {
    scoreboard: sb, winProbability: winProbability(balls),
    target, needed, ballsLeft, requiredRate,
    partnership, last10,
    topScorer: topScorer && { name: topScorer.name, runs: topScorer.value },
    topBowler: topBowler && { name: topBowler.name, wickets: topBowler.value },
    boundaries,
  };
}

/**
 * G2 innings summary: exactly 3 highlights, every fact computed from the
 * stored balls of the requested (or latest) innings. On-demand safe at any
 * point; `complete` says whether the innings has actually ended.
 */
function inningsSummary(balls, opts = {}) {
  if (!balls.length) {
    return { epoch: 1, innings: 1, complete: false, highlights: [],
      message: 'No balls bowled yet — summary appears once play starts.' };
  }
  const sb = scoreboard(balls);
  const epoch = opts.epoch || sb.epoch;
  const innings = opts.innings || sb.innings;
  const cur = inningsBalls(balls, epoch, innings);
  if (!cur.length) {
    return { epoch, innings, complete: false, highlights: [],
      message: `No balls stored for innings ${innings} yet.` };
  }
  const t = totals(cur);
  const battingTeam = cur[cur.length - 1].battingTeam;
  const overs = `${Math.floor(t.legalBalls / 6)}.${t.legalBalls % 6}`;
  const runRate = t.legalBalls ? +(t.runs / (t.legalBalls / 6)).toFixed(2) : 0;
  const complete = t.legalBalls >= MAX_OVERS * 6 || t.wickets >= 10;
  const topScorer = topBy(cur, (b) => !b.extra, 'batter', (b) => b.runs);
  const topBowler = topBy(cur, (b) => b.wicket, 'bowler', () => 1);
  const fours = cur.filter((b) => b.runs === 4).length;
  const sixes = cur.filter((b) => b.runs === 6).length;
  // Biggest over by runs.
  const byOver = {};
  cur.forEach((b) => { byOver[b.over] = (byOver[b.over] || 0) + b.runs; });
  const biggest = Object.entries(byOver).sort((a, b) => b[1] - a[1])[0];

  const highlights = [
    `${battingTeam} ${complete ? 'finished' : 'are'} ${t.runs}/${t.wickets} in ${overs} overs at ${runRate} runs per over.`,
    topScorer
      ? `Top scorer: ${topScorer.name} with ${topScorer.value} runs${fours + sixes ? ` in an innings featuring ${fours} fours and ${sixes} sixes` : ''}.`
      : `No batter has scored yet; ${fours} fours and ${sixes} sixes so far.`,
    topBowler
      ? `Best bowler: ${topBowler.name} with ${topBowler.value} wicket${topBowler.value === 1 ? '' : 's'}${biggest ? `; biggest over was over ${Number(biggest[0]) + 1} with ${biggest[1]} runs` : ''}.`
      : `No wickets have fallen yet${biggest ? `; biggest over so far was over ${Number(biggest[0]) + 1} with ${biggest[1]} runs` : ''}.`,
  ];
  return {
    epoch, innings, battingTeam, complete,
    score: { runs: t.runs, wickets: t.wickets, overs, runRate },
    topScorer: topScorer && { name: topScorer.name, runs: topScorer.value },
    topBowler: topBowler && { name: topBowler.name, wickets: topBowler.value },
    boundaries: { fours, sixes },
    biggestOver: biggest ? { over: Number(biggest[0]) + 1, runs: biggest[1] } : null,
    highlights,
    generatedAt: new Date().toISOString(),
    source: 'computed from stored balls (grounded, no invented numbers)',
  };
}


/** Key moments auto-detected from stored balls (Cricbuzz highlights pattern):
 * wickets, batter fifties/hundreds, 15+ run overs, hat-trick balls. */
function keyMoments(balls) {
  if (!balls.length) return [];
  const sb = scoreboard(balls);
  const cur = inningsBalls(balls, sb.epoch, sb.innings);
  const moments = [];
  const batterRuns = {}; const milestones = new Set();
  const overRuns = {};
  cur.forEach((b) => {
    if (!b.extra) {
      const before = batterRuns[b.batter] || 0;
      batterRuns[b.batter] = before + b.runs;
      for (const m of [50, 100]) {
        if (before < m && batterRuns[b.batter] >= m && !milestones.has(b.batter + m)) {
          milestones.add(b.batter + m);
          moments.push({ seq: b.seq, over: `${b.over}.${b.ballInOver}`, type: 'milestone',
            title: `${b.batter} reaches ${m}`, detail: `${batterRuns[b.batter]} runs`, impact: 6 });
        }
      }
    }
    overRuns[b.over] = (overRuns[b.over] || 0) + b.runs;
    if (b.wicket) moments.push({ seq: b.seq, over: `${b.over}.${b.ballInOver}`, type: 'wicket',
      title: `Wicket — ${b.batter} out`, detail: `${b.bowler} strikes`, impact: 9 });
    else if (b.runs === 6) moments.push({ seq: b.seq, over: `${b.over}.${b.ballInOver}`, type: 'six',
      title: `Six by ${b.batter}`, detail: `off ${b.bowler}`, impact: 5 });
  });
  Object.entries(overRuns).filter(([, r]) => r >= 15).forEach(([ov, r]) => {
    const last = cur.filter((b) => b.over === Number(ov)).pop();
    moments.push({ seq: last.seq, over: `${ov}.6`, type: 'big-over',
      title: `Big over — ${r} runs`, detail: `over ${Number(ov) + 1}`, impact: 7 });
  });
  return moments.sort((a, b) => b.seq - a.seq).slice(0, 12);
}

/** Current batter-vs-bowler matchup from stored balls this innings. */
function matchup(balls) {
  if (!balls.length) return null;
  const sb = scoreboard(balls);
  const cur = inningsBalls(balls, sb.epoch, sb.innings);
  const last = cur[cur.length - 1];
  if (!last) return null;
  const faced = cur.filter((b) => b.batter === last.batter && b.bowler === last.bowler);
  return { batter: last.batter, bowler: last.bowler,
    runs: faced.reduce((s, b) => s + (b.extra ? 0 : b.runs), 0),
    balls: faced.filter(isLegal).length,
    wickets: faced.filter((b) => b.wicket).length,
    boundaries: faced.filter((b) => b.runs >= 4).length };
}

/** Pressure meter 0-100 for batting side: RRR gap + wickets + dot-ball rate. */
function pressure(balls) {
  if (!balls.length) return { score: 0, label: 'Calm', basis: 'no balls yet' };
  const ins = insights(balls);
  const cur = inningsBalls(balls, ins.scoreboard.epoch, ins.scoreboard.innings);
  const legal = cur.filter(isLegal);
  const dotRate = legal.length ? legal.filter((b) => b.runs === 0 && !b.wicket).length / legal.length : 0;
  const wicketPressure = ins.scoreboard.wickets * 6;
  const ratePressure = ins.requiredRate !== null && ins.requiredRate !== undefined
    ? Math.max(0, (ins.requiredRate - ins.scoreboard.runRate)) * 12
    : Math.max(0, (8 - ins.scoreboard.runRate)) * 6;
  const score = Math.round(Math.min(100, Math.max(0, dotRate * 45 + wicketPressure + ratePressure)));
  const label = score >= 75 ? 'Extreme' : score >= 55 ? 'High' : score >= 35 ? 'Building' : 'Calm';
  return { score, label, basis: `dot balls ${Math.round(dotRate * 100)}%, ${ins.scoreboard.wickets} wickets down${ins.requiredRate ? `, RRR ${ins.requiredRate}` : ''}` };
}
module.exports = { winProbability, momentumSeries, insights, inningsSummary, keyMoments, matchup, pressure, PAR_SCORE };

