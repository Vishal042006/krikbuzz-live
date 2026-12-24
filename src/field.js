'use strict';
/**
 * v17 — the perfect cricket field: technical positions, phase field-settings
 * and deterministic shot zones for the simulator.
 *
 * Coordinate system (shared with the client SVG, viewBox 0 0 400 400):
 * bowler's end at the TOP, striker at the BOTTOM, right-handed batter.
 * Off side is the right half, leg side the left half — the standard
 * wagon-wheel / field-placement diagram orientation commentators use.
 * Positions are named exactly as on a broadcast field graphic:
 * long on, long off, deep extra cover, cow corner, third man, fine leg…
 * Pure + dependency-free so it is unit-testable and explainable.
 */

/** Every named position on a cricket field. x/y in the 400×400 diagram.
 *  ring: 'close' (catching), 'inner' (inside 30-yard circle),
 *        'deep' (on/near the boundary rope). */
const POSITIONS = {
  bowler:            { name: 'Bowler',            short: 'BOWL', x: 200, y: 148, side: 'straight', ring: 'inner' },
  keeper:            { name: 'Wicketkeeper',      short: 'WK',   x: 200, y: 262, side: 'straight', ring: 'close' },
  slip:              { name: 'First slip',        short: 'SLIP', x: 222, y: 258, side: 'off', ring: 'close' },
  secondSlip:        { name: 'Second slip',       short: 'SLIP2',x: 240, y: 252, side: 'off', ring: 'close' },
  legSlip:           { name: 'Leg slip',          short: 'LSLP', x: 178, y: 258, side: 'leg', ring: 'close' },
  gully:             { name: 'Gully',             short: 'GUL',  x: 262, y: 240, side: 'off', ring: 'close' },
  sillyPoint:        { name: 'Silly point',       short: 'SILP', x: 238, y: 222, side: 'off', ring: 'close' },
  shortLeg:          { name: 'Short leg',         short: 'SHLG', x: 162, y: 222, side: 'leg', ring: 'close' },
  backwardPoint:     { name: 'Backward point',    short: 'BPT',  x: 292, y: 238, side: 'off', ring: 'inner' },
  point:             { name: 'Point',             short: 'PT',   x: 298, y: 205, side: 'off', ring: 'inner' },
  coverPoint:        { name: 'Cover point',       short: 'CVPT', x: 292, y: 178, side: 'off', ring: 'inner' },
  shortCover:        { name: 'Short cover',       short: 'SHCV', x: 256, y: 188, side: 'off', ring: 'close' },
  cover:             { name: 'Cover',             short: 'COV',  x: 278, y: 150, side: 'off', ring: 'inner' },
  extraCover:        { name: 'Extra cover',       short: 'EXCV', x: 252, y: 122, side: 'off', ring: 'inner' },
  midOff:            { name: 'Mid off',           short: 'MOF',  x: 228, y: 108, side: 'off', ring: 'inner' },
  midOn:             { name: 'Mid on',            short: 'MON',  x: 172, y: 108, side: 'leg', ring: 'inner' },
  shortMidwicket:    { name: 'Short midwicket',   short: 'SHMW', x: 144, y: 188, side: 'leg', ring: 'close' },
  midwicket:         { name: 'Midwicket',         short: 'MW',   x: 122, y: 150, side: 'leg', ring: 'inner' },
  squareLeg:         { name: 'Square leg',        short: 'SQLG', x: 102, y: 205, side: 'leg', ring: 'inner' },
  backwardSquareLeg: { name: 'Backward square leg', short: 'BSQL', x: 108, y: 238, side: 'leg', ring: 'inner' },
  longOff:           { name: 'Long off',          short: 'LOFF', x: 238, y: 42,  side: 'off', ring: 'deep' },
  longOn:            { name: 'Long on',           short: 'LON',  x: 162, y: 42,  side: 'leg', ring: 'deep' },
  deepExtraCover:    { name: 'Deep extra cover',  short: 'DXCV', x: 318, y: 78,  side: 'off', ring: 'deep' },
  deepCover:         { name: 'Deep cover',        short: 'DCOV', x: 352, y: 128, side: 'off', ring: 'deep' },
  deepPoint:         { name: 'Deep point',        short: 'DPT',  x: 362, y: 200, side: 'off', ring: 'deep' },
  thirdMan:          { name: 'Third man',         short: '3M',   x: 322, y: 322, side: 'off', ring: 'deep' },
  fineLeg:           { name: 'Fine leg',          short: 'FL',   x: 78,  y: 322, side: 'leg', ring: 'deep' },
  deepBackwardSquare:{ name: 'Deep backward square', short: 'DBSQ', x: 52, y: 262, side: 'leg', ring: 'deep' },
  deepSquareLeg:     { name: 'Deep square leg',   short: 'DSQL', x: 38,  y: 200, side: 'leg', ring: 'deep' },
  deepMidwicket:     { name: 'Deep midwicket',    short: 'DMW',  x: 48,  y: 128, side: 'leg', ring: 'deep' },
  cowCorner:         { name: 'Cow corner',        short: 'COW',  x: 82,  y: 78,  side: 'leg', ring: 'deep' },
  straight:          { name: 'Straight boundary', short: 'STR',  x: 200, y: 24,  side: 'straight', ring: 'deep' },
};

