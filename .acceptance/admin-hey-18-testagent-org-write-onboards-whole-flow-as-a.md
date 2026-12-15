HEY-18: `agent-org onboard:transcript <dir>` drives the real `onboard()` twice (Linux on x64, macOS on arm64) against a stand-in machine and writes what a person sees into `<dir>/onboard-linux.txt` and `<dir>/onboard-macos.txt`. The real prompts are fed a terminal's keys; Linear (viewer "Casey Chairman"), the code host, the Keychain and every program are answered from memory, so nothing is spawned. It prints the two paths and changes nothing on the host. Its tests run the command as a child with spies for tailscale, systemctl, launchctl, herdr and security first on PATH, in a scratch HOME and TMPDIR.

The block runs typecheck and lint, then the command's tests (both files and the printed paths, the key sentence after "Connect to Linear" on each platform, the ending, no internal words or key, no spy called and nothing written but `out`, the arguments, a failing flow, a question never drawn), the hook test, and the command table's test. Last it runs the command and prints the key sentence and the last lines of each transcript.

On the base there is no `onboard:transcript`, so the new tests do not load. `onboard.ts` is not changed, so A11-222's own flow test passes there and here.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/install/onboard-transcript.test.ts src/ticket-mode/hook-onboard-transcript-read.test.ts src/packaging/bin-commands.test.ts src/install/onboard.test.ts
node src/bin.ts onboard:transcript node_modules/.cache/onboard-transcript
grep -A1 "Connect to Linear" node_modules/.cache/onboard-transcript/onboard-linux.txt node_modules/.cache/onboard-transcript/onboard-macos.txt
tail -n 8 node_modules/.cache/onboard-transcript/onboard-macos.txt
```
