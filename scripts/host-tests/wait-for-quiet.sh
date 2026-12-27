#!/usr/bin/env bash
# Waits until the disk is quiet (HEY-474): `wait-for-quiet.sh <pressure file> <looks>`, 5 s apart. It passes once `full avg10` is under 1, a tenth of the mark at which the board counts the disk as pressed.
set -euo pipefail

pressure="${1:?the pressure file, /proc/pressure/io}"
looks="${2:?how many looks to take}"

for look in $(seq 1 "$looks"); do
  if awk '/^full/ { split($2, average, "="); quiet = average[2] < 1 } END { exit !quiet }' "$pressure"; then exit 0; fi
  if [ "$look" -lt "$looks" ]; then sleep 5; fi
done
echo "::error::wait-for-quiet: the disk is still busy: $(grep full "$pressure")" >&2
exit 1
