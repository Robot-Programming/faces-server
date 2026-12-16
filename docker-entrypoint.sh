#!/bin/sh
set -e

# When /app/data is a bind mount from the host, it may be owned by a
# different user/group than appuser (e.g. root, or the host user's
# uid). Fix ownership at startup so writes to labels.csv don't fail,
# then drop privileges to appuser before running the real command.
if [ "$(id -u)" = "0" ]; then
    mkdir -p /app/data
    chown -R appuser:appuser /app/data
    exec gosu appuser "$@"
fi

exec "$@"
