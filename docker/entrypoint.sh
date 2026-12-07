#!/bin/sh
# Make the data directory usable on any volume, then run Quire as an unprivileged user.
# A fresh bind mount (or a NAS share) is usually owned by root, so the `node` user
# could not create quire.db there. When started as root we create the directory,
# hand it to PUID:PGID (default 1000:1000, the image's `node` user) and drop privileges.
set -e

DATA_DIR="${QUIRE_DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  PUID="${PUID:-1000}"
  PGID="${PGID:-1000}"
  mkdir -p "$DATA_DIR"
  # Only walk the tree when the top-level owner is wrong, so restarts stay fast on big libraries.
  if [ "$(stat -c %u:%g "$DATA_DIR")" != "$PUID:$PGID" ]; then
    echo "quire: setting owner of $DATA_DIR to $PUID:$PGID"
    chown -R "$PUID:$PGID" "$DATA_DIR" || echo "quire: warning: could not change owner of $DATA_DIR" >&2
  fi
  exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups -- "$@"
fi

# Started with --user: nothing to fix up, run as that user.
exec "$@"
