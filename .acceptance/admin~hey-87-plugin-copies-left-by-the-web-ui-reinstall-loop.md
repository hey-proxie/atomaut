HEY-87: `agent-org doctor` reports the herdr plugin copies a reinstall loop left (herdr 0.9.5 keeps each plugin install in its own `github-installations/<plugin>/<pid>-<n>` folder, and frees one only when its server next starts), and names the step that frees them: `agent-org stop herdr`, then `agent-org start herdr`, at a quiet moment. It warns from 3 copies or 1 GiB. It deletes nothing, restarts nothing, and `doctor --fix` runs nothing for the row.

The first line builds a herdr configuration folder in a temporary `XDG_CONFIG_HOME` with one current installation and three left ones, runs `doctor` from this branch, and greps its output for the row and the step. It needs `herdr` on `PATH` (doctor's herdr rows run only then) and says so, and passes, when it is not. The second line runs the tests of the reading, the row and doctor's wiring.

Acceptance:
```bash
bash -c 'set -e; T=$(mktemp -d); trap "rm -rf \${T:?}" EXIT; I=$T/herdr/plugins/github-installations/devswha.ovis; for g in 100-0 200-0 200-1 300-0; do mkdir -p "$I/$g/checkout"; touch "$I/$g/.in-use"; done; printf "[{\"plugin_id\":\"devswha.ovis\",\"plugin_root\":\"%s/100-0/checkout\"}]\n" "$I" > "$T/herdr/plugins.json"; command -v herdr > /dev/null || { echo "herdr is not on PATH: doctor skips its herdr rows; the tests below prove the row"; exit 0; }; XDG_CONFIG_HOME=$T node src/bin.ts doctor > "$T/doctor.txt" 2>&1 || true; grep -F "WARN  herdr plugin copies: 3 plugin copies herdr has not freed" "$T/doctor.txt"; grep -F "agent-org stop herdr" "$T/doctor.txt"'
npx rstest run --config scripts/rstest/rstest.config.ts src/install/herdr-copies.test.ts src/install/doctor.test.ts
```

Mutation: with the `.in-use` test removed from `readHerdrCopies` (`left` taking every installation `plugins.json` does not name), `a generation with no .in-use file is untracked and not left` fails; with `realpath` removed from `isCurrent` and `protectedRoots`, `a plugin_root given through a symlink or a .. alias` fails.

Doctor's exit code is not asserted: other rows on the machine that runs this may fail.
