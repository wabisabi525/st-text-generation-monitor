import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { init, openLog, sanitiseBatch } from '../server-plugin/index.mjs';

const tab = 'ab'.repeat(16);
const receivedAt = Date.now();
const event = (seq, type = 'token') => ({ type, seq, at: 17, body: 'do not retain', content: 'private text' });

test('strict event types, dropped payloads, ordered retry de-duplication and log rotation', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'st-monitor-'));
  try {
    assert.equal(sanitiseBatch({ tab, rows: [event(1, 'unknown')] }, receivedAt), null);
    assert.equal(sanitiseBatch({ tab: 'not a tab', rows: [event(1)] }, receivedAt), null);
    assert.equal(sanitiseBatch({ tab, rows: Array(41).fill(event(1)) }, receivedAt), null);
    const rows = sanitiseBatch({ tab, rows: [event(1), { ...event(2, 'visible'), away: 15000 }] }, receivedAt);
    const append = openLog(tmp, 450);
    assert.equal(append(rows), 2);
    assert.equal(append(rows), 0);
    assert.deepEqual(rows[1], { tab, seq: 2, type: 'visible', at: 17, receivedAt, away: 15000 });
    const snapshot = readFileSync(join(tmp, 'events.ndjson'), 'utf8');
    assert.equal(snapshot.includes('private text'), false);
    assert.equal(snapshot.includes('do not retain'), false);
    const restarted = openLog(tmp, 450);
    assert.equal(restarted(rows), 0);
    const next = sanitiseBatch({ tab, rows: [event(3), event(4), event(5)] }, receivedAt);
    assert.equal(restarted(next), 3);
    assert.equal(readFileSync(join(tmp, 'events.previous.ndjson'), 'utf8'), snapshot);
    assert.equal(readFileSync(join(tmp, 'events.ndjson'), 'utf8').trim().split('\n').length, 3);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('server sync requires a SillyTavern session and exposes no read endpoint', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'st-monitor-route-'));
  const old = globalThis.DATA_ROOT;
  try {
    globalThis.DATA_ROOT = tmp;
    let handler;
    init({ post: (path, fn) => { assert.equal(path, '/events'); handler = fn; } });
    const res = {
      status: 200,
      set() {},
      sendStatus(status) { this.status = status; },
      json(body) { this.body = body; },
    };
    const req = { user: { profile: { handle: 'one' } }, body: { tab, rows: [event(1)] } };
    handler(req, res);
    assert.equal(res.status, 403);
    assert.equal(res.body, undefined);
    handler({ ...req, session: { handle: 'one' } }, res);
    assert.deepEqual(res.body, { accepted: 1 });
    handler({ ...req, session: { handle: 'one' } }, res);
    assert.deepEqual(res.body, { accepted: 0 });
  } finally {
    globalThis.DATA_ROOT = old;
    rmSync(tmp, { recursive: true, force: true });
  }
});
