// Security audit trail.
//
// Every security-relevant event (sign-in, permission change, key
// administration, export, destructive action) is appended as one JSON line
// to data/audit/audit-YYYY-MM.jsonl and, by default, also written to stdout
// so a container log driver (syslog, journald, fluentd, awslogs, ...) can ship
// it to a central store the SimHub host itself cannot rewrite.
//
// Entries are hash-chained: each carries the SHA-256 of the previous entry,
// so deleting or editing a line breaks the chain from that point on.
// `node scripts/verify-audit.js` checks it. The files are created owner-only
// and nothing in the app can modify or delete them.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GENESIS = '0'.repeat(64);

function createAuditLog({ dir, stdout = true }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let lastHash = GENESIS;
  let seq = 0;

  const fileFor = (date) => path.join(dir, `audit-${date.toISOString().slice(0, 7)}.jsonl`);

  function listFiles() {
    return fs.readdirSync(dir).filter(f => /^audit-\d{4}-\d{2}\.jsonl$/.test(f)).sort();
  }

  // Resume the chain from the newest entry on disk.
  (function resume() {
    const files = listFiles();
    for (let i = files.length - 1; i >= 0; i--) {
      const lines = fs.readFileSync(path.join(dir, files[i]), 'utf8').split('\n').filter(Boolean);
      if (!lines.length) continue;
      try {
        const last = JSON.parse(lines[lines.length - 1]);
        lastHash = last.hash || GENESIS;
        seq = Number(last.seq) || 0;
      } catch {
        // A damaged final line is itself evidence; start a fresh link that
        // records it rather than refusing to log.
        lastHash = crypto.createHash('sha256').update(lines[lines.length - 1]).digest('hex');
      }
      return;
    }
  })();

  function hashEntry(entry) {
    return crypto.createHash('sha256').update(JSON.stringify(entry)).digest('hex');
  }

  // Who did it, from where. Accepts an Express request (or nothing, for
  // events the server itself raises).
  function context(req) {
    if (!req) return { actor: { type: 'system' } };
    const user = req.user;
    const actor = user
      ? { type: req.apiKey ? 'api-key' : 'user', email: user.email, role: user.role, ...(req.apiKey ? { apiKeyId: req.apiKey.id } : {}) }
      : { type: 'anonymous' };
    return {
      actor,
      ip: req.ip || null,
      userAgent: String(req.headers?.['user-agent'] || '').slice(0, 200) || null
    };
  }

  // record('user.delete', req, { target: { email }, outcome: 'success' })
  function record(event, req, { outcome = 'success', target = null, details = null } = {}) {
    const now = new Date();
    const entry = {
      seq: ++seq,
      ts: now.toISOString(),
      event,
      outcome,
      ...context(req),
      target,
      details,
      prevHash: lastHash
    };
    entry.hash = hashEntry(entry);
    const line = JSON.stringify(entry);
    try {
      fs.appendFileSync(fileFor(now), line + '\n', { encoding: 'utf8', mode: 0o600 });
      lastHash = entry.hash;
    } catch (e) {
      // Losing the local copy must be loud, but must not break the request.
      seq--;
      console.error(`AUDIT WRITE FAILED (${event}): ${e.message}`);
    }
    if (stdout) process.stdout.write(JSON.stringify({ type: 'audit', ...entry }) + '\n');
    return entry;
  }

  // Newest-first page of entries, optionally filtered.
  function query({ limit = 200, event = '', actor = '', outcome = '', before = null } = {}) {
    const out = [];
    const files = listFiles();
    for (let i = files.length - 1; i >= 0 && out.length < limit; i--) {
      const lines = fs.readFileSync(path.join(dir, files[i]), 'utf8').split('\n').filter(Boolean);
      for (let j = lines.length - 1; j >= 0 && out.length < limit; j--) {
        let e;
        try { e = JSON.parse(lines[j]); } catch { continue; }
        if (before && e.seq >= before) continue;
        if (event && !String(e.event).startsWith(event)) continue;
        if (outcome && e.outcome !== outcome) continue;
        if (actor) {
          const hay = `${e.actor?.email || ''} ${e.target?.email || ''}`.toLowerCase();
          if (!hay.includes(actor.toLowerCase())) continue;
        }
        out.push(e);
      }
    }
    return out;
  }

  return { record, query, listFiles, dir };
}

// Walk every file in order and confirm each entry links to the one before
// and hashes to its stored value. Returns { ok, entries, problems[] }.
function verifyAuditDir(dir) {
  const problems = [];
  let prev = null;
  let entries = 0;
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(f => /^audit-\d{4}-\d{2}\.jsonl$/.test(f)).sort()
    : [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n').filter(Boolean);
    lines.forEach((line, i) => {
      const where = `${file}:${i + 1}`;
      let e;
      try { e = JSON.parse(line); } catch { problems.push(`${where} is not valid JSON`); prev = null; return; }
      const { hash, ...rest } = e;
      const expected = crypto.createHash('sha256').update(JSON.stringify(rest)).digest('hex');
      if (hash !== expected) problems.push(`${where} (seq ${e.seq}) was altered: its hash does not match its contents`);
      if (prev && e.prevHash !== prev.hash) problems.push(`${where} (seq ${e.seq}) does not follow seq ${prev.seq}: an entry was removed or reordered`);
      if (prev && e.seq !== prev.seq + 1) problems.push(`${where} sequence jumps from ${prev.seq} to ${e.seq}`);
      prev = e;
      entries++;
    });
  }
  return { ok: problems.length === 0, entries, files: files.length, problems };
}

module.exports = { createAuditLog, verifyAuditDir, GENESIS };
