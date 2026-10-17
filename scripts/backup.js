#!/usr/bin/env node
// Make an encrypted backup of the SimHub data directory.
//
//   node scripts/backup.js --out /backups [--keep 30]
//   node scripts/backup.js --generate-key          print a new random key
//
// Needs SIMHUB_BACKUP_KEY (or SIMHUB_BACKUP_PASSPHRASE, or a *_FILE variant).
// Reads SIMHUB_DATA_DIR (default ./data). --keep N deletes all but the newest
// N backups in the output folder. Safe to run while SimHub is running: every
// file SimHub writes is replaced atomically, so each file in the backup is
// whole. See docs/backup-and-recovery.md.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keySource, createBackup } = require('../lib/backup');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i === -1 ? null : args[i + 1]; };

if (args.includes('--generate-key')) {
  console.log(crypto.randomBytes(32).toString('base64'));
  process.exit(0);
}

const dataDir = path.resolve(process.env.SIMHUB_DATA_DIR || path.join(__dirname, '..', 'data'));
const outDir = path.resolve(opt('--out') || process.env.SIMHUB_BACKUP_DIR || '');
if (!opt('--out') && !process.env.SIMHUB_BACKUP_DIR) {
  console.error('Usage: node scripts/backup.js --out <folder> [--keep <n>]');
  process.exit(2);
}

try {
  const source = keySource();
  const started = Date.now();
  const { buffer, header } = createBackup(dataDir, source);
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const name = `simhub-${header.createdAt.replace(/[:.]/g, '-')}.simhub-backup`;
  const tmp = path.join(outDir, `.${name}.tmp`);
  fs.writeFileSync(tmp, buffer, { mode: 0o600 });
  fs.renameSync(tmp, path.join(outDir, name));
  console.log(`Backed up ${header.fileCount} files (${(header.bytes / 1024 / 1024).toFixed(1)} MB) to ${path.join(outDir, name)} in ${Date.now() - started} ms.`);

  const keep = Number(opt('--keep'));
  if (keep > 0) {
    const all = fs.readdirSync(outDir).filter(f => /^simhub-.*\.simhub-backup$/.test(f)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - keep))) {
      fs.unlinkSync(path.join(outDir, old));
      console.log(`Removed old backup ${old}`);
    }
  }
} catch (err) {
  console.error(`Backup failed: ${err.message}`);
  process.exit(1);
}
