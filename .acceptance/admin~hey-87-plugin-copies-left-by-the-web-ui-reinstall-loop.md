HEY-87: `agent-org doctor` reports the herdr plugin copies a reinstall loop left (herdr 0.9.5 keeps each plugin install in its own `github-installations/<plugin>/<pid>-<n>` folder, and frees one only when its server next starts), and names the step that frees them: `agent-org stop herdr`, then `agent-org start herdr`, at a quiet moment. It warns from 3 copies or 1 GiB. It deletes nothing, restarts nothing, and `doctor --fix` runs nothing for the row.

The first part of the block builds a herdr configuration folder in a temporary `XDG_CONFIG_HOME` with one current installation and three left ones, runs `doctor` from this branch, and greps its output for the row and the step. It needs `herdr` on `PATH` (doctor's herdr rows run only then) and says so, and passes, when it is not. The second part runs the tests of the reading, the row and doctor's wiring.

Acceptance:
```bash
TMP="$(mktemp -d)"
INST="$TMP/herdr/plugins/github-installations/devswha.ovis"
for generation in 100-0 200-0 200-1 300-0; do
  mkdir -p "$INST/$generation/checkout"
  : > "$INST/$generation/.in-use"
done
printf '[{"plugin_id":"devswha.ovis","plugin_root":"%s/100-0/checkout"}]\n' "$INST" > "$TMP/herdr/plugins.json"
if command -v herdr > /dev/null; then
  XDG_CONFIG_HOME="$TMP" node src/bin.ts doctor > "$TMP/doctor.txt" 2>&1
  grep -F "WARN  herdr plugin copies: 3 plugin copies herdr has not freed" "$TMP/doctor.txt"
  grep -F "run \`agent-org stop herdr\` then \`agent-org start herdr\`" "$TMP/doctor.txt"
else
  echo "herdr is not on PATH: doctor skips its herdr rows; the tests below prove the row"
fi
rm -rf "${TMP:?}"
npx rstest run --config scripts/rstest/rstest.config.ts src/install/herdr-copies.test.ts src/install/doctor.test.ts
```

Mutation: with the `.in-use` test removed from `readHerdrCopies` (`left` taking every installation `plugins.json` does not name), `a generation with no .in-use file is untracked and not left` fails; with `realpath` removed from `isCurrent` and `protectedRoots`, `a plugin_root given through a symlink or a .. alias` fails.

Doctor's exit code is not asserted: other rows on the machine that runs this may fail.
