#!/usr/bin/env node
// SimHub's version numbers: prepare a release, and check that everything
// agrees. package.json holds the version; see CONTRIBUTING.md, "Releasing".
//
//   npm run release -- 0.11.0        bump to 0.11.0 (or: patch | minor | major)
//   npm run release -- check         check the version files and change log agree
//   npm run release -- check --tag v0.11.0
//                                    ...and that a release tag matches them (CI)
//   npm run release -- notes 0.11.0  print that version's change log section
//
// Bumping changes files only: it sets the version in package.json, the MCP
// server's package.json and both lockfiles, turns the change log's
// "Unreleased" section into the new version's, and points the compose files
// and docs at the new release line (":0.10" -> ":0.11") when it changes. It never commits, tags or
// pushes. Commit it in a pull request; once merged, tag main with v<version>
// and push the tag, and the publish workflow builds the release.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = {
  pkg: 'package.json',
  lock: 'package-lock.json',
  mcpPkg: 'mcp/package.json',
  mcpLock: 'mcp/package-lock.json',
  changelog: 'CHANGELOG.md'
};
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// Files that tell people which image to run. They name the release line
// (major.minor), so they follow the newest release's.
const IMAGE = 'ghcr.io/authortom/simhub';
const IMAGE_DOCS = ['compose.yaml', 'deploy/compose.https.yaml', 'README.md', 'docs/backup-and-recovery.md'];
const IMAGE_LINE = new RegExp(`${IMAGE.replace(/[.]/g, '\\.')}:(\\d+\\.\\d+)(?![.\\d])`, 'g');
const line = (v) => v.split('.').slice(0, 2).join('.');
const UNRELEASED = '## [Unreleased]';