/** Phase field-settings. Each is bowler + keeper + 9 fielders = 11,
 *  respecting the format's fielding restrictions for that phase. */
const SETTINGS = {
  't20-powerplay': {
    label: 'Powerplay attacking field', phase: 'Powerplay (overs 1–6)',
    restriction: 'Max 2 fielders outside the 30-yard circle',
    note: 'Slip in, ring tight — hunt early wickets while the new ball swings.',
    fielders: ['slip', 'backwardPoint', 'point', 'cover', 'extraCover', 'midOff', 'midOn', 'midwicket', 'fineLeg'],
  },
  't20-middle': {
    label: 'Middle-overs squeeze', phase: 'Middle overs (7–15)',
    restriction: 'Max 5 fielders outside the 30-yard circle',
    note: 'Boundary riders at long on, long off and deep midwicket; ring cuts the singles.',
    fielders: ['backwardPoint', 'point', 'cover', 'longOff', 'longOn', 'deepMidwicket', 'midwicket', 'squareLeg', 'thirdMan'],
  },
  't20-death': {
    label: 'Death-overs boundary guard', phase: 'Death overs (16–20)',
    restriction: 'Max 5 fielders outside the 30-yard circle',
    note: 'Yorker field: straight boundaries protected, cow corner and deep extra cover back.',
    fielders: ['backwardPoint', 'cover', 'deepExtraCover', 'longOff', 'longOn', 'cowCorner', 'deepSquareLeg', 'midwicket', 'squareLeg'],
  },
  'odi-powerplay': {
    label: 'Powerplay attacking field', phase: 'Powerplay 1 (overs 1–10)',
    restriction: 'Max 2 fielders outside the 30-yard circle, 2 catching fielders in place',
    note: 'Two slips, gully lurking — attack with the new ball.',
    fielders: ['slip', 'secondSlip', 'gully', 'point', 'cover', 'midOff', 'midOn', 'midwicket', 'fineLeg'],
  },
  'odi-middle': {
    label: 'Middle-overs squeeze', phase: 'Middle overs (11–40)',
    restriction: 'Max 4 fielders outside the 30-yard circle',
    note: 'Spin squeeze: long on and long off back, ring in to deny rotation.',
    fielders: ['backwardPoint', 'point', 'cover', 'longOff', 'longOn', 'deepMidwicket', 'midwicket', 'squareLeg', 'thirdMan'],
  },
  'odi-death': {
    label: 'Death-overs boundary guard', phase: 'Death overs (41–50)',
    restriction: 'Max 5 fielders outside the 30-yard circle',
    note: 'Boundary protected all round; hit straight or over extra cover if you dare.',
    fielders: ['backwardPoint', 'cover', 'deepExtraCover', 'longOff', 'longOn', 'cowCorner', 'deepSquareLeg', 'midwicket', 'squareLeg'],
  },
  'test-attacking': {
    label: 'Test attacking field', phase: 'Test · attacking',
    restriction: 'No circle restriction in Test cricket',
    note: 'Three slips and a gully — classic red-ball cordon, bat-pad men in.',
    fielders: ['slip', 'secondSlip', 'gully', 'point', 'cover', 'midOff', 'midOn', 'shortLeg', 'fineLeg'],
  },
  'test-defensive': {
    label: 'Test defensive field', phase: 'Test · defensive',
    restriction: 'No circle restriction in Test cricket',
    note: 'Boundary sweepers out, slip stays — dry up the runs, wait for the mistake.',
    fielders: ['slip', 'backwardPoint', 'deepCover', 'longOff', 'longOn', 'deepMidwicket', 'squareLeg', 'deepSquareLeg', 'thirdMan'],
  },
};

