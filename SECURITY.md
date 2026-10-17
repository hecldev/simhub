# Security policy

## Reporting a vulnerability

Please **don't open a public issue**. Report privately through GitHub:
**Security → Report a vulnerability** on this repository. Include what you
found, how to reproduce it, and what an attacker could do with it.

You'll get an acknowledgement within **3 working days** and an assessment
within **10 working days**. Fixes follow the deadlines below, and you'll be
credited in the changelog unless you'd rather not be.

## Supported versions

| Version | Supported |
| --- | --- |
| Latest release and `main` | Yes |
| Older releases | No: upgrade to the latest |

Security fixes are released as a new image (`ghcr.io/authortom/simhub`) and
noted in [CHANGELOG.md](CHANGELOG.md).

## Patch deadlines

Measured from when a fix is available (or, for SimHub's own code, from when
the issue is confirmed) to a published image:

| Severity (CVSS) | SimHub code | Dependencies, Node.js and base image |
| --- | --- | --- |
| Critical (9.0+) | 7 days | 7 days |
| High (7.0–8.9) | 14 days | 30 days |
| Medium (4.0–6.9) | 60 days | 90 days |
| Low | Next release | Next release |

How that's kept:

- **Runtime**: SimHub runs on a Node.js **LTS** line only, and moves to the
  next LTS line before the current one leaves maintenance. Today that's
  Node.js 24 (supported until April 2028). The move to Node.js 26 happens
  before April 2027, once 26 is LTS and tested.
- **Updates**: Dependabot proposes npm, base-image and CI-action updates every
  week; each must pass the full CI suite before it can merge.
- **Gates**: no image is published unless every test passes, `npm audit`
  finds nothing high or critical, gitleaks finds no committed secret, and
  Trivy finds no fixable high or critical vulnerability in the image.
- **Evidence**: each release on GitHub carries the test results, dependency
  audit, image scan, SBOM and restore-drill report for that exact build.
  Published images also carry an SBOM and SLSA provenance.

Operators: pin a version or `sha-` tag, watch the repository's releases, and
apply security releases within the same deadlines.

## How SimHub protects itself

A summary. [docs/deployment-hardening.md](docs/deployment-hardening.md) has
the detail and the deployment checklist, [docs/data-flows.md](docs/data-flows.md)
lists where data goes, and [docs/backup-and-recovery.md](docs/backup-and-recovery.md)
covers backups, restores and isolation.

- **No default accounts.** The first administrator is created with a one-time
  setup code printed in the server log, or from a secret the operator
  supplies. Default accounts from earlier releases whose password was never
  changed are locked until an administrator sets a new one.
- **Fails closed.** A damaged accounts file stops the server instead of
  resetting it.
- **Passwords**: salted scrypt, throttling per account and address, and
  timing that doesn't reveal whether an account exists. Provisional
  passwords must be changed before anything else works.
- **Two-step sign-in** (TOTP) with one-time recovery codes. Operators can
  require it for administrators or everyone.
- **Sessions**: an HttpOnly, SameSite=Strict cookie (Secure over HTTPS) with
  a CSRF token. Idle and absolute expiry. Hashed at rest. Other sessions are
  revoked when a password is changed or reset, when two-step sign-in is turned
  on or reset, and when an account is disabled or deleted.
- **Browser hardening**: a strict Content Security Policy (same-origin scripts
  only, no inline script), HSTS, frame and referrer policies, and no
  third-party requests.
- **Authorisation** is enforced on the server for every request: roles,
  programme-scoped Editors, drafts hidden from those who can't review them,
  API keys limited to a fixed list of endpoints and unable to delete.
- **Audit trail**: hash-chained, append-only, and streamed to stdout for
  central collection.
- **Container**: non-root, read-only application code, no package managers,
  health-checked. The supplied HTTPS deployment adds a read-only root
  filesystem, no capabilities and no internet route.

## Known limitations

- **No built-in single sign-on** (SAML/OIDC) yet. An identity-aware proxy can
  enforce organisational SSO and MFA in front of SimHub in the meantime.
- **Live data isn't encrypted by SimHub**: use disk or volume encryption.
  Backups are encrypted.
- **One organisation per installation.** Programmes are not a security
  boundary between organisations.
- **Local audit copy**: someone with root on the host could remove the newest
  entries without breaking the chain. Ship logs off-host.
