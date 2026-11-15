// Unit tests for SimHub's version handling: what a build calls itself
// (lib/version.js), the release script's bump and checks (scripts/release.js)
// and the version recorded in backups. No server needed: part of
// `npm run test:unit`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { version, buildInfo, repoUrl, compareVersions } = require('./lib/version');
const release = require('./scripts/release');
const { createBackup, openBackup } = require('./lib/backup');

const SHA = '1a2b3c4d5e6f70819a2b3c4d5e6f70819a2b3c4d';

test('package.json holds a plain x.y.z version', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
});

test('a build from a release tag shows the bare version and links its release', () => {
  const info = buildInfo({ SIMHUB_BUILD_RELEASE: 'true', SIMHUB_BUILD_DATE: '2026-11-15T10:00:00Z' }, { commit: SHA });
  assert.equal(info.display, version);
  assert.equal(info.release, true);
  assert.equal(info.commit, SHA);
  assert.equal(info.builtAt, '2026-11-15T10:00:00.000Z');
  assert.equal(info.releaseUrl, `https://github.com/authorTom/simhub/releases/tag/v${version}`);
  assert.equal(info.commitUrl, `https://github.com/authorTom/simhub/commit/${SHA}`);
});

test('any other build is marked -dev, with its commit when known', () => {
  const dev = buildInfo({}, { commit: SHA });
  assert.equal(dev.display, `${version}-dev+1a2b3c4`);
  assert.equal(dev.release, false);
  assert.equal(dev.releaseUrl, null, 'a dev build never links a release as if it were one');

  const bare = buildInfo({ SIMHUB_BUILD_RELEASE: 'yes' }, { commit: null });
  assert.equal(bare.display, `${version}-dev`, 'only "true" means release');
  assert.equal(bare.commit, null);
});

test('build details from the environment are checked, not trusted', () => {
  const info = buildInfo({ SIMHUB_BUILD_DATE: 'not a date' }, { commit: '<script>' });
  assert.equal(info.commit, null);
  assert.equal(info.builtAt, null);
  assert.equal(info.display, `${version}-dev`);
});

test('the repository URL is read from package.json forms', () => {
  assert.equal(repoUrl({ url: 'git+https://github.com/o/r.git' }), 'https://github.com/o/r');
  assert.equal(repoUrl('https://github.com/o/r'), 'https://github.com/o/r');
  assert.equal(repoUrl(undefined), null);
});

test('versions compare by number, not as text', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('0.10.0', '0.10.1'), -1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('v0.10.0', '0.10.0-dev+abc1234'), 0);
  assert.equal(compareVersions('nonsense', '0.10.0'), 0);
});

test('the next version: patch, minor, major or exact, never backwards', () => {
  assert.equal(release.nextVersion('0.10.0', 'patch'), '0.10.1');
  assert.equal(release.nextVersion('0.10.3', 'minor'), '0.11.0');
  assert.equal(release.nextVersion('0.10.3', 'major'), '1.0.0');
  assert.equal(release.nextVersion('0.10.0', 'v0.12.0'), '0.12.0');
  assert.throws(() => release.nextVersion('0.10.0', '0.10.0'), /isn't newer/);
  assert.throws(() => release.nextVersion('0.10.0', '0.9.0'), /isn't newer/);
  assert.throws(() => release.nextVersion('0.10.0', '0.11'), /isn't a version/);
});

const CHANGELOG = `# Change log

Intro.

---

## [Unreleased]

*   **New thing**: It does a thing.

## [0.10.0] - 2026-11-15

First release.

## [2026-11-14] - Before numbers

*   Old.
`;

test('change log sections are found by version', () => {
  assert.equal(release.changelogSection(CHANGELOG, 'Unreleased'), '*   **New thing**: It does a thing.');
  assert.equal(release.changelogSection(CHANGELOG, '0.10.0'), 'First release.');
  assert.equal(release.changelogSection(CHANGELOG, '0.1.0'), null);
  assert.equal(release.changelogSection(CHANGELOG, '0.10.1'), null);
});

test('releasing moves Unreleased into the new version and starts a fresh one', () => {
  const out = release.releaseChangelog(CHANGELOG, '0.11.0', '2026-12-01');
  assert.equal(release.changelogSection(out, '0.11.0'), '*   **New thing**: It does a thing.');
  assert.equal(release.changelogSection(out, 'Unreleased'), '');
  assert.ok(out.indexOf('## [Unreleased]') < out.indexOf('## [0.11.0] - 2026-12-01'));
  assert.ok(out.indexOf('## [0.11.0]') < out.indexOf('## [0.10.0]'));
  assert.throws(() => release.releaseChangelog(out, '0.12.0', '2026-12-02'), /empty/);
  assert.throws(() => release.releaseChangelog(CHANGELOG, '0.10.0', '2026-12-02'), /already has/);
});

// A throwaway copy of the files the release script reads and writes.
function scratchRepo(ver = '0.10.0') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-release-'));
  fs.mkdirSync(path.join(root, 'mcp'));
  const pkg = (name) => JSON.stringify({ name, version: ver }, null, 2) + '\n';
  const lock = (name) => JSON.stringify({ name, version: ver, lockfileVersion: 3, packages: { '': { name, version: ver } } }, null, 2) + '\n';
  fs.writeFileSync(path.join(root, 'package.json'), pkg('simhub'));
  fs.writeFileSync(path.join(root, 'package-lock.json'), lock('simhub'));
  fs.writeFileSync(path.join(root, 'mcp/package.json'), pkg('simhub-mcp'));
  fs.writeFileSync(path.join(root, 'mcp/package-lock.json'), lock('simhub-mcp'));
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), CHANGELOG);
  return root;
}