/** Pick the setting a captain would actually set for this match state. */
function settingKey(format, over, wickets = 0) {
  const f = String(format || 'T20').toUpperCase();
  if (f === 'TEST') return wickets >= 6 || over >= 60 ? 'test-defensive' : 'test-attacking';
  if (f === 'ODI') return over < 10 ? 'odi-powerplay' : over >= 40 ? 'odi-death' : 'odi-middle';
  return over < 6 ? 't20-powerplay' : over >= 15 ? 't20-death' : 't20-middle';
}

/** Full field for a match state: 11 named fielders with diagram coords. */
function fieldSetting({ format = 'T20', over = 0, wickets = 0 } = {}) {
  const key = settingKey(format, over, wickets);
  const s = SETTINGS[key];
  const ids = ['bowler', 'keeper', ...s.fielders];
  const fielders = ids.map((id) => ({ id, ...POSITIONS[id] }));
  return {
    key, label: s.label, phase: s.phase, restriction: s.restriction, note: s.note,
    format: String(format).toUpperCase(), over,
    fielders,
    insideCircle: fielders.filter((f) => f.ring !== 'deep').map((f) => f.name),
    onBoundary: fielders.filter((f) => f.ring === 'deep').map((f) => f.name),
  };
}

/** Deterministic shot zone for a simulated ball (stable across replays,
 *  like the wagon wheel). Boundaries go to deep zones, singles to the ring,
 *  dots/wickets stay close — so commentary can name where the ball went. */
const ZONES_BY_RUNS = {
  6: ['longOn', 'longOff', 'cowCorner', 'deepMidwicket', 'deepExtraCover', 'straight'],
  4: ['deepCover', 'deepPoint', 'thirdMan', 'fineLeg', 'deepSquareLeg', 'longOff', 'longOn', 'deepExtraCover'],
  3: ['deepExtraCover', 'deepMidwicket', 'thirdMan', 'fineLeg'],
  2: ['deepCover', 'deepMidwicket', 'longOn', 'longOff', 'deepSquareLeg'],
  1: ['point', 'cover', 'midwicket', 'squareLeg', 'midOff', 'midOn', 'backwardPoint', 'extraCover'],
  0: ['point', 'cover', 'midwicket', 'backwardPoint', 'squareLeg', 'extraCover'],
};
function shotZone(ball) {
  if (!ball || ball.extra) return null;
  if (ball.wicket) {
    const zones = ['slip', 'keeper', 'gully', 'point', 'cover', 'midwicket'];
    const id = zones[Math.abs(ball.seq * 7) % zones.length];
    return { id, ...POSITIONS[id], kind: 'wicket' };
  }
  const zones = ZONES_BY_RUNS[ball.runs] || ZONES_BY_RUNS[0];
  const id = zones[Math.abs(ball.seq * 2654435761 >> 3) % zones.length];
  return { id, ...POSITIONS[id], kind: ball.runs >= 4 ? 'boundary' : ball.runs ? 'runs' : 'dot' };
}

/** Nearest fielder to a shot zone in the current setting (commentator line:
 *  "…and deep cover cuts it off" / "no one out there!"). */
function nearestFielder(zone, setting) {
  if (!zone || !setting) return null;
  let best = null;
  for (const f of setting.fielders) {
    const d = Math.hypot(f.x - zone.x, f.y - zone.y);
    if (!best || d < best.distance) best = { ...f, distance: Math.round(d) };
  }
  return best;
}

module.exports = { POSITIONS, SETTINGS, settingKey, fieldSetting, shotZone, nearestFielder };
