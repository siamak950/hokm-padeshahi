# Staging backup/restore acceptance helper

This helper is deliberately limited to the local PostgreSQL staging database. It never targets the production database or overwrites `hokm_staging`.

## One-time VPS installation

After the staging publish workflow has copied the branch to `/opt/hokm-staging/app`, run these commands in a PuTTY root shell:

```bash
install -o root -g root -m 700 /opt/hokm-staging/app/ops/hokm-staging-backup-restore-check.sh /usr/local/sbin/hokm-staging-backup-restore-check
bash -n /usr/local/sbin/hokm-staging-backup-restore-check
printf '%s\n' 'actions-runner ALL=(root) NOPASSWD: /usr/local/sbin/hokm-staging-backup-restore-check' > /etc/sudoers.d/hokm-staging-backup-restore
chown root:root /etc/sudoers.d/hokm-staging-backup-restore
chmod 440 /etc/sudoers.d/hokm-staging-backup-restore
visudo -cf /etc/sudoers.d/hokm-staging-backup-restore
```

The helper requires the existing root-owned mode-600 `/etc/hokm-padeshahi-staging.env`, and verifies that `DATABASE_URL` points to `127.0.0.1:5432/hokm_staging`. It uses the local PostgreSQL superuser via `runuser -u postgres`; no database password is printed or placed in GitHub.

## What the test does

- Creates a mode-700 backup directory at `/var/backups/hokm-padeshahi`.
- Uses `pg_dump -Fc` to create a custom-format backup of `hokm_staging`; the backup is retained with mode 600 and its SHA-256 is printed.
- Checks that the archive can be listed.
- Refuses to proceed if a database named `hokm_restore_test` already exists.
- Creates the disposable `hokm_restore_test` database, restores the archive, and compares public table row counts plus public table/function/RLS-policy counts.
- Drops only the disposable restore database on exit. It never drops or modifies `hokm_staging` or the production database.

A successful run prints `HOKM_BACKUP_RESTORE_OK`. This is a staging restore drill, not yet an off-host backup or disaster-recovery test.
