#!/bin/bash
set -euo pipefail
exec 9>/run/lock/flowbot-deploy.lock
flock -w 300 9
if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([a-f0-9]{40})$ ]]; then echo 'Invalid deployment command' >&2; exit 1; fi
revision=${BASH_REMATCH[1]}
release=/opt/flowbot/releases/$revision
archive=$(mktemp /opt/flowbot/incoming-XXXXXX.tar.gz)
trap 'rm -f "$archive" /run/flowbot-deploy-auth.pause' EXIT
# A deploy-only key can upload application files and restart these two units only.
head -c 314572801 > "$archive"
[[ $(stat -c %s "$archive") -le 314572800 ]]
if [[ -e "$release" ]]; then
  # GitHub can deliver the same push twice. Consume stdin first so SSH finishes
  # cleanly, then acknowledge the same healthy release without another restart.
  if [[ $(readlink -f /opt/flowbot/current) == "$release" ]] &&
     curl -fsS -H 'Host: flowbot.5-129-195-206.sslip.io' http://127.0.0.1:3004/api/health |
       python3 -c 'import sys,json;d=json.load(sys.stdin);assert d["status"]=="ok" and d["worker"] and d["release"]==sys.argv[1]' "$revision" 2>/dev/null; then
    echo "Already deployed and healthy: $revision"
    exit 0
  fi
  echo 'Existing release is not the current healthy release; refusing to overwrite' >&2
  exit 1
fi
python3 - "$archive" <<'PY'
import sys,tarfile,pathlib,posixpath
with tarfile.open(sys.argv[1]) as archive:
 for item in archive.getmembers():
  path=pathlib.PurePosixPath(item.name)
  if path.is_absolute() or '..' in path.parts or not path.parts or path.parts[0] not in ('web','dist'): raise SystemExit('Invalid archive path')
  if not (item.isfile() or item.isdir() or item.issym() or item.islnk()): raise SystemExit('Invalid archive member')
  if item.issym() or item.islnk():
   target=posixpath.normpath(posixpath.join(str(path.parent) if item.issym() else '',item.linkname))
   if target.startswith('/') or target=='..' or target.startswith('../'): raise SystemExit('Invalid archive link')
PY
install -d -o flowbot -g flowbot -m 750 "$release"
chown flowbot:flowbot "$archive"
runuser -u flowbot -- tar -xzf "$archive" --no-same-owner --no-same-permissions -C "$release"
[[ -f "$release/web/apps/web/server.js" && -f "$release/dist/worker.mjs" ]]
printf 'FLOWBOT_RELEASE=%s\n' "$revision" > "$release/release.env"
previous=$(readlink -f /opt/flowbot/current || true)
# Keep password-hash writes out of the startup/automatic-rollback window.
# nginx serves a short retryable auth response until this EXIT trap runs.
touch /run/flowbot-deploy-auth.pause
/usr/local/sbin/flowbot-backup
ln -s "$release" /opt/flowbot/current.next
mv -Tf /opt/flowbot/current.next /opt/flowbot/current
systemctl restart flowbot-web flowbot-worker
for attempt in $(seq 1 40); do
  if curl -fsS -H 'Host: flowbot.5-129-195-206.sslip.io' http://127.0.0.1:3004/api/health | python3 -c 'import sys,json;d=json.load(sys.stdin);assert d["status"]=="ok" and d["worker"]' 2>/dev/null; then
    echo "Deployed $revision"
    exit 0
  fi
  sleep 2
done
echo 'Health check failed; restoring previous release' >&2
if [[ -n "$previous" && "$previous" != /opt/flowbot/current && -d "$previous" ]]; then
  ln -s "$previous" /opt/flowbot/current.rollback
  mv -Tf /opt/flowbot/current.rollback /opt/flowbot/current
  systemctl restart flowbot-web flowbot-worker
else
  systemctl stop flowbot-web flowbot-worker
fi
exit 1
