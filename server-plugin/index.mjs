import {
  chmodSync, mkdirSync, readFileSync, writeFileSync, lstatSync, renameSync, openSync,
  fstatSync, fchownSync, closeSync, constants,
} from 'node:fs';
import { join } from 'node:path';

export const info = {
  id: 'text-generation-monitor',
  name: 'Text Generation Monitor',
  description: 'Opt-in, redacted browser lifecycle diagnostics',
};

const types = new Set([
  'start', 'generation', 'token', 'stopped', 'ended', 'received', 'hidden',
  'visible', 'online', 'offline', 'pageshow', 'pagehide', 'load', 'mark',
]);
const logSize = 512 * 1024;
const tabPattern = /^[a-f0-9]{32}$/;

export function sanitiseBatch(input, receivedAt) {
  if (!input || !tabPattern.test(typeof input.tab === 'string' ? input.tab : '') ||
      !Array.isArray(input.rows) || input.rows.length < 1 || input.rows.length > 40) return null;
  const rows = [];
  for (const row of input.rows) {
    if (!row || !types.has(row.type) || !Number.isSafeInteger(row.seq) || row.seq < 1 ||
        !Number.isSafeInteger(row.at) || row.at < 0 || row.at > 8640000000000000) return null;
    rows.push({
      tab: input.tab,
      seq: row.seq,
      type: row.type,
      at: row.at,
      receivedAt,
      ...(row.type === 'visible' && Number.isSafeInteger(row.away) && row.away >= 0
        ? { away: Math.min(row.away, 86400000) }
        : {}),
    });
  }
  return rows;
}

export function openLog(directory, limit = logSize) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const owner = lstatSync(directory);
  if (!owner.isDirectory()) throw Error('Monitor data directory is not a directory');
  if (process.platform !== 'win32') chmodSync(directory, 0o700);
  const path = join(directory, 'events.ndjson');
  const previous = join(directory, 'events.previous.ndjson');
  const latest = new Map();
  function remember(tab, seq) {
    const last = latest.get(tab) || 0;
    latest.delete(tab);
    latest.set(tab, Math.max(last, seq));
    if (latest.size > 256) latest.delete(latest.keys().next().value);
  }
  for (const file of [previous, path]) {
    try {
      const stats = lstatSync(file);
      if (!stats.isFile() || stats.size > limit * 2) continue;
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        try {
          const { tab, seq } = JSON.parse(line);
          if (tabPattern.test(tab) && Number.isSafeInteger(seq)) remember(tab, seq);
        } catch {
          // An incomplete last line is allowed after a power loss.
        }
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return (rows) => {
    const accepted = [];
    const incoming = new Map();
    for (const row of rows) {
      if (row.seq <= (incoming.get(row.tab) ?? latest.get(row.tab) ?? 0)) continue;
      accepted.push(row);
      incoming.set(row.tab, row.seq);
    }
    if (!accepted.length) return 0;
    const text = accepted.map((row) => JSON.stringify(row) + '\n').join('');
    try {
      const stats = lstatSync(path);
      if (!stats.isFile()) throw Error('Monitor log path is not a regular file');
      if (stats.size + Buffer.byteLength(text) > limit) renameSync(path, previous);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT |
      (constants.O_NOFOLLOW || 0), 0o600);
    try {
      const stats = fstatSync(fd);
      if (!stats.isFile() || stats.nlink !== 1) throw Error('Invalid monitor log file');
      // Keep logs private to the NAS operator who owns the precreated directory.
      if (process.getuid?.() === 0 && stats.uid !== owner.uid) fchownSync(fd, owner.uid, owner.gid);
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    for (const [tab, seq] of incoming) remember(tab, seq);
    return accepted.length;
  };
}

export function init(router) {
  if (typeof globalThis.DATA_ROOT !== 'string' || !globalThis.DATA_ROOT) throw Error('Missing SillyTavern data root');
  const append = openLog(join(globalThis.DATA_ROOT, '_text-generation-monitor'));
  const windows = new Map();
  router.post('/events', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const handle = req.user?.profile?.handle;
    if (!handle || req.session?.handle !== handle) return res.sendStatus(403);
    const now = Date.now();
    for (const [id, window] of windows) if (window.until <= now) windows.delete(id);
    const window = windows.get(handle) || { until: now + 60000, count: 0 };
    windows.set(handle, window);
    if (++window.count > 120) return res.sendStatus(429);
    const rows = sanitiseBatch(req.body, now);
    if (!rows) return res.sendStatus(400);
    try {
      return res.json({ accepted: append(rows) });
    } catch {
      return res.sendStatus(503);
    }
  });
}
