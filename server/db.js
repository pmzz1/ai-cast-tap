'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const TAP_CHARACTERS = ['claude', 'chatgpt', 'gemini'];
const TAP_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

class TapDatabase {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'hits.sqlite3');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tap_totals (
        character TEXT PRIMARY KEY CHECK(character IN ('claude','chatgpt','gemini')),
        n INTEGER NOT NULL DEFAULT 0 CHECK(n >= 0)
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS tap_events (
        id TEXT PRIMARY KEY,
        character TEXT NOT NULL CHECK(character IN ('claude','chatgpt','gemini'))
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS tap_budgets (
        scope TEXT PRIMARY KEY,
        epoch INTEGER NOT NULL,
        n INTEGER NOT NULL CHECK(n >= 0)
      ) WITHOUT ROWID;
    `);
    const ins = this.db.prepare('INSERT OR IGNORE INTO tap_totals(character, n) VALUES (?, 0)');
    for (const c of TAP_CHARACTERS) ins.run(c);
  }

  _inTransaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  getTapCounts() {
    const rows = this.db.prepare('SELECT character, n FROM tap_totals').all();
    const map = { claude: 0, chatgpt: 0, gemini: 0 };
    for (const r of rows) {
      if (Object.hasOwn(map, r.character)) {
        map[r.character] = Number(r.n || 0);
      }
    }
    return map;
  }

  recordTapHit(character, hitId, {
    nowSec = Math.floor(Date.now() / 1000),
    perCharacterMinute = 300,
    perSiteMinute = 600,
    perSiteHour = 10000,
    maxEvents = 2_000_000
  } = {}) {
    if (typeof character !== 'string' || !TAP_CHARACTERS.includes(character)
      || typeof hitId !== 'string' || !TAP_UUID_RE.test(hitId)) {
      throw Object.assign(new Error('invalid_hit'), { status: 400, code: 'invalid_hit' });
    }
    return this._inTransaction(() => {
      const existing = this.db.prepare('SELECT character FROM tap_events WHERE id = ?').get(hitId);
      if (existing) {
        if (existing.character !== character) {
          throw Object.assign(new Error('id_conflict'), { status: 409, code: 'id_conflict' });
        }
        return this.getTapCounts();
      }
      const counts = this.getTapCounts();
      if (counts.claude + counts.chatgpt + counts.gemini >= maxEvents) {
        throw Object.assign(new Error('counter_capacity'), { status: 503, code: 'counter_capacity' });
      }
      const charge = (scope, windowSec, limit) => {
        let epoch = Math.floor(nowSec / windowSec);
        const prev = this.db.prepare('SELECT epoch, n FROM tap_budgets WHERE scope = ?').get(scope);
        let n = 0;
        if (prev && prev.epoch >= epoch) {
          epoch = prev.epoch;
          n = prev.n;
        }
        if (n >= limit) {
          const retryAfter = Math.max(1, (epoch + 1) * windowSec - nowSec);
          throw Object.assign(new Error('rate_limited'), { status: 429, code: 'rate_limited', retryAfter });
        }
        this.db.prepare(`
          INSERT INTO tap_budgets(scope, epoch, n) VALUES (?, ?, ?)
          ON CONFLICT(scope) DO UPDATE SET epoch = excluded.epoch, n = excluded.n
        `).run(scope, epoch, n + 1);
      };
      charge(`minute:${character}`, 60, perCharacterMinute);
      charge('minute:site', 60, perSiteMinute);
      charge('hour:site', 3600, perSiteHour);

      this.db.prepare('INSERT INTO tap_events(id, character) VALUES (?, ?)').run(hitId, character);
      this.db.prepare('UPDATE tap_totals SET n = n + 1 WHERE character = ?').run(character);
      counts[character] += 1;
      return counts;
    });
  }

  close() {
    this.db.close();
  }
}

module.exports = { TapDatabase, TAP_CHARACTERS, TAP_UUID_RE };