const read = (rel, root = ROOT) => fs.readFileSync(path.join(root, rel), 'utf8');
const readJson = (rel, root) => JSON.parse(read(rel, root));
const exists = (rel, root = ROOT) => fs.existsSync(path.join(root, rel));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "patch" | "minor" | "major" | "x.y.z" -> the next version.
function nextVersion(current, spec) {
  const m = SEMVER.exec(current);
  if (!m) throw new Error(`package.json has "${current}", which isn't a plain x.y.z version.`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (spec === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (spec === 'minor') return `${major}.${minor + 1}.0`;
  if (spec === 'major') return `${major + 1}.0.0`;
  const v = String(spec || '').replace(/^v/, '');
  if (!SEMVER.test(v)) throw new Error(`"${spec}" isn't a version. Give x.y.z, or patch, minor or major.`);
  const [a, b, c] = v.split('.').map(Number);
  const newer = a !== major ? a > major : b !== minor ? b > minor : c > patch;
  if (!newer) throw new Error(`${v} isn't newer than the current version, ${current}.`);
  return v;
}

// The body of a version's change log section (between its heading and the
// next "## "), trimmed; null if there's no such section.
function changelogSection(text, version) {
  const heading = version === 'Unreleased'
    ? new RegExp(`^${escapeRe(UNRELEASED)}[^\\n]*\\n`, 'm')
    : new RegExp(`^## \\[${escapeRe(version)}\\] - \\d{4}-\\d{2}-\\d{2}[^\\n]*\\n`, 'm');
  const m = heading.exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(/^## /m);
  return (end === -1 ? rest : rest.slice(0, end)).replace(/\n---\s*$/, '').trim();
}

// Move "Unreleased" to "[version] - date", and start a fresh, empty Unreleased.
function releaseChangelog(text, version, date) {
  const body = changelogSection(text, 'Unreleased');
  if (body === null) throw new Error(`CHANGELOG.md has no "${UNRELEASED}" section.`);
  if (!body) throw new Error(`CHANGELOG.md's "${UNRELEASED}" section is empty: say what's in ${version} first.`);
  if (changelogSection(text, version) !== null) throw new Error(`CHANGELOG.md already has a section for ${version}.`);
  return text.replace(/^## \[Unreleased\][^\n]*\n/m, `${UNRELEASED}\n\n## [${version}] - ${date}\n`);
}

// Every place the version is written, and what each says.
function versionsOnDisk(root = ROOT) {
  const found = {};
  found[FILES.pkg] = readJson(FILES.pkg, root).version;
  if (exists(FILES.lock, root)) {
    const lock = readJson(FILES.lock, root);
    found[FILES.lock] = lock.version;
    found[`${FILES.lock} (packages[""])`] = lock.packages?.['']?.version;
  }
  if (exists(FILES.mcpPkg, root)) found[FILES.mcpPkg] = readJson(FILES.mcpPkg, root).version;
  if (exists(FILES.mcpLock, root)) {
    const lock = readJson(FILES.mcpLock, root);
    found[FILES.mcpLock] = lock.version;
    found[`${FILES.mcpLock} (packages[""])`] = lock.packages?.['']?.version;
  }
  return found;
}

// Problems, as plain sentences; an empty list means all is well.
function check({ tag = null, root = ROOT } = {}) {
  const problems = [];
  const found = versionsOnDisk(root);
  const version = found[FILES.pkg];
  if (!SEMVER.test(version || '')) problems.push(`package.json has version "${version}", which isn't a plain x.y.z version.`);
  for (const [file, v] of Object.entries(found)) {
    if (v !== version) problems.push(`${file} says ${v}, but package.json says ${version}. Run: npm install && (cd mcp && npm install), or set it by hand.`);
  }
  const changelog = read(FILES.changelog, root);
  if (changelogSection(changelog, 'Unreleased') === null) problems.push(`CHANGELOG.md needs an "${UNRELEASED}" section at the top.`);
  if (changelogSection(changelog, version) === null) problems.push(`CHANGELOG.md has no "## [${version}] - YYYY-MM-DD" section for the current version.`);
  for (const rel of IMAGE_DOCS) {
    if (!exists(rel, root)) continue;
    for (const m of read(rel, root).matchAll(IMAGE_LINE)) {
      if (SEMVER.test(version || '') && m[1] !== line(version)) problems.push(`${rel} points at ${IMAGE}:${m[1]}, but the current release line is ${line(version)}.`);
    }
  }
  if (tag !== null) {
    if (tag !== `v${version}`) problems.push(`The tag is ${tag}, but package.json says ${version}: a release tag must be v${version}. Bump the version with "npm run release" in a pull request, then tag the merged commit.`);
    else if (!changelogSection(changelog, version)) problems.push(`CHANGELOG.md's section for ${version} is empty.`);
  }
  return { version, problems };
}

function setJsonVersion(rel, version, root) {
  if (!exists(rel, root)) return;
  const file = path.join(root, rel);
  const raw = fs.readFileSync(file, 'utf8');
  const json = JSON.parse(raw);
  json.version = version;
  if (json.packages?.['']) json.packages[''].version = version;
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + (raw.endsWith('\n') ? '\n' : ''));
}

function bump(spec, { root = ROOT, date = new Date().toISOString().slice(0, 10) } = {}) {
  const current = readJson(FILES.pkg, root).version;
  const version = nextVersion(current, spec);
  // Work out the change log first, so a problem there changes nothing.
  const changelog = releaseChangelog(read(FILES.changelog, root), version, date);
  for (const rel of [FILES.pkg, FILES.lock, FILES.mcpPkg, FILES.mcpLock]) setJsonVersion(rel, version, root);
  fs.writeFileSync(path.join(root, FILES.changelog), changelog);
  const moved = [];
  if (line(version) !== line(current)) {
    for (const rel of IMAGE_DOCS) {
      if (!exists(rel, root)) continue;
      const text = read(rel, root);
      const next = text.replace(IMAGE_LINE, (m, l) => (l === line(current) ? `${IMAGE}:${line(version)}` : m))
        .replaceAll(`${IMAGE}:${current}`, `${IMAGE}:${version}`);
      if (next !== text) { fs.writeFileSync(path.join(root, rel), next); moved.push(rel); }
    }
  }
  return { from: current, version, moved };
}

function main(args) {
  const [cmd, ...rest] = args;
  if (cmd === 'check') {
    const i = rest.indexOf('--tag');
    const tag = i === -1 ? null : rest[i + 1] || '';
    const { version, problems } = check({ tag });
    if (problems.length) {
      for (const p of problems) console.error(`✗ ${p}`);
      process.exit(1);
    }
    console.log(`✓ Version ${version} agrees everywhere${tag ? `, and matches the tag ${tag}` : ''}.`);
    return;
  }
  if (cmd === 'notes') {
    const version = (rest[0] || readJson(FILES.pkg).version).replace(/^v/, '');
    const body = changelogSection(read(FILES.changelog), version);
    if (!body) { console.error(`CHANGELOG.md has no notes for ${version}.`); process.exit(1); }
    process.stdout.write(`${body}\n`);
    return;
  }
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log('Usage: npm run release -- <x.y.z | patch | minor | major>\n       npm run release -- check [--tag v<x.y.z>]\n       npm run release -- notes [x.y.z]');
    process.exit(cmd ? 0 : 2);
  }
  const { from, version, moved } = bump(cmd);
  console.log(`Version ${from} → ${version}: package.json, the MCP server, both lockfiles and CHANGELOG.md updated.${moved.length ? `
Image references moved to :${line(version)} in ${moved.join(', ')}.` : ''}

Next:
  1. Check CHANGELOG.md's ${version} section reads well; it becomes the GitHub release notes.
  2. git switch -c release/v${version} && git commit -am "chore: release v${version}"
  3. Push and open a pull request. Once CI passes, merge it.
  4. Tag the merged commit on main and push the tag:
       git switch main && git pull
       git tag -a v${version} -m "SimHub v${version}" && git push origin v${version}
     The publish workflow checks the tag matches, then builds the image
     (ghcr.io/authortom/simhub:${version}) and the GitHub release.`);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exit(1); }
}

module.exports = { nextVersion, changelogSection, releaseChangelog, check, bump, versionsOnDisk };
