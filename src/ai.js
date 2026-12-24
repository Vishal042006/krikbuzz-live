'use strict';
/**
 * AI layer with hard grounding rules:
 * - Commentary is generated ONLY from the stored ball record passed in.
 * - "Ask the match" answers ONLY from stored balls/predictions; anything the
 *   data cannot answer is refused. Numbers are computed, never generated.
 * - An LLM (Groq/Gemini) is optional and async: it can polish commentary but
 *   can never block or break the live feed. Template fallback always works.
 */
const { scoreboard, isLegal } = require('./cricket');

function templateCommentary(ball) {
  const score = `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`;
  if (ball.wicket) return `WICKET! ${ball.batter} departs, ${ball.bowlingTeam} strike — ${score}.`;
  if (ball.extra === 'wide') return `Wide called, extra run to ${ball.battingTeam} — ${score}.`;
  if (ball.extra === 'noball') return `No-ball! Free hit coming, ${score}.`;
  if (ball.runs === 6) return `SIX! ${ball.batter} launches it over ${ball.shot ? ball.shot.name.toLowerCase() : 'the ropes'} — ${score}!`;
  if (ball.runs === 4) return `FOUR! ${ball.batter} finds the ${ball.shot ? ball.shot.name.toLowerCase() : 'boundary'} boundary — ${score}.`;
  if (ball.runs === 0) return `Dot ball, ${ball.bowler} keeps it tight — ${score}.`;
  return `${ball.runs} run${ball.runs > 1 ? 's' : ''} to ${ball.battingTeam}, ${ball.batter} rotates strike — ${score}.`;
}

const GROUNDING_RULES = [
  'Use ONLY the facts in the JSON below. Invent nothing:',
  'no new names, scores, overs, venues, weather or events.',
  'Every number you write must already appear in the facts.',
  'If a fact is missing, leave it out instead of guessing.',
].join(' ');

/** Reject LLM text containing any number not present in the allowed facts. */
function numbersGrounded(text, allowed) {
  const allowedNums = new Set((String(allowed).match(/\d+(?:\.\d+)?/g) || []));
  return (String(text).match(/\d+(?:\.\d+)?/g) || []).every((n) => allowedNums.has(n));
}

async function callGemini(prompt, options = {}) {
  const key = options.geminiKey !== undefined ? options.geminiKey : process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  try {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 80, temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    return text ? text.split('\n')[0] : null;
  } catch { return null; }
}

async function callGroq(prompt, options = {}) {
  const key = options.groqKey !== undefined ? options.groqKey : process.env.GROQ_API_KEY;
  if (!key) return null;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  try {
    const res = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant', messages: [{ role: 'user', content: prompt }], max_tokens: 80, temperature: 0.2 }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim().split('\n')[0] || null;
  } catch { return null; }
}

/** Gemini first, Groq second; either may be absent. Never throws. */
async function callLlm(prompt, options = {}) {
  return (await callGemini(prompt, options)) || (await callGroq(prompt, options));
}

async function llmCommentary(ball, options = {}) {
  const facts = {
    batter: ball.batter, bowler: ball.bowler, runs: ball.runs, wicket: ball.wicket,
    extra: ball.extra, score: ball.scoreAfter, battingTeam: ball.battingTeam,
    over: ball.over, ballInOver: ball.ballInOver, shotZone: ball.shot ? ball.shot.name : null,
  };
  const prompt = `Write ONE short cricket commentary line. ${GROUNDING_RULES} Facts: ${JSON.stringify(facts)}`;
  const line = await callLlm(prompt, options);
  if (!line || line.length > 220) return null;
  return numbersGrounded(line, JSON.stringify(facts)) ? line : null;
}

/**
 * Optional LLM polish of an already-computed grounded answer. The computed
 * answer is the source of truth: polish may rephrase but never add facts,
 * and any output with a new number is discarded for the original.
 */
