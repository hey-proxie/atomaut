HEY-29: `agent-org herdr-upkeep:rows <dir>` writes doctor's herdr plugin row for the Mac's recorded plugin state (one `devswha/herdr-web-ui` entry installed with no `--ref`, at `57d1f327`, newest release v0.4.18) before and after upkeep into `<dir>`, from a stand-in herdr: `herdr-plugin-row-before.txt`, `herdr-plugin-row-after.txt` and `herdr-upkeep-run.txt`. It prints the three paths and changes nothing on the host. `docs/installing-and-updating.md` says to read a host's own herdr rows with the installed tool's doctor.

`doctor.ts` exports its existing herdr plugin row as `herdrPluginRows`, with its parameter narrowed to what it reads; the row's text and logic are unchanged. The argument, replace-a-file and cannot-write helpers of `herdr-move:transcript` move into `dir-command.ts`, and its test's spy and folder helpers into `lib/spy-fixture.ts`, so both commands share them.

The block runs typecheck and lint, then the command's tests (its three files, the child process with spies for herdr, git, bun, systemctl, launchctl and the network, the docs section, the exit codes, the arguments, the hook), doctor's and upkeep's own tests, the moved helpers' other user, and the command table's test. Last it runs the command and prints the two rows.

On the base there is no `herdr-upkeep:rows`, so the new tests do not load. The doctor, upkeep and transcript assertions pass there too: they are unchanged.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/install/herdr-upkeep-rows.test.ts src/install/herdr-move-transcript.test.ts src/install/doctor.test.ts src/install/herdr-upkeep.test.ts src/packaging/bin-commands.test.ts
node src/bin.ts herdr-upkeep:rows node_modules/.cache/herdr-upkeep-rows
cat node_modules/.cache/herdr-upkeep-rows/herdr-plugin-row-before.txt node_modules/.cache/herdr-upkeep-rows/herdr-plugin-row-after.txt
```
