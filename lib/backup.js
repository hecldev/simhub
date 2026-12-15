// Encrypted backups of the SimHub data directory.
//
// A backup is one file:
//   "SIMHUBBK1\n" <header JSON> "\n" <AES-256-GCM ciphertext> <16-byte tag>
// The header (format, key derivation, IV, file count, creation time, and the
// SimHub version that made it) is
// authenticated as additional data, so it can't be altered either. The
// plaintext is gzip-compressed JSON listing every file with its SHA-256 and
// contents. Restores check every hash before writing anything.
//
// The key is either 32 random bytes (SIMHUB_BACKUP_KEY, base64) or derived
// from a passphrase with scrypt (SIMHUB_BACKUP_PASSPHRASE). Either may be
// given as a *_FILE path instead. Keep the key away from the backups.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { version: APP_VERSION } = require('./version');

const MAGIC = 'SIMHUBBK1\n';
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
// Not worth keeping: live sign-in tokens (restoring them would revive
// sessions) and half-written temp files.
const EXCLUDE = [/^sessions\.json$/, /\.tmp$/, /(^|\/)\.DS_Store$/];

function readSecret(name, env = process.env) {
  if (env[`${name}_FILE`]) return fs.readFileSync(env[`${name}_FILE`], 'utf8').trim();
  return env[name] || '';
}

// { kind: 'key', key } or { kind: 'passphrase', passphrase }, from the
// environment. Throws a plain-language error when neither is set.
function keySource(env = process.env) {
  const raw = readSecret('SIMHUB_BACKUP_KEY', env);
  if (raw) {
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) throw new Error('SIMHUB_BACKUP_KEY must be 32 bytes, base64-encoded. Make one with: node scripts/backup.js --generate-key');
    return { kind: 'key', key };
  }
  const passphrase = readSecret('SIMHUB_BACKUP_PASSPHRASE', env);
  if (passphrase) {
    if (passphrase.length < 16) throw new Error('SIMHUB_BACKUP_PASSPHRASE must be at least 16 characters.');
    return { kind: 'passphrase', passphrase };
  }
  throw new Error('Set SIMHUB_BACKUP_KEY (or SIMHUB_BACKUP_PASSPHRASE), or the *_FILE variant, to encrypt backups.');
}

function deriveKey(source, header) {
  if (source.kind === 'key') {
    if (header.kdf !== 'none') throw new Error('This backup was made with a passphrase; set SIMHUB_BACKUP_PASSPHRASE.');
    return source.key;
  }
  if (header.kdf !== 'scrypt') throw new Error('This backup was made with a key; set SIMHUB_BACKUP_KEY.');
  const { N, r, p } = header.scrypt;
  return crypto.scryptSync(source.passphrase, Buffer.from(header.salt, 'base64'), 32, { N, r, p, maxmem: SCRYPT.maxmem });
}

function walk(root) {
  const out = [];
  (function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && !EXCLUDE.some(re => re.test(rel))) out.push(rel);
    }
  })(root);
  return out.sort();
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function createBackup(dataDir, source, { now = new Date(), appVersion = APP_VERSION } = {}) {
  const files = walk(dataDir).map(rel => {
    const data = fs.readFileSync(path.join(dataDir, rel));
    return { path: rel, size: data.length, sha256: sha256(data), data: data.toString('base64') };
  });
  const plaintext = zlib.gzipSync(Buffer.from(JSON.stringify({ createdAt: now.toISOString(), files })));
  const header = {
    format: 1,
    cipher: 'aes-256-gcm',
    kdf: source.kind === 'key' ? 'none' : 'scrypt',
    ...(source.kind === 'passphrase' ? { salt: crypto.randomBytes(16).toString('base64'), scrypt: { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p } } : {}),
    iv: crypto.randomBytes(12).toString('base64'),
    createdAt: now.toISOString(),
    appVersion,
    fileCount: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0)
  };
  const headerLine = JSON.stringify(header);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(source, header), Buffer.from(header.iv, 'base64'));
  cipher.setAAD(Buffer.from(headerLine));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return { buffer: Buffer.concat([Buffer.from(MAGIC + headerLine + '\n'), body]), header, files: files.map(({ data, ...f }) => f) };
}

function readHeader(buffer) {
  if (buffer.subarray(0, MAGIC.length).toString() !== MAGIC) throw new Error('Not a SimHub backup file.');
  const nl = buffer.indexOf(0x0a, MAGIC.length);
  const headerLine = buffer.subarray(MAGIC.length, nl).toString();
  return { header: JSON.parse(headerLine), headerLine, body: buffer.subarray(nl + 1) };
}

// Decrypt and check every file's hash. Returns { header, createdAt, files[] }
// with each file's contents as a Buffer. Throws if anything doesn't match.
function openBackup(buffer, source) {
  const { header, headerLine, body } = readHeader(buffer);
  if (header.format !== 1 || header.cipher !== 'aes-256-gcm') throw new Error('Unsupported backup format.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(source, header), Buffer.from(header.iv, 'base64'));
  decipher.setAAD(Buffer.from(headerLine));
  decipher.setAuthTag(body.subarray(body.length - 16));
  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]);
  } catch {
    throw new Error('The backup could not be decrypted: wrong key or passphrase, or the file is damaged.');
  }
  const content = JSON.parse(zlib.gunzipSync(plaintext).toString());
  const files = content.files.map(f => {
    const data = Buffer.from(f.data, 'base64');
    if (sha256(data) !== f.sha256 || data.length !== f.size) throw new Error(`Checksum mismatch for ${f.path}.`);
    if (path.isAbsolute(f.path) || f.path.split('/').includes('..')) throw new Error(`Unsafe path in backup: ${f.path}`);
    return { path: f.path, size: f.size, sha256: f.sha256, data };
  });
  if (files.length !== header.fileCount) throw new Error('The backup is missing files.');
  return { header, createdAt: content.createdAt, files };
}

// Write a verified backup into an empty (or new) directory.
function restoreBackup(opened, targetDir, { force = false } = {}) {
  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).length && !force) {
    throw new Error(`${targetDir} is not empty. Restore into an empty directory, or pass --force to overwrite files in it.`);
  }
  for (const f of opened.files) {
    const dest = path.join(targetDir, ...f.path.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    fs.writeFileSync(dest, f.data, { mode: 0o600 });
  }
  return opened.files.length;
}

module.exports = { keySource, createBackup, openBackup, restoreBackup, readHeader, walk, sha256 };
