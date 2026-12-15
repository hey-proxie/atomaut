HEY-19: `agent-org onboard:herdr-check <dir>` runs onboard's real herdr step (`herdrStep`, exported from `onboard.ts` over the unchanged `ensureHerdr`) on a scratch machine in `<dir>/machine` whose PATH is two folders inside it, so a herdr on the host's PATH cannot hide the install, then reads doctor's `herdr` and `herdr version` rows (`herdrRows`, exported from `doctor.ts` over the functions `diagnose` calls) against the install. It prints onboard's `✓ Installed herdr v0.9.3`, the scratch binary's `--version`, and the two rows, exits 0 when herdr was installed and both rows are ok, 1 when the download is refused or a row is not ok, and 2 for a bad directory. The host's herdr, services and shell files are not touched.

The block runs typecheck and lint, then the command's tests (a host with herdr on PATH still sees the install; the scratch binary prints `herdr 0.9.3`; the two rows; `herdrRows`; spies on tailscale, systemctl, launchctl and herdr record nothing and the host's herdr and files are unchanged; a refused download exits 1 with onboard's `herdr was not installed:` line, the reason and the hand command and no row; a binary that is not the pin; a non-empty directory; the arguments), the hook test, the command table's test, and doctor's and onboard's own tests (which hold `diagnose` and `onboard` unchanged). Last it runs the command for real, against herdr.dev and GitHub, in a temporary directory, and prints the host's herdr version before and after.

On the base there is no `onboard:herdr-check`, so the new tests do not load.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/install/herdr-scratch.test.ts src/ticket-mode/hook-onboard-herdr-check.test.ts src/packaging/bin-commands.test.ts src/install/doctor.test.ts src/install/onboard.test.ts
herdr --version
node src/bin.ts onboard:herdr-check "$(mktemp -d)/out"
herdr --version
```
