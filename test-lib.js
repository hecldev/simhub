// Unit tests for lib/totp.js and lib/audit.js (run with `npm run test:unit`).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const totp = require('./lib/totp');
const { createAuditLog, verifyAuditDir } = require('./lib/audit');

// RFC 6238 appendix B, SHA-1, secret "12345678901234567890". The RFC lists
// 8-digit codes; the 6-digit code is the last six of them.
const RFC_SECRET = totp.base32Encode(Buffer.from('12345678901234567890'));
const RFC_VECTORS = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037']];

test('TOTP matches the RFC 6238 test vectors', () => {
  for (const [seconds, code8] of RFC_VECTORS) {
    assert.strictEqual(totp.codeAt(RFC_SECRET, totp.counterAt(seconds * 1000)), code8.slice(-6), `at T=${seconds}`);
  }
});

test('base32 round-trips arbitrary bytes', () => {
  for (let n = 0; n < 40; n++) {
    const buf = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255));
    assert.deepStrictEqual(totp.base32Decode(totp.base32Encode(buf)), buf);
  }
  assert.throws(() => totp.base32Decode('not*base32'));
});

test('verify accepts one step of drift, and never a code at or before the last one used', () => {
  const secret = totp.generateSecret();
  const t = Date.UTC(2030, 0, 1, 12, 0, 0);
  const c = totp.counterAt(t);
  assert.strictEqual(totp.verify(secret, totp.codeAt(secret, c), { timeMs: t }), c);
  assert.strictEqual(totp.verify(secret, totp.codeAt(secret, c - 1), { timeMs: t }), c - 1);
  assert.strictEqual(totp.verify(secret, totp.codeAt(secret, c + 1), { timeMs: t }), c + 1);
  assert.strictEqual(totp.verify(secret, totp.codeAt(secret, c + 2), { timeMs: t }), null);
  assert.strictEqual(totp.verify(secret, totp.codeAt(secret, c), { timeMs: t, lastCounter: c }), null, 'replay refused');
  assert.strictEqual(totp.verify(secret, 'abcdef', { timeMs: t }), null);
  assert.strictEqual(totp.verify(secret, '', { timeMs: t }), null);
});

test('recovery codes are unique and hash the same however they are typed', () => {
  const codes = totp.generateRecoveryCodes();
  assert.strictEqual(new Set(codes).size, 10);
  assert.match(codes[0], /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.strictEqual(totp.hashRecoveryCode(codes[0]), totp.hashRecoveryCode(codes[0].toUpperCase().replace(/-/g, ' ')));
});

test('otpauth address names the issuer and account', () => {
  const uri = totp.otpauthUri({ secret: 'JBSWY3DPEHPK3PXP', account: 'a+b@example.org' });
  assert.match(uri, /^otpauth:\/\/totp\/SimHub%3Aa%2Bb%40example\.org\?secret=JBSWY3DPEHPK3PXP&issuer=SimHub/);
});

function tempAudit() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-audit-'));
  return { dir, log: createAuditLog({ dir, stdout: false }) };
}

test('audit entries chain, verify, and survive a restart', () => {
  const { dir, log } = tempAudit();
  log.record('auth.login', { user: { email: 'a@b.org', role: 'Admin' }, ip: '10.0.0.1', headers: { 'user-agent': 'test' } });
  log.record('user.delete', { user: { email: 'a@b.org', role: 'Admin' }, headers: {} }, { target: { email: 'c@d.org' } });
  const resumed = createAuditLog({ dir, stdout: false });
  const e = resumed.record('system.stop');
  assert.strictEqual(e.seq, 3);
  const result = verifyAuditDir(dir);
  assert.ok(result.ok, result.problems.join('; '));
  assert.strictEqual(result.entries, 3);
  assert.deepStrictEqual(resumed.query({ event: 'user.' }).map(x => x.target.email), ['c@d.org']);
  assert.deepStrictEqual(resumed.query({ actor: 'c@d' }).length, 1);
});

test('audit verification detects edited, removed and reordered entries', () => {
  const { dir, log } = tempAudit();
  for (let i = 0; i < 5; i++) log.record('auth.login', null, { details: { i } });
  const file = path.join(dir, log.listFiles()[0]);
  const original = fs.readFileSync(file, 'utf8');
  const lines = original.trim().split('\n');

  fs.writeFileSync(file, original.replace('"i":2', '"i":9'));
  assert.ok(!verifyAuditDir(dir).ok, 'edit detected');

  fs.writeFileSync(file, lines.filter((_, i) => i !== 2).join('\n') + '\n');
  assert.ok(!verifyAuditDir(dir).ok, 'removal detected');

  fs.writeFileSync(file, [lines[0], lines[2], lines[1], ...lines.slice(3)].join('\n') + '\n');
  assert.ok(!verifyAuditDir(dir).ok, 'reorder detected');

  fs.writeFileSync(file, lines.slice(0, 4).join('\n') + '\n');
  assert.ok(verifyAuditDir(dir).ok, 'truncating the tail alone is not detectable locally (ship logs off-host)');
});
