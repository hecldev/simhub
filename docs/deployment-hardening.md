# Deploying SimHub securely

For anything beyond one trusted machine, run SimHub behind HTTPS with the
settings below. `deploy/compose.https.yaml` does all of it; the rest of this
page explains what it does, so you can reproduce it with nginx, IIS or a
platform load balancer instead.

## Checklist

- [ ] HTTPS only: a TLS proxy in front, `SIMHUB_REQUIRE_HTTPS=1`, port 3000 not reachable from users' networks
- [ ] `TRUST_PROXY=1` (one proxy hop), and the proxy **overwrites** `X-Forwarded-For` and `X-Forwarded-Proto`
- [ ] Default administrator's password changed straight after the first start, or `SIMHUB_SEED_DEFAULT_ADMIN=0` with the setup code or a secret file (not a password left in `.env`)
- [ ] Two-step sign-in: at least `SIMHUB_REQUIRE_MFA=admins`
- [ ] Session limits agreed (`SIMHUB_SESSION_IDLE_HOURS`, `SIMHUB_SESSION_MAX_HOURS`)
- [ ] Container logs (which carry the audit trail) shipped to a central store SimHub's host can't edit
- [ ] Encrypted nightly backups copied off-host, and a restore drill on record ([backup-and-recovery.md](backup-and-recovery.md))
- [ ] Disk or volume encryption for the data directory
- [ ] One installation per organisation
- [ ] Image pinned to a version or `sha-` tag and updated within the deadlines in [SECURITY.md](../SECURITY.md)

## HTTPS with Caddy (the supplied deployment)

```bash
cd deploy
cp ../.env.example .env     # set SIMHUB_DOMAIN and SIMHUB_ACME_EMAIL
docker compose -f compose.https.yaml up -d
docker compose -f compose.https.yaml logs simhub   # confirm it started
```

What it sets up:

- **Caddy** gets and renews certificates (Let's Encrypt for a public name, or
  your own certificate for an internal one; see the comments in
  `deploy/Caddyfile`). It allows TLS 1.2 and 1.3 only, redirects HTTP to
  HTTPS, and overwrites the forwarding headers so clients can't spoof their
  address or claim HTTPS.
- **SimHub** isn't published on any host port and sits on an internal Docker
  network with no internet route. It runs with a read-only root filesystem,
  no Linux capabilities and `no-new-privileges`. The only writable path is
  its data volume.
- `SIMHUB_REQUIRE_HTTPS=1` refuses plain-HTTP requests (GETs are redirected),
  except the health probe. `SIMHUB_COOKIE_SECURE=1` marks the session cookie
  `Secure` and gives it the `__Host-` prefix, so it is only ever sent over
  HTTPS and can't be set by another subdomain.

### With nginx instead

```nginx
server {
    listen 443 ssl http2;
    server_name simhub.example.org;
    ssl_certificate     /etc/ssl/simhub.crt;
    ssl_certificate_key /etc/ssl/simhub.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    client_max_body_size 60m;
    server_tokens off;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $remote_addr;   # overwrite, don't append
        proxy_set_header X-Forwarded-Proto https;
    }
}
server {
    listen 80;
    server_name simhub.example.org;
    return 301 https://$host$request_uri;
}
```

Bind SimHub to localhost (`ports: ["127.0.0.1:3000:3000"]`) so it can only be
reached through nginx, and set `TRUST_PROXY=1`, `SIMHUB_REQUIRE_HTTPS=1` and
`SIMHUB_COOKIE_SECURE=1`. Keep the `Host` header: SimHub compares it with the
browser's `Origin` to refuse cross-site requests.

## What SimHub sends to browsers

