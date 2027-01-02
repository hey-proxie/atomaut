#!/bin/sh
# What hc starts for a run (HEY-698): wait for the gate file, take the environment from it, delete it, and become the program given. The pid stays.
# A gate that never opens ends this script after 60 s, so a board that died leaves nothing running.
gate=$1
shift
tries=0
while [ ! -f "$gate" ]; do
  tries=$((tries + 1))
  [ "$tries" -gt 600 ] && exit 1
  /bin/sleep 0.1
done
. "$gate"
/bin/rm -f "$gate"
exec "$@"
