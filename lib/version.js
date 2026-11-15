// SimHub's version, and which build of it is running.
//
// package.json holds the version and is its only source: the release script
// (scripts/release.js) bumps it, a release tag must match it (scripts/
// check-version.js, run in CI), and everything else reads it from here.
//
// A build is a *release* only when it was made from a release tag: the
// publish workflow passes SIMHUB_BUILD_RELEASE=true into the image. Anything
// else (an image from main, or a copy run from source) says "-dev", so a
// development build can never pass for the release it's working towards.
//
//   release tag v0.10.0   ->  0.10.0
//   push to main          ->  0.10.0-dev+1a2b3c4
//   run from source       ->  0.10.0-dev+1a2b3c4  (commit from git, if available)

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// "git+https://github.com/owner/repo.git" -> "https://github.com/owner/repo"
function repoUrl(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url || '';
  return url.replace(/^git\+/, '').replace(/\.git$/, '') || null;
}

// The commit this copy was built from: given by the image build, or read
// from git when running from a checkout. Never fatal.
function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 })
      .toString().trim();
  } catch {
    return null;
  }
}

function buildInfo(env = process.env, { commit = env.SIMHUB_BUILD_COMMIT || gitCommit() } = {}) {
  const version = pkg.version;
  const release = env.SIMHUB_BUILD_RELEASE === 'true';
  const sha = /^[0-9a-f]{7,40}$/i.test(commit || '') ? commit.toLowerCase() : null;
  const short = sha ? sha.slice(0, 7) : null;
  const display = release ? version : `${version}-dev${short ? `+${short}` : ''}`;
  const repo = repoUrl(pkg.repository);
  const builtAt = env.SIMHUB_BUILD_DATE && !Number.isNaN(Date.parse(env.SIMHUB_BUILD_DATE))
    ? new Date(env.SIMHUB_BUILD_DATE).toISOString() : null;
  return {
    version,
    display,
    release,
    commit: sha,
    builtAt,
    releaseUrl: repo && release ? `${repo}/releases/tag/v${version}` : null,
    commitUrl: repo && sha ? `${repo}/commit/${sha}` : null,
    changelogUrl: repo ? `${repo}/blob/main/CHANGELOG.md` : null
  };
}

// Compare two versions by their numbers (major.minor.patch), ignoring any
// "-dev" or "+commit" suffix: -1, 0 or 1. Unreadable versions compare equal.
function compareVersions(a, b) {
  const parse = (v) => /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''))?.slice(1).map(Number);
  const x = parse(a), y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

module.exports = { version: pkg.version, buildInfo, repoUrl, compareVersions };
