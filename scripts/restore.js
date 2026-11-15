#!/usr/bin/env node
// Check or restore an encrypted SimHub backup.
//
//   node scripts/restore.js <file> --verify            decrypt and check every file, write nothing
//   node scripts/restore.js <file> --to <empty folder>  restore into a new data directory
//   node scripts/restore.js <file> --to <folder> --force  overwrite files in a non-empty folder
//   ... --allow-newer   restore a backup made by a newer SimHub than this one
//
// Needs the SIMHUB_BACKUP_KEY or SIMHUB_BACKUP_PASSPHRASE the backup was made
// with. Stop SimHub before restoring over its live data directory; restoring
// into a new folder and pointing SIMHUB_DATA_DIR at it is safer.

const fs = require('fs');
const path = require('path');
const { keySource, openBackup, restoreBackup } = require('../lib/backup');
const { version, compareVersions } = require('../lib/version');

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--to');
const to = args.includes('--to') ? args[args.indexOf('--to') + 1] : null;
if (!file || (!to && !args.includes('--verify'))) {
  console.error('Usage: node scripts/restore.js <backup file> (--verify | --to <folder> [--force] [--allow-newer])');
  process.exit(2);
}

try {
  const opened = openBackup(fs.readFileSync(file), keySource());
  const bytes = opened.files.reduce((n, f) => n + f.size, 0);
  const madeBy = opened.header.appVersion;
  console.log(`Backup from ${opened.createdAt}${madeBy ? ` (SimHub ${madeBy})` : ''}: ${opened.files.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB, all checksums good.`);
  // Data written by a newer SimHub may use things this one doesn't know about.
  const newer = madeBy && compareVersions(madeBy, version) > 0;
  if (newer) {
    console.warn(`Warning: this backup was made by SimHub ${madeBy}, newer than this copy (${version}). Restore it with SimHub ${madeBy} or later.`);
    if (to && !args.includes('--allow-newer')) {
      console.error('Nothing restored. Pass --allow-newer to restore it here anyway.');
      process.exit(1);
    }
  }
  if (to) {
    const n = restoreBackup(opened, path.resolve(to), { force: args.includes('--force') });
    console.log(`Restored ${n} files to ${path.resolve(to)}.`);
    console.log('Signed-in sessions are not part of backups: everyone signs in again.');
  }
} catch (err) {
  console.error(`Restore failed: ${err.message}`);
  process.exit(1);
}
