'use strict';
const fs = require('fs');
const path = require('path');

/**
 * File-backed persistent store (single-instance friendly, zero native deps).
 * State is held in memory for fast reads and written through to a JSON file
 * atomically (tmp + rename), so a restart keeps users, balls, predictions
 * and chat. See ARCHITECTURE.md for the Postgres path.
 *
 * v23 resilience: save() coalesces bursts (one simulator tick saves once
 * per match) into a single write ~150ms later, and a disk error is recorded
 * in lastError instead of throwing — a full/read-only disk must never crash
 * the live feed; the in-memory state stays authoritative and the next save
 * retries. flush() forces the pending write synchronously (shutdown/tests).
 */
class Store {
  constructor(file) {
    this.file = file || null; // null => in-memory only (tests)
    this.data = { users: [], balls: [], predictions: [], chat: [], polls: [], companions: [], seq: {} };
    this.lastError = null;
    this.writes = 0;
    this._timer = null;
    this._dirty = false;
    if (this.file && fs.existsSync(this.file)) {
      try { this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; }
      catch { /* corrupt file: start clean rather than crash the live link */ }
    }
  }
  save() {
    if (!this.file) return;
    this._dirty = true;
    if (this._timer) return; // burst already scheduled: one write covers it
    this._timer = setTimeout(() => { this._timer = null; this.flush(); }, 150);
    this._timer.unref?.();
  }
  flush() {
    if (!this.file || !this._dirty) return true;
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
      this._dirty = false;
      this.lastError = null;
      this.writes += 1;
      return true;
    } catch (err) {
      this.lastError = err; // stay dirty: next save()/flush() retries
      return false;
    }
  }
  nextSeq(matchId) {
    this.data.seq[matchId] = (this.data.seq[matchId] || 0) + 1;
    return this.data.seq[matchId];
  }
}
module.exports = { Store };
