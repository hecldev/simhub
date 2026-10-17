#!/usr/bin/env node
// Check that the audit trail is complete and unaltered.
//
//   node scripts/verify-audit.js [audit folder]
//
// Defaults to $SIMHUB_DATA_DIR/audit. Exits 1 if any entry was edited,
// removed or reordered. Deleting the newest entries can't be detected from
// the local copy alone: compare with your central log store for that.

const path = require('path');
const { verifyAuditDir } = require('../lib/audit');

const dir = path.resolve(process.argv[2] || path.join(process.env.SIMHUB_DATA_DIR || path.join(__dirname, '..', 'data'), 'audit'));
const result = verifyAuditDir(dir);
if (result.ok) {
  console.log(`Audit trail intact: ${result.entries} entries in ${result.files} file(s) under ${dir}.`);
} else {
  console.error(`Audit trail problems in ${dir}:`);
  result.problems.forEach(p => console.error(`  - ${p}`));
  process.exit(1);
}
