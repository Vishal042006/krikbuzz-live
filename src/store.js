'use strict';
const fs = require('fs');
const path = require('path');

/**
 * File-backed persistent store (single-instance friendly, zero native deps).
 * State is held in memory for fast reads and written through to a JSON file
 * atomically (tmp + rename) on every mutation, so a restart keeps users,
 * balls, predictions and chat. See ARCHITECTURE.md for the Postgres path.
 */
class Store {
  constructor(file) {
    this.file = file || null; // null => in-memory only (tests)
    this.data = { users: [], balls: [], predictions: [], chat: [], polls: [], companions: [], seq: {} };
    if (this.file && fs.existsSync(this.file)) {
      try { this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; }
      catch { /* corrupt file: start clean rather than crash the live link */ }
    }
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
  nextSeq(matchId) {
    this.data.seq[matchId] = (this.data.seq[matchId] || 0) + 1;
    return this.data.seq[matchId];
  }
}
module.exports = { Store };