Every response carries:

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; report-uri /api/csp-report` | Only SimHub's own scripts run; no inline script or event handlers; nothing can be loaded from or sent to another site; the page can't be framed |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (over HTTPS) | Browsers refuse to downgrade to HTTP |
| `X-Frame-Options` | `DENY` | Clickjacking (older browsers) |
| `X-Content-Type-Options` | `nosniff` | No MIME sniffing |
| `Referrer-Policy` | `no-referrer` | Addresses don't leak to other sites |
| `Cross-Origin-Opener-Policy` / `-Resource-Policy` | `same-origin` | Isolation from other sites' windows and embeds |
| `Permissions-Policy` | camera, microphone, geolocation, payment, USB off | Features SimHub never uses |
| `Cache-Control` | `no-store` on every `/api/` response | Scenario and account data stays out of shared and disk caches |

`style-src` allows inline style attributes because the interface sets them
for layout. Styles can't run code, and `script-src` has no exceptions.

The policy is tested: the security test suite (`npm run test:security`)
drives setup, sign-in, two-step sign-in, the Users page and PDF export with it
enforced and fails on any violation, and the other browser suites run under
it too. In production, browsers report violations to
`/api/csp-report`; they appear in the audit log as `security.csp_violation`.
A steady trickle usually means a browser extension; a burst after an upgrade
means a bug worth reporting.

## Sign-in and sessions

- **Browser sessions** live in an `HttpOnly`, `SameSite=Strict` cookie that
  page scripts can't read, so a script injected into the page couldn't steal
  it. Every change also needs a per-session CSRF token, and any
  state-changing request whose `Origin` isn't SimHub's own is refused.
- **Scripts and tests** sign in for a bearer token instead (no cookie). A
  token only works the way it was issued: a cookie can't be replayed as a
  bearer token, or the reverse.
- **Expiry**: a session ends after `SIMHUB_SESSION_IDLE_HOURS` (default 8)
  without a request, and in any case `SIMHUB_SESSION_MAX_HOURS` (default 12)
  after sign-in. The browser warns before either.
- **Storage**: the server keeps only a SHA-256 of each token in
  `sessions.json`, so a copy of the file can't be used to sign in.
- **Two-step sign-in** (authenticator-app codes, RFC 6238) is available to
  every local account from the account menu, with ten one-time recovery codes.
  `SIMHUB_REQUIRE_MFA=admins` or `all` makes it compulsory: affected accounts
  must enrol at their next sign-in before they can do anything else. An Admin
  can reset someone's second step if they lose their phone; check who's
  asking first, because that's how an impostor would try to get in.
- **API keys** (for scripts and AI assistants) are separate credentials and
  don't use two-step sign-in. They can't manage users, download backups or
  delete anything. Create them per purpose and revoke them when finished.
- **Single sign-on** (SAML/OIDC) isn't built in yet. Until it is, organisations
  that need it can put an identity-aware proxy that enforces their SSO and MFA
  (for example Microsoft Entra application proxy, oauth2-proxy or Authelia) in
  front of SimHub as an extra gate. SimHub's own sign-in still applies behind it.

## The audit trail

SimHub records sign-ins (and failures, throttling and refused second steps),
password and two-step changes, account creation, role and permission changes,
deletion, API key creation and revocation, refused requests, exports,
backups and restores, scenario deletion and purging, and server start and
stop. Admins can browse and filter it on the Users page.

Each entry is a JSON line with who, what, when, from which address, and the
outcome. Passwords and tokens are never logged.

- **On disk**: `data/audit/audit-YYYY-MM.jsonl`, owner-only. Nothing in SimHub
  can edit or delete entries, and each is chained to the previous one by
  SHA-256. **Check integrity** on the Users page, or
  `node scripts/verify-audit.js`, finds edited, removed or reordered entries.
- **Centrally**: the same entries go to stdout as JSON tagged
  `"type":"audit"`. Ship container logs to your SIEM or log platform with a
  Docker logging driver (`syslog`, `journald`, `fluentd`, `gelf`, `awslogs`,
  `splunk`, ...) or a collector reading `docker logs`. Filter on
  `type == "audit"`. That copy is the one to trust: someone with root on
  the SimHub host could delete the newest local entries without breaking the
  chain, but not entries already shipped.

Suggested alerts: several `auth.login_failed` for one account,
`setup.admin_provisioned` at any time other than installation,
`mfa.reset_by_admin`, `user.role_change` to Admin, `apikey.create`,
`backup.export`, `system.users_file_rejected`, and any
`security.*` burst.
