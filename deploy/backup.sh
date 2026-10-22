#!/bin/bash
set -euo pipefail
umask 077
destination=/var/backups/flowbot/$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$destination"
runuser -u postgres -- /usr/lib/postgresql/17/bin/pg_dump -p 5433 -Fc flowbot > "$destination/flowbot.dump"
cp /var/lib/flowbot/keys/local-v1.key "$destination/local-v1.key"
cp /etc/flowbot/flowbot.env "$destination/flowbot.env"
# Backups intentionally include the matching encryption key; directory is root-only.
# Copy off this VPS separately for disaster recovery.
find /var/backups/flowbot -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -r -- {} +