test('the repository as committed passes its own version check', () => {
  assert.deepEqual(release.check().problems, []);
  assert.deepEqual(release.check({ tag: `v${version}` }).problems, []);
});

test('the check catches a mismatched tag, file or missing section', () => {
  const root = scratchRepo();
  assert.deepEqual(release.check({ root }).problems, []);
  assert.match(release.check({ root, tag: 'v0.10.1' }).problems.join(' '), /must be v0\.10\.0/);
  assert.match(release.check({ root, tag: '0.10.0' }).problems.join(' '), /must be v0\.10\.0/);

  fs.writeFileSync(path.join(root, 'mcp/package.json'), JSON.stringify({ name: 'simhub-mcp', version: '1.0.0' }));
  assert.match(release.check({ root }).problems.join(' '), /mcp\/package\.json says 1\.0\.0/);

  const other = scratchRepo('0.10.5');
  assert.match(release.check({ root: other }).problems.join(' '), /no "## \[0\.10\.5\]/);
});

test('bumping sets the version everywhere and leaves a passing check', () => {
  const root = scratchRepo();
  const { from, version: to } = release.bump('minor', { root, date: '2026-12-01' });
  assert.equal(from, '0.10.0');
  assert.equal(to, '0.11.0');
  const found = release.versionsOnDisk(root);
  assert.ok(Object.values(found).every(v => v === '0.11.0'), JSON.stringify(found));
  assert.deepEqual(release.check({ root, tag: 'v0.11.0' }).problems, []);
  assert.ok(fs.readFileSync(path.join(root, 'package.json'), 'utf8').endsWith('}\n'), 'keeps the trailing newline');
});

test('a feature release moves the compose files and docs to its release line', () => {
  const root = scratchRepo();
  fs.mkdirSync(path.join(root, 'deploy'));
  fs.writeFileSync(path.join(root, 'compose.yaml'), 'image: ghcr.io/authortom/simhub:0.10\n');
  fs.writeFileSync(path.join(root, 'deploy/compose.https.yaml'), 'image: ghcr.io/authortom/simhub:0.10\n');
  fs.writeFileSync(path.join(root, 'README.md'), '`ghcr.io/authortom/simhub:0.10` newest; `ghcr.io/authortom/simhub:0.10.0` exact; `ghcr.io/authortom/simhub:latest` main\n');
  assert.deepEqual(release.check({ root }).problems, []);

  const { moved } = release.bump('minor', { root, date: '2026-12-01' });
  assert.deepEqual(moved.sort(), ['README.md', 'compose.yaml', 'deploy/compose.https.yaml']);
  assert.equal(fs.readFileSync(path.join(root, 'compose.yaml'), 'utf8'), 'image: ghcr.io/authortom/simhub:0.11\n');
  assert.equal(fs.readFileSync(path.join(root, 'README.md'), 'utf8'),
    '`ghcr.io/authortom/simhub:0.11` newest; `ghcr.io/authortom/simhub:0.11.0` exact; `ghcr.io/authortom/simhub:latest` main\n');
  assert.deepEqual(release.check({ root }).problems, []);

  // A fix release stays on its line.
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').replace('## [Unreleased]\n', '## [Unreleased]\n\n*   A fix.\n'));
  assert.deepEqual(release.bump('patch', { root, date: '2026-12-02' }).moved, []);

  // Left behind, it's caught.
  fs.writeFileSync(path.join(root, 'compose.yaml'), 'image: ghcr.io/authortom/simhub:0.10\n');
  assert.match(release.check({ root }).problems.join(' '), /compose\.yaml points at ghcr\.io\/authortom\/simhub:0\.10/);
});

test('a failed bump changes nothing', () => {
  const root = scratchRepo();
  const before = release.bump('patch', { root, date: '2026-12-01' }); // empties Unreleased
  assert.equal(before.version, '0.10.1');
  assert.throws(() => release.bump('patch', { root }), /empty/);
  assert.ok(Object.values(release.versionsOnDisk(root)).every(v => v === '0.10.1'));
});

test('backups record the SimHub version that made them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simhub-bk-'));
  fs.writeFileSync(path.join(dir, 'users.json'), '{}');
  const source = { kind: 'key', key: crypto.randomBytes(32) };
  const made = createBackup(dir, source);
  assert.equal(made.header.appVersion, version);
  assert.equal(openBackup(made.buffer, source).header.appVersion, version, 'and it is authenticated with the rest of the header');
  const newer = createBackup(dir, source, { appVersion: '99.0.0' });
  assert.equal(compareVersions(openBackup(newer.buffer, source).header.appVersion, version), 1);
});