async function llmPolishAnswer(question, groundedAnswer, options = {}) {
  if (/only answer from the stored match data|No balls/.test(groundedAnswer)) return groundedAnswer;
  const prompt = `Rephrase this cricket answer in one friendly sentence. ${GROUNDING_RULES} Question: ${JSON.stringify(String(question))} Answer facts: ${JSON.stringify(groundedAnswer)}`;
  const line = await callLlm(prompt, options);
  if (!line || line.length > 300) return groundedAnswer;
  return numbersGrounded(line, groundedAnswer) ? line : groundedAnswer;
}

/** Rule-based moderation fallback (works with no LLM key). Returns true if abusive. */
// Word-boundary matching: profanity/abuse is blocked, but innocent words that
// merely contain a banned substring ("skill", "class") are not.
const ABUSE_RE = /\b(?:fuck\w*|shit\w*|bitch\w*|bastard|asshole|dickhead|pussy|whore|slut|nigger|nigga|faggot|retard\w*|idiot|stupid|moron|dumbass|loser|scam|spam)\b|\b(?:hate you|kill you|kill yourself|go die|http:\/\/|https:\/\/)/i;
function isAbusive(text) {
  return ABUSE_RE.test(String(text));
}

/** Grounded Q&A over stored data. Returns a refusal for anything unanswerable. */
function askMatch(question, balls, leaderboard) {
  const q = String(question || '').toLowerCase();
  const sb = scoreboard(balls);
  const cur = balls.filter((b) => b.epoch === sb.epoch && b.innings === sb.innings);
  const refuse = "I can only answer from the stored match data, and that isn't in it. Try asking about the score, top scorer, wickets, run rate, last ball, or prediction leader.";
  if (!balls.length) return 'No balls have been bowled yet in this match.';
  if (/top scorer|highest scorer|most runs|best batter/.test(q)) {
    const by = {};
    cur.filter((b) => !b.extra).forEach((b) => { by[b.batter] = (by[b.batter] || 0) + b.runs; });
    const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
    return top ? `Top scorer this innings: ${top[0]} with ${top[1]} runs.` : refuse;
  }
  if (/most wickets|best bowler|top bowler/.test(q)) {
    const by = {};
    cur.filter((b) => b.wicket).forEach((b) => { by[b.bowler] = (by[b.bowler] || 0) + 1; });
    const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
    return top ? `Most wickets this innings: ${top[0]} with ${top[1]}.` : 'No wickets have fallen this innings yet.';
  }
  if (/run rate/.test(q)) return `Current run rate is ${sb.runRate} runs per over (${sb.runs}/${sb.wickets} in ${sb.overs} overs).`;
  if (/wickets|how many out/.test(q)) return `${sb.wickets} wicket${sb.wickets === 1 ? '' : 's'} down, ${sb.battingTeam} are ${sb.runs}/${sb.wickets} in ${sb.overs} overs.`;
  if (/last ball|previous ball|just happened/.test(q)) {
    const last = balls[balls.length - 1];
    return `Last ball (seq ${last.seq}): ${last.commentary}`;
  }
  if (/leaderboard|prediction.*lead|who is winning|who's winning/.test(q)) {
    return leaderboard.length ? `Prediction leader: ${leaderboard[0].name} with ${leaderboard[0].points} points.` : 'No scored predictions yet.';
  }
  if (/score|total|how many runs/.test(q)) return `${sb.battingTeam} are ${sb.runs}/${sb.wickets} after ${sb.overs} overs in innings ${sb.innings}, run rate ${sb.runRate}.`;
  if (/overs|how many balls/.test(q)) return `${sb.overs} overs bowled (${sb.legalBalls} legal balls) in innings ${sb.innings}.`;
  return refuse;
}
module.exports = { templateCommentary, llmCommentary, llmPolishAnswer, callGemini, callGroq, numbersGrounded, isAbusive, askMatch };
