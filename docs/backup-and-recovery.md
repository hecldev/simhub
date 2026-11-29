# Backup and recovery

SimHub keeps everything in one data directory (`data/`, or the `simhub-data`
Docker volume): accounts, scenarios and their versions, programmes,
attached files, API keys and the audit trail. The container itself holds
nothing, so **backing up SimHub means backing up that directory**, and
recovering means putting it back.

This page covers making encrypted backups, restoring them, proving restores
work, the recovery objectives to set, and what SimHub does and doesn't
protect at rest.

## What's in the data directory

| Path | Contents | Sensitivity |
| --- | --- | --- |
| `users.json` | Accounts, roles, scrypt password hashes, two-step sign-in secrets | High |
| `api_keys.json` | API key records (SHA-256 hashes, never the keys) | High |
| `sessions.json` | Live sign-ins (SHA-256 of each token) | Medium; **left out of backups** |
| `scenarios/`, `versions/`, `files/` | Scenario documents, earlier versions, attachments | Your content |
| `programmes/`, `categories.json`, `checklists.json`, `recycle_bin/` | Library structure, deleted scenarios | Your content |
| `audit/` | Hash-chained audit trail | Evidence; keep a copy off-host |

SimHub writes these files owner-only (`0600`). Keep the directory on storage
only the SimHub service account can read.

## Encrypted backups

`scripts/backup.js` writes one encrypted, integrity-protected file
(AES-256-GCM; every file inside carries a SHA-256 checksum).

1. **Make a key once**, and store it in your password manager or secrets
   store, **never alongside the backups**. Without it a backup can't be
   restored. Nobody, including the SimHub maintainers, can recover a lost key.

   ```bash
   docker compose exec simhub node scripts/backup.js --generate-key
   ```

   (Or use a long passphrase in `SIMHUB_BACKUP_PASSPHRASE`; it's stretched
   with scrypt.)

2. **Give the key to the container** as a Docker secret or a file mounted
   read-only, and mount a folder for backups. In `compose.yaml`:

   ```yaml
   services:
     simhub:
       environment:
         SIMHUB_BACKUP_KEY_FILE: /run/secrets/simhub_backup_key
       volumes:
         - simhub-data:/app/data
         - /srv/simhub-backups:/backups   # chown 1000, chmod 700
       secrets: [simhub_backup_key]
   secrets:
     simhub_backup_key:
       file: ./simhub_backup_key   # chmod 600, chown 1000 (the container's user)
   ```

3. **Schedule it.** Nightly, keeping 30, from the host's crontab:

   ```cron
   15 2 * * *  docker compose -f /srv/simhub/compose.yaml exec -T simhub node scripts/backup.js --out /backups --keep 30
   ```

   It's safe while SimHub runs: SimHub replaces each file atomically, so each
   file in a backup is complete. (A scenario saved during the backup may be in
   its old or new state.)

4. **Copy backups off the server**, to storage with its own access controls
   and, ideally, immutability (object lock / WORM) so ransomware on the host
   can't delete them. The files are encrypted, so ordinary storage is fine.

From source instead of Docker: `SIMHUB_BACKUP_KEY=... npm run backup -- --out /backups --keep 30`.

The **Export** button in the app downloads the scenario text only, as plain
JSON: handy for moving scenarios between installations, but not a backup. It
leaves out accounts, files, versions and the audit trail, and it isn't
encrypted.

## Restoring

Check a backup without writing anything:

```bash
node scripts/restore.js simhub-2026-10-17T02-15-00-000Z.simhub-backup --verify
```

Each backup records the version of SimHub that made it, and `--verify` prints
it. A backup from a newer version than the copy restoring it is refused
(data written by a newer SimHub may use things the older one doesn't know
about): restore it with that version or later, or pass `--allow-newer` to
restore it anyway.

Restore into a **new** volume, then point SimHub at it. This leaves the
damaged data in place for investigation. Mounting the new volume at
`/app/data` gives it the right owner automatically:

```bash
docker compose stop simhub
docker run --rm -v simhub-restored:/app/data -v /srv/simhub-backups:/backups:ro \
  -v /srv/simhub/simhub_backup_key:/key:ro -e SIMHUB_BACKUP_KEY_FILE=/key \
  ghcr.io/authortom/simhub:0.10 \
  node scripts/restore.js /backups/<file>.simhub-backup --to /app/data
# then change the volume in compose.yaml from simhub-data to simhub-restored
docker compose up -d
```

Restored servers sign everyone out (sessions aren't backed up) and keep the
accounts, passwords and two-step settings from the backup. Run
`node scripts/verify-audit.js` afterwards: the audit trail travels with the
backup.

If `users.json` is damaged, SimHub **refuses to start** and says so, rather
than resetting accounts. That is deliberate: restore it from a backup.

## Proving restores work

A backup you haven't restored is a hope, not a plan. `scripts/restore-drill.js`
backs up the live data, restores it to a temporary folder, compares every
file, confirms that tampered backups and wrong keys are refused, starts SimHub
on the restored copy, checks its accounts and audit trail, and times it all:

```bash
docker compose exec simhub node scripts/restore-drill.js --report /backups/restore-drill.json
```

Run it **at least quarterly and after every upgrade**, and keep the JSON
reports as evidence. It uses your real key, so it also proves the key you have
stored is the right one. CI runs the same drill on every change (with a
throwaway key) and keeps the report with the build's evidence.

## Recovery objectives

Agree these with whoever owns the simulation service, then size the backup
schedule to them. Suggested starting points for a departmental library:

| Objective | Suggested | What sets it |
| --- | --- | --- |
| **RPO** (data you can afford to lose) | 24 hours | Backup frequency. Hourly cron gives 1 hour. |
| **RTO** (time to be running again) | 4 hours | Mostly people: noticing, finding the key, deciding. The restore itself takes seconds to minutes (see the drill report's `totalRestore`). |
| **Retention** | 30 daily + 12 monthly | `--keep` locally; longer off-host. |

Write down where the key lives and who can reach it out of hours; that is
usually the slowest step.

## Encryption at rest

SimHub encrypts **backups**. It does not encrypt its live data directory:
the server must read it to work, so the key would sit beside the data.
Encrypt the disk or volume instead:

- Physical or virtual servers: full-disk encryption (LUKS on Linux, BitLocker
  on Windows).
- Cloud: encrypted block storage (on by default with most providers; use a
  customer-managed key if your policy needs one).
- NAS: an encrypted volume or share.

## One organisation per installation

**Programmes and Editor allocations organise content within one
organisation; they are not a security boundary between organisations.**
Admins see everything, Read-Only users can read every approved scenario, and
everyone shares one accounts file, one audit trail and one backup.

To serve several organisations (or departments that must not see each
other's material), run **one SimHub per organisation**: its own container,
data volume, host name, backup key and administrators. Separate virtual
machines give the strongest separation. On a shared host, run one compose
project per organisation (`docker compose -p simhub-trust-a ...`), which gives
each its own containers and volumes, and put a single reverse proxy in front
that routes each host name to its own SimHub. Only one proxy can listen on
ports 80 and 443, so the organisations can't each run their own Caddy there.
Keep their backup keys, administrators and log destinations separate.
