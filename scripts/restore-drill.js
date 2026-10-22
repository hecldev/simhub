#!/usr/bin/env node
// Restore drill: prove a backup can actually be restored, and time it.
//
//   node scripts/restore-drill.js [--report drill.json] [--ephemeral-key]
//
// 1. Backs up SIMHUB_DATA_DIR (default ./data) with the configured key.
// 2. Restores it into a new temporary folder and compares every file.
// 3. Confirms a tampered copy and a wrong key are both refused.
// 4. Starts SimHub on the restored copy and checks it comes up healthy, with
//    its administrators and an intact audit trail.
// It never modifies the live data. --ephemeral-key uses a throwaway key (for
// CI); otherwise SIMHUB_BACKUP_KEY / SIMHUB_BACKUP_PASSPHRASE is used, which
// also proves the real key works. The JSON report is restore-test evidence.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { keySource, createBackup, openBackup, restoreBackup, walk, sha256 } = require('../lib/backup');
const { verifyAuditDir } = require('../lib/audit');

const args = process.argv.slice(2);
const reportPath = args.includes('--report') ? args[args.indexOf('--report') + 1] : null;
const dataDir = path.resolve(process.env.SIMHUB_DATA_DIR || path.join(__dirname, '..', 'data'));

const steps = [];
function step(name, ok, detail = '', ms = null) {
  steps.push({ name, ok, detail, ms });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` (${detail})` : ''}${ms !== null ? ` [${ms} ms]` : ''}`);
}
const timed = (fn) => { const t = Date.now(); const v = fn(); return [v, Date.now() - t]; };

async function bootServer(dir) {
  const port = 4600 + Math.floor(Math.random() * 300);
  const started = Date.now();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), SIMHUB_DATA_DIR: dir, SIMHUB_AUDIT_STDOUT: '0', SIMHUB_ADMIN_EMAIL: '', SIMHUB_ADMIN_PASSWORD: '', SIMHUB_SEED_DEFAULT_ADMIN: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const exited = new Promise(r => child.on('exit', code => r(code)));
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/api/health`);
      if (res.ok) {
        const setup = await (await fetch(`http://localhost:${port}/api/setup`)).json();
        return { child, ms: Date.now() - started, setup, exited, out: () => out };
      }
    } catch { /* not up yet */ }
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 100));
  }
  child.kill();
  return { child: null, ms: Date.now() - started, error: out.trim().split('\n').slice(-3).join(' ') };
}

(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-drill-'));
  let source;
  try {
    source = args.includes('--ephemeral-key') ? { kind: 'key', key: crypto.randomBytes(32) } : keySource();
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }

  const [backup, backupMs] = timed(() => createBackup(dataDir, source));
  const file = path.join(work, 'drill.simhub-backup');
  fs.writeFileSync(file, backup.buffer, { mode: 0o600 });
  step('Backup created and encrypted', true, `${backup.header.fileCount} files, ${(backup.buffer.length / 1024).toFixed(0)} KB, ${backup.header.kdf === 'none' ? 'key' : 'passphrase'}`, backupMs);
  step('Backup contains no plaintext', !backup.buffer.includes(Buffer.from('"password"')) && !backup.buffer.includes(Buffer.from('scrypt$')));

  const target = path.join(work, 'restored');
  const [opened, openMs] = timed(() => openBackup(fs.readFileSync(file), source));
  const [count, restoreMs] = timed(() => restoreBackup(opened, target));
  step('Backup decrypted, checksums verified and restored', count === backup.header.fileCount, `${count} files`, openMs + restoreMs);

  const mismatches = walk(dataDir).filter(rel => {
    const restored = path.join(target, rel);
    return !fs.existsSync(restored) || sha256(fs.readFileSync(restored)) !== sha256(fs.readFileSync(path.join(dataDir, rel)));
  });
  step('Restored files match the live data byte for byte', mismatches.length === 0, mismatches.length ? `${mismatches.length} differ (changed during the drill?): ${mismatches.slice(0, 3).join(', ')}` : '');

  const tampered = Buffer.from(backup.buffer);
  tampered[tampered.length - 40] ^= 0xff;
  let tamperRefused = false;
  try { openBackup(tampered, source); } catch { tamperRefused = true; }
  step('A tampered backup is refused', tamperRefused);

  let wrongKeyRefused = false;
  try { openBackup(backup.buffer, source.kind === 'key' ? { kind: 'key', key: crypto.randomBytes(32) } : { kind: 'passphrase', passphrase: 'not-the-passphrase-at-all' }); } catch { wrongKeyRefused = true; }
  step('The wrong key is refused', wrongKeyRefused);

  const hadUsers = fs.existsSync(path.join(dataDir, 'users.json'));
  const boot = await bootServer(target);
  step('SimHub starts on the restored data', !!boot.child, boot.error || '', boot.ms);
  if (boot.child) {
    step('Restored accounts are usable (no first-time setup needed)', !hadUsers || boot.setup.setupRequired === false, hadUsers ? '' : 'source had no accounts');
    boot.child.kill();
    await boot.exited;
  }
  if (fs.existsSync(path.join(dataDir, 'audit'))) {
    const audit = verifyAuditDir(path.join(target, 'audit'));
    step('Restored audit trail is intact', audit.ok, `${audit.entries} entries`);
  }

  const restoreTimeMs = openMs + restoreMs + (boot.ms || 0);
  const report = {
    drill: 'simhub-restore',
    ranAt: new Date().toISOString(),
    host: os.hostname(),
    node: process.version,
    dataDir,
    backup: { files: backup.header.fileCount, bytes: backup.header.bytes, encryptedBytes: backup.buffer.length, kdf: backup.header.kdf, cipher: backup.header.cipher },
    timingsMs: { backup: backupMs, decryptAndVerify: openMs, writeFiles: restoreMs, serverStart: boot.ms || null, totalRestore: restoreTimeMs },
    steps,
    passed: steps.every(s => s.ok)
  };
  if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`\nRestore drill ${report.passed ? 'PASSED' : 'FAILED'}: restore took ${(restoreTimeMs / 1000).toFixed(1)} s end to end.${reportPath ? ` Report: ${reportPath}` : ''}`);
  process.exit(report.passed ? 0 : 1);
})();
