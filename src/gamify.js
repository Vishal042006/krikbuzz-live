'use strict';
/**
 * Gamification for predictions — pure and explainable.
 * XP: 10 XP per prediction point, +5 bonus XP per exact bucket.
 * Level: every 100 XP. Streak: consecutive exact buckets (10 pts),
 * counted in the order predictions were scored. Badges are earned,
 * never bought, and derived only from scored predictions.
 */
const BADGES = [
  { id: 'first-exact', icon: '🎯', label: 'First Exact', test: (r) => r.correct >= 1 },
  { id: 'on-fire', icon: '🔥', label: 'On Fire', test: (r) => r.streak >= 3 },
  { id: 'hat-trick', icon: '🎩', label: 'Hat-trick Hero', test: (r) => r.bestStreak >= 3 },
  { id: 'sharp-eye', icon: '👁️', label: 'Sharp Eye', test: (r) => r.correct >= 5 },
  { id: 'century', icon: '💯', label: 'Century Club', test: (r) => r.points >= 100 },
  { id: 'ever-present', icon: '🏟️', label: 'Ever Present', test: (r) => r.predictions >= 10 },
  { id: 'level-5', icon: '⭐', label: 'Level 5 Fan', test: (r) => r.level >= 5 },
];

function enrich(row, scoredInOrder) {
  let streak = 0; let bestStreak = 0;
  for (const p of scoredInOrder) {
    streak = p.points === 10 ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
  }
  const xp = row.points * 10 + row.correct * 5;
  const level = 1 + Math.floor(xp / 100);
  const enriched = { ...row, xp, level, streak, bestStreak,
    xpIntoLevel: xp % 100, xpToNextLevel: 100 - (xp % 100) };
  enriched.badges = BADGES.filter((b) => b.test(enriched))
    .map(({ id, icon, label }) => ({ id, icon, label }));
  enriched.nextBadge = (() => {
    const locked = BADGES.find((b) => !b.test(enriched));
    return locked ? { id: locked.id, icon: locked.icon, label: locked.label } : null;
  })();
  return enriched;
}

module.exports = { BADGES, enrich };
